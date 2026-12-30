import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { StatCard, Switch } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { IconName } from '../../../shared/ui/icons';
import { StackPerson, TsAvatarStack } from '../../../shared/ui/avatar-stack/ts-avatar-stack';
import { TsDepthCarousel } from '../../../shared/ui/depth-carousel/ts-depth-carousel';
import { TsFloorMap } from '../../../shared/ui/floor-map/floor-map';
import { TsFloorLegend } from '../../../shared/ui/floor-map/floor-legend';
import { floorMapLegend } from '../../../shared/ui/floor-map/floor-map.legend';
import { FloorMapOverlay } from '../../../shared/ui/floor-map/floor-map.model';
import { TsMapPicker } from '../../../shared/ui/map-picker/ts-map-picker';
import { FindItem } from '../../../shared/find/find';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { AtFocus } from '../workspace/at-focus';
import { AtPrivacy } from '../workspace/at-privacy';
import { AssetDrawer } from '../workspace/asset-drawer';
import { atFloorDevices, atFloorPlan, atZoneOverlays, motionLabel } from '../workspace/at-floor-map';
import { mapPickItems, zonePickKind } from '../workspace/at-map-selection';
import { MapPick, MapSelection, PICK_ORDER, parsePick } from '../../../shared/map/map-selection';
import { Asset } from '../workspace/at.model';
import { ALERT_KIND, CONNECTIVITY, RULE, SEVERITY, TECH, ago, categoryMeta, count, grouped, isVehicle, stamp } from '../workspace/at.format';

/** What the map can show; readers are for setting up coverage, so they start hidden. */
type Layer = 'assets' | 'vehicles' | 'people' | 'readers' | 'safety';
const LAYERS: readonly Layer[] = ['assets', 'vehicles', 'people', 'readers', 'safety'];
const LAYER_KEY = 'twinscape:ui:cc-layers';

function readLayers(): ReadonlySet<Layer> {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYER_KEY) ?? 'null') as unknown;
    if (Array.isArray(saved)) return new Set(saved.filter((id): id is Layer => LAYERS.includes(id as Layer)));
  } catch {
    /* storage blocked or corrupt: start with the defaults */
  }
  return new Set<Layer>(['assets', 'vehicles', 'people', 'safety']);
}

/**
 * The Command Center: the facility floor right now. The live map is the page: a strip of live figures
 * above it, and a searchable picker that isolates a room, an area, an asset or a person on the map
 * (the rest greys out and the highlight follows live movement). Alerts are handled on the Alerts page
 * and from the header's bell, so they aren't repeated here.
 */
@Component({
  selector: 'at-command-center-page',
  imports: [StatCard, Switch, TsIcon, TsAvatarStack, TsDepthCarousel, TsFloorMap, TsFloorLegend, TsMapPicker, AtPageHeader, AssetDrawer],
  templateUrl: './at-command-center-page.html',
  styleUrls: ['../workspace/at-shared.css', './at-command-center-page.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtCommandCenterPage {
  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);
  private readonly focusRequests = inject(AtFocus);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  private readonly privacy = inject(AtPrivacy);
  private readonly mapCard = viewChild<ElementRef<HTMLElement>>('mapCard');

  protected readonly connectivityMeta = CONNECTIVITY;
  protected readonly alertKind = ALERT_KIND;
  protected readonly severity = SEVERITY;
  protected readonly ruleMeta = RULE;
  protected readonly tech = TECH;
  protected readonly ago = ago;
  protected readonly pickOrder = PICK_ORDER;

  // ── Map ────────────────────────────────────────────────────────────────────────────────────────

  protected readonly layerOptions: readonly { readonly id: Layer; readonly label: string; readonly icon: IconName }[] = [
    { id: 'assets', label: 'Assets', icon: 'cube' },
    { id: 'vehicles', label: 'Vehicles', icon: 'forklift' },
    { id: 'people', label: 'People', icon: 'people' },
    { id: 'safety', label: 'Safety zones', icon: 'shield' },
    { id: 'readers', label: 'Readers', icon: 'sensor' },
  ];
  protected readonly layers = signal<ReadonlySet<Layer>>(readLayers());
  /** People show as role and badge until names are switched on (shared with Find and People). */
  protected readonly showNames = this.privacy.showNames;
  protected readonly openId = signal<string | null>(null);
  protected readonly canFullscreen = document.fullscreenEnabled;
  protected readonly fullscreen = signal(false);

  /** The floor itself: laid out once per floor, while the pins below move every few seconds. */
  protected readonly plan = computed(() => atFloorPlan(this.store, this.store.floor()));
  protected readonly devices = computed(() => {
    const layers = this.layers();
    const kinds = new Set([...(layers.has('assets') || layers.has('vehicles') ? ['assets' as const] : []), ...(layers.has('people') ? ['people' as const] : []), ...(layers.has('readers') ? ['readers' as const] : [])]);
    const devices = atFloorDevices(this.store, this.store.floor(), kinds, { showNames: this.showNames() });
    return devices.filter((device) => (device.type === 'vehicle' ? layers.has('vehicles') : device.type.startsWith('asset') ? layers.has('assets') : true));
  });
  protected readonly overlays = computed(() => {
    const overlays = atZoneOverlays(this.store, this.store.floor());
    if (this.layers().has('safety')) return overlays;
    return Object.fromEntries(Object.entries(overlays).map(([id, overlay]): [string, FloorMapOverlay] => [id, { ...overlay, restricted: false, value: overlay.value.replace('Restricted · ', '') }]));
  });
  protected readonly legend = computed(() =>
    floorMapLegend({
      palette: 'status',
      states: ['normal', 'offline', 'alarm'],
      labels: { normal: 'Online', offline: 'Offline', alarm: 'Urgent alert' },
      ghost: 'RFID: last gate read',
      halo: 'BLE: zone accuracy',
      zones: this.layers().has('safety') ? ['alert', 'restricted'] : ['alert'],
    }),
  );

  // ── Selection (shared engine with Playback) ────────────────────────────────────────────────────

  /** Where a picked asset or person is right now: the highlight follows them as they move. */
  protected readonly selection = new MapSelection((pick) =>
    pick.kind === 'asset' ? (this.store.assetById().get(pick.id)?.zoneId ?? null) : pick.kind === 'person' ? (this.store.people().find((person) => person.id === pick.id)?.zoneId ?? null) : null,
  );
  protected readonly pickItems = computed(() => {
    const floor = this.store.floorId();
    return mapPickItems(
      this.store,
      this.privacy,
      this.store.zones().filter((zone) => zone.floorId === floor),
      this.store.assets().filter((asset) => asset.floorId === floor && asset.lifecycle !== 'retired'),
      this.store.people().filter((person) => person.floorId === floor),
    );
  });

  /** The card over the map for what is picked: a place, an asset or a person. */
  protected readonly picked = computed(() => {
    const pick = this.selection.pick();
    if (!pick) return null;
    if (pick.kind === 'asset') {
      const asset = this.store.assetById().get(pick.id);
      return asset ? { kind: 'asset' as const, asset } : null;
    }
    if (pick.kind === 'person') {
      const person = this.store.people().find((item) => item.id === pick.id);
      return person ? { kind: 'person' as const, person } : null;
    }
    const zone = this.store.zoneById().get(pick.id);
    if (!zone) return null;
    const assets = this.store.assets().filter((asset) => asset.zoneId === zone.id && asset.lifecycle !== 'retired');
    return {
      kind: 'place' as const,
      zone,
      place: zonePickKind(zone) === 'room' ? 'Room' : 'Area',
      assets: assets.slice().sort((a, b) => Number(b.critical) - Number(a.critical) || a.name.localeCompare(b.name)),
      offline: assets.filter((asset) => this.store.connectivity(asset) === 'offline').length,
      people: this.store.people().filter((person) => person.zoneId === zone.id),
      readers: this.store.readers().filter((reader) => reader.zoneId === zone.id),
      rules: this.store.safetyZones().filter((rule) => rule.active && rule.zoneIds.includes(zone.id)),
      alerts: this.store.openAlerts().filter((alert) => alert.zoneId === zone.id),
    };
  });

  // ── Live figures ──────────────────────────────────────────────────────────────────────────────

  protected readonly kpis = computed(() => {
    const summary = this.store.summary();
    const assets = this.store.activeAssets();
    const breaches = this.store.openAlerts().filter((alert) => alert.kind === 'geofence' || alert.kind === 'proximity' || alert.kind === 'wander');
    const people = breaches.filter((alert) => alert.personId).length;
    const criticalOffline = assets.filter((asset) => asset.critical && this.store.connectivity(asset) === 'offline').length;
    return {
      online: String(percent(summary.online, summary.total)),
      onlineNote: `${grouped(summary.online)} of ${grouped(summary.total)} assets · ${grouped(summary.moving)} moving`,
      offline: grouped(summary.offline),
      offlineNote: summary.offline ? (criticalOffline ? `${count(criticalOffline, 'critical asset')}` : 'None critical') : 'Every tag reporting',
      breaches: grouped(breaches.length),
      breachesNote: breaches.length ? `${count(breaches.length - people, 'asset')} · ${count(people, 'person', 'people')}` : 'All zones clear',
      people: grouped(summary.people),
      peopleNote: `${grouped(this.store.people().filter((person) => this.store.connectivity(person) === 'online').length)} online now`,
      readers: `${summary.readersOnline}`,
      readersNote: summary.readersOffline ? `of ${summary.readers} · ${summary.readersOffline} offline` : `of ${summary.readers} · full coverage`,
    };
  });

  constructor() {
    // Deep links (`?asset=`, `?person=`, `?zone=`, from Show on map and other pages) pick the thing,
    // bring its floor up, frame it, and scroll the page so the map is in view.
    effect(() => {
      const params = this.query();
      untracked(() => {
        const pick: MapPick | null = params.get('asset')
          ? { kind: 'asset', id: params.get('asset')! }
          : params.get('person')
            ? { kind: 'person', id: params.get('person')! }
            : params.get('zone')
              ? this.zonePick(params.get('zone')!)
              : parsePick(params.get('pick'));
        if (pick && this.selection.key() !== `${pick.kind}:${pick.id}`) this.choose(pick, true);
      });
    });
    // The same request on this page (Find in the header, choosing the same thing again).
    effect(() => {
      const request = this.focusRequests.request();
      if (!request) return;
      untracked(() => {
        const pick: MapPick | null = request.kind === 'zone' ? this.zonePick(request.id) : { kind: request.kind, id: request.id };
        if (pick) this.choose(pick, true);
      });
    });
    effect(() => {
      const layers = [...this.layers()];
      try {
        localStorage.setItem(LAYER_KEY, JSON.stringify(layers));
      } catch {
        /* storage blocked: the layers last for this visit */
      }
    });
    // A picked thing that leaves (a facility switch, a badge returned) clears the highlight.
    effect(() => {
      const pick = this.selection.pick();
      if (pick && !this.picked()) untracked(() => this.select(null));
    });
  }

  private zonePick(id: string): MapPick | null {
    const zone = this.store.zoneById().get(id);
    return zone ? { kind: zonePickKind(zone), id } : null;
  }

  /** From the picker: isolate the item, or show everything again. */
  protected pickItem(item: FindItem | null): void {
    this.select(item ? parsePick(item.id) : null);
  }

  /** Isolate something on the map: its floor comes up, the layer it is on turns on, the camera frames it once. */
  protected select(pick: MapPick | null, reveal = false): void {
    this.choose(pick, reveal);
    this.syncUrl(pick);
  }

  private choose(pick: MapPick | null, reveal: boolean): void {
    if (pick) {
      const floor = this.floorOf(pick);
      if (!floor) return;
      if (floor !== this.store.floorId()) this.store.setFloor(floor);
      const layer = this.layerOf(pick);
      if (layer && !this.layers().has(layer)) this.toggleLayer(layer);
    }
    this.selection.select(pick);
    if (pick && reveal) this.revealMap();
  }

  private floorOf(pick: MapPick): string | null {
    if (pick.kind === 'asset') return this.store.assetById().get(pick.id)?.floorId ?? null;
    if (pick.kind === 'person') return this.store.people().find((person) => person.id === pick.id)?.floorId ?? null;
    return this.store.zoneById().get(pick.id)?.floorId ?? null;
  }

  private layerOf(pick: MapPick): Layer | null {
    if (pick.kind === 'person') return 'people';
    if (pick.kind !== 'asset') return null;
    const asset = this.store.assetById().get(pick.id);
    return asset && isVehicle(asset) ? 'vehicles' : 'assets';
  }

  /**
   * Arriving from Show on map: scroll the page so the map, not the figures above it, fills the view.
   * After a navigation the map lays itself out a few frames later, so this waits until the card has
   * its real height (or gives up after two seconds) before scrolling.
   */
  private revealMap(): void {
    const started = performance.now();
    const attempt = () => {
      const card = this.mapCard()?.nativeElement;
      if (card && card.getBoundingClientRect().height > 320) {
        const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
        card.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
        return;
      }
      if (performance.now() - started < 2000) requestAnimationFrame(attempt);
    };
    requestAnimationFrame(attempt);
  }

  protected toggleLayer(id: Layer): void {
    this.layers.update((set) => {
      const next = new Set(set);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected setShowNames(show: boolean): void {
    this.privacy.setShowNames(show);
  }

  protected toggleFullscreen(card: HTMLElement): void {
    void (document.fullscreenElement ? document.exitFullscreen() : card.requestFullscreen());
  }

  protected isFullscreen(card: HTMLElement): boolean {
    return document.fullscreenElement === card;
  }

  protected iconFor(asset: Asset): IconName {
    return categoryMeta(this.store.kind(), asset.category).icon;
  }

  protected categoryLabel(asset: Asset): string {
    return categoryMeta(this.store.kind(), asset.category).label;
  }

  protected motionOf(asset: Asset): string {
    return motionLabel(this.store, asset, this.store.now());
  }

  protected stampOf(at: number): string {
    return stamp(at, this.store.facility().timeZone);
  }

  /** People in the picked place as avatars: anonymous (role glyph) until names are shown. */
  protected peopleStack(people: readonly { readonly id: string; readonly name: string; readonly role: string; readonly tagId: string }[]): StackPerson[] {
    return people.map((person) => ({ id: person.id, label: this.privacy.personLabel(person), anonymous: !this.showNames() }));
  }

  protected personLabel(person: { readonly name: string; readonly role: string; readonly tagId: string }): string {
    return this.privacy.personLabel(person);
  }

  /** A room clicked on the map isolates it; clicking it again shows everything. */
  protected clickRoom(id: string): void {
    const pick = this.zonePick(id);
    this.select(pick && this.selection.key() === `${pick.kind}:${pick.id}` ? null : pick);
  }

  /** A pin's "Details": an asset's record opens here (it is already on screen); a person or a reader opens on its own page. */
  protected openDevice(id: string): void {
    if (this.store.assetById().has(id)) this.openId.set(id);
    else if (this.store.people().some((person) => person.id === id)) this.links.go('people', { person: id });
    else this.links.go('infrastructure', { reader: id });
  }

  private syncUrl(pick: MapPick | null): void {
    const params = { asset: null, person: null, zone: null, pick: pick ? `${pick.kind}:${pick.id}` : null };
    void this.router.navigate([], { relativeTo: this.route, queryParams: params, queryParamsHandling: 'merge', replaceUrl: true });
  }
}

function percent(part: number, whole: number): number {
  return whole ? Math.round((part / whole) * 100) : 0;
}
