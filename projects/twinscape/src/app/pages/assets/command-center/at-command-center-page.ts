import { AnimationCallbackEvent, ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Segmented, SegmentOption, StatCard, Switch, Toaster, collapseLeave } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { IconName } from '../../../shared/ui/icons';
import { SwipeAction, SwipeSide, TsSwipeRow } from '../../../shared/ui/swipe/ts-swipe-row';
import { TsCheck } from '../../../shared/ui/check/ts-check';
import { StackPerson, TsAvatarStack } from '../../../shared/ui/avatar-stack/ts-avatar-stack';
import { TsDepthCarousel } from '../../../shared/ui/depth-carousel/ts-depth-carousel';
import { TsFloorMap } from '../../../shared/ui/floor-map/floor-map';
import { TsFloorLegend } from '../../../shared/ui/floor-map/floor-legend';
import { floorMapLegend } from '../../../shared/ui/floor-map/floor-map.legend';
import { FloorMapFocus, FloorMapOverlay } from '../../../shared/ui/floor-map/floor-map.model';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { AtFocus } from '../workspace/at-focus';
import { AtPrivacy } from '../workspace/at-privacy';
import { handledAlerts } from '../workspace/at-handled';
import { AssetDrawer } from '../workspace/asset-drawer';
import { AtReplay } from '../playback/at-replay';
import { atFloorDevices, atFloorPlan, atZoneOverlays } from '../workspace/at-floor-map';
import { AlertKind, Asset, AtAlert } from '../workspace/at.model';
import { ALERT_KIND, CONNECTIVITY, DAY, LIFECYCLE, SEVERITY, ago, categoryMeta, count, grouped, isVehicle } from '../workspace/at.format';

/** What the map can show; readers are for setting up coverage, so they start hidden. */
type Layer = 'assets' | 'vehicles' | 'people' | 'readers' | 'safety';

/** The attention rail's groups, most urgent first; each alert lands in the first group that lists its kind. */
const GROUPS: readonly { readonly id: string; readonly label: string; readonly kinds: readonly AlertKind[] }[] = [
  { id: 'safety', label: 'Safety', kinds: ['geofence', 'proximity', 'wander'] },
  { id: 'missing', label: 'Not seen', kinds: ['missing', 'reader'] },
  { id: 'wms', label: 'WMS location', kinds: ['wms'] },
  { id: 'care', label: 'Battery and service', kinds: ['battery', 'overdue', 'service', 'warranty'] },
];
/** Alerts shown per group; the rest are a link to the Alerts page. */
const PER_GROUP = 4;

const CHIP_TONE: Record<AtAlert['severity'], string> = { critical: 'critical', high: 'danger', medium: 'warning', low: 'info' };

/**
 * The Command Center: what's happening on the facility floor right now. The live map is the hero and
 * stays calm (normal pins are plain; only exceptions carry colour); beside it, what needs someone,
 * most urgent first. Replaces the Facility Overview, Live Overview and Live Map.
 */
@Component({
  selector: 'at-command-center-page',
  imports: [RouterLink, Segmented, StatCard, Switch, TsIcon, TsSwipeRow, TsCheck, TsAvatarStack, TsDepthCarousel, TsFloorMap, TsFloorLegend, AtPageHeader, AssetDrawer, AtReplay],
  templateUrl: './at-command-center-page.html',
  styleUrls: ['../workspace/at-shared.css', './at-command-center-page.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtCommandCenterPage {
  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);
  private readonly focus = inject(AtFocus);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });

  protected readonly lifecycle = LIFECYCLE;
  protected readonly connectivityMeta = CONNECTIVITY;
  protected readonly alertKind = ALERT_KIND;
  protected readonly severity = SEVERITY;
  protected readonly chipTone = CHIP_TONE;
  protected readonly ago = ago;

  // ── Live or replay ─────────────────────────────────────────────────────────────────────────────

  /** Live shows the floor now; Replay rewinds the same map through the tracking history, in place. */
  protected readonly modeOptions: readonly SegmentOption<'live' | 'replay'>[] = [
    { id: 'live', label: 'Live' },
    { id: 'replay', label: 'Replay' },
  ];
  protected readonly mode = computed<'live' | 'replay'>(() => (this.query().get('mode') === 'replay' ? 'replay' : 'live'));

  protected setMode(mode: string): void {
    this.syncUrl({ mode: mode === 'replay' ? 'replay' : null, ...(mode === 'replay' ? { asset: null, zone: null } : {}) });
  }

  // ── Map ────────────────────────────────────────────────────────────────────────────────────────

  protected readonly layerOptions: readonly { readonly id: Layer; readonly label: string; readonly icon: IconName }[] = [
    { id: 'assets', label: 'Assets', icon: 'cube' },
    { id: 'vehicles', label: 'Forklifts', icon: 'forklift' },
    { id: 'people', label: 'People', icon: 'people' },
    { id: 'safety', label: 'Safety zones', icon: 'shield' },
    { id: 'readers', label: 'Readers', icon: 'sensor' },
  ];
  protected readonly layers = signal<ReadonlySet<Layer>>(new Set(['assets', 'vehicles', 'people', 'safety']));
  /** People show as role and badge until names are switched on (shared with Find). */
  private readonly privacy = inject(AtPrivacy);
  protected readonly showNames = this.privacy.showNames;
  protected readonly zoneId = signal<string | null>(null);
  protected readonly openId = signal<string | null>(null);
  protected readonly mapFocus = signal<FloorMapFocus | null>(null);
  /** The map card full screen, for a control-room wall display. */
  protected readonly canFullscreen = document.fullscreenEnabled;
  protected readonly fullscreen = signal(false);
  private focusSeq = 0;
  /** What the URL last asked for, as this page shows it, so its own URL updates aren't replayed. */
  private readonly shown: { asset: string | null; zone: string | null } = { asset: null, zone: null };

  /** The floor itself: laid out once per floor, while the pins below move every few seconds. */
  protected readonly plan = computed(() => atFloorPlan(this.store, this.store.floor()));
  protected readonly devices = computed(() => {
    const layers = this.layers();
    const devices = atFloorDevices(this.store, this.store.floor(), new Set([...(layers.has('assets') || layers.has('vehicles') ? ['assets' as const] : []), ...(layers.has('people') ? ['people' as const] : []), ...(layers.has('readers') ? ['readers' as const] : [])]), {
      showNames: this.showNames(),
    });
    return devices.filter((device) => (device.type === 'vehicle' ? layers.has('vehicles') : device.type.startsWith('asset') ? layers.has('assets') : true));
  });
  protected readonly overlays = computed(() => {
    const overlays = atZoneOverlays(this.store, this.store.floor());
    if (this.layers().has('safety')) return overlays;
    return Object.fromEntries(Object.entries(overlays).map(([id, overlay]): [string, FloorMapOverlay] => [id, { ...overlay, restricted: false, value: overlay.value.replace('Restricted · ', '') }]));
  });
  /** "Not seen 2 h+", from the facility's own threshold. */
  protected readonly notSeenLabel = computed(() => `Not seen ${duration(this.store.thresholds().missingAfterMin)}+`);
  protected readonly legend = computed(() =>
    floorMapLegend({
      palette: 'status',
      // No "idle": moving or standing still isn't an exception indoors.
      states: ['normal', 'stale', 'offline', 'alarm'],
      labels: { normal: 'Located', offline: this.notSeenLabel(), alarm: 'Urgent alert' },
      ghost: 'Read at gates',
      halo: 'BLE accuracy',
      zones: this.layers().has('safety') ? ['alert', 'restricted'] : ['alert'],
    }),
  );

  // ── Headline figures ───────────────────────────────────────────────────────────────────────────

  protected readonly kpis = computed(() => {
    const assets = this.store.activeAssets();
    const total = assets.length;
    const located = assets.filter((asset) => this.store.connectivity(asset) === 'online').length;
    const uncertain = assets.filter((asset) => this.store.connectivity(asset) === 'uncertain').length;
    const summary = this.store.summary();
    const breaches = this.store.openAlerts().filter((alert) => alert.kind === 'geofence' || alert.kind === 'proximity' || alert.kind === 'wander');
    const people = breaches.filter((alert) => alert.personId).length;
    const since = this.store.now() - DAY;
    const moved = new Set(this.store.movements().filter((move) => move.at > since).map((move) => move.assetId));
    const still = assets.filter((asset) => !moved.has(asset.id)).length;
    const tracked = assets.filter((asset) => asset.wms);
    const off = tracked.filter((asset) => this.store.wmsConflict(asset)).length;
    return {
      located: String(percent(located, total)),
      locatedNote: uncertain ? `${grouped(uncertain)} position uncertain` : `${grouped(located)} of ${grouped(total)} tags`,
      locatedLink: uncertain ? { connectivity: 'uncertain' } : null,
      notSeen: grouped(summary.missing),
      notSeenNote: summary.missing ? `${grouped(assets.filter((asset) => asset.critical && this.store.connectivity(asset) === 'missing').length)} critical` : 'Every tag reporting',
      breaches: grouped(breaches.length),
      breachesNote: breaches.length ? `${count(breaches.length - people, 'asset')} · ${count(people, 'person', 'people')}` : 'All zones clear',
      utilisation: String(percent(summary.inUse, total)),
      utilisationNote: `${grouped(still)} not moved in 24 h`,
      wms: tracked.length ? String(percent(tracked.length - off, tracked.length)) : '—',
      wmsNote: tracked.length ? (off ? `${grouped(off)} off their WMS location` : 'All where WMS says') : 'No WMS-linked stock',
    };
  });

  // ── Needs attention ────────────────────────────────────────────────────────────────────────────

  protected readonly attention = computed(() => {
    const open = this.store.openAlerts();
    return GROUPS.map((group) => {
      const alerts = open.filter((alert) => group.kinds.includes(alert.kind));
      return { ...group, alerts: alerts.slice(0, PER_GROUP), more: Math.max(0, alerts.length - PER_GROUP), link: group.kinds.length === 1 ? { kind: group.kinds[0] } : { status: 'open' } };
    }).filter((group) => group.alerts.length);
  });
  protected readonly openCount = computed(() => this.store.openAlerts().length);

  // ── Zone panel ─────────────────────────────────────────────────────────────────────────────────

  protected readonly zone = computed(() => {
    const zone = this.zoneId() ? this.store.zoneById().get(this.zoneId()!) : undefined;
    return zone && zone.floorId === this.store.floorId() ? zone : undefined;
  });
  protected readonly zoneDetail = computed(() => {
    const zone = this.zone();
    if (!zone) return null;
    const assets = this.store.assets().filter((asset) => asset.zoneId === zone.id && asset.lifecycle !== 'retired');
    return {
      zone,
      assets: assets.slice().sort((a, b) => Number(b.critical) - Number(a.critical) || a.name.localeCompare(b.name)),
      away: this.store.activeAssets().filter((asset) => asset.homeZoneId === zone.id && asset.zoneId !== zone.id).length,
      people: this.store.people().filter((person) => person.zoneId === zone.id),
      readers: this.store.readers().filter((reader) => reader.zoneId === zone.id),
      rules: this.store.safetyZones().filter((rule) => rule.active && rule.zoneIds.includes(zone.id)),
      alerts: this.store.openAlerts().filter((alert) => alert.zoneId === zone.id),
    };
  });

  constructor() {
    // Deep links from other pages: `?asset=` flies to the asset, `?zone=` shows the zone. The URL this
    // page writes itself (syncUrl) comes back through here too, so what is already shown is skipped.
    effect(() => {
      const params = this.query();
      untracked(() => {
        const asset = params.get('asset');
        const zone = params.get('zone');
        if (asset && asset !== this.shown.asset) this.locate(asset, false);
        else if (!asset && zone && zone !== this.shown.zone && this.store.zoneById().has(zone)) this.selectZone(zone, false, true);
      });
    });
    // The same request on this page (Find, choosing the same asset again).
    effect(() => {
      const request = this.focus.request();
      if (!request) return;
      untracked(() => (request.kind === 'asset' ? this.locate(request.id) : this.selectZone(request.id, true, true)));
    });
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

  /** People in the selected zone as avatars: anonymous (role glyph) until names are shown. */
  protected peopleStack(people: readonly { readonly id: string; readonly name: string; readonly role: string; readonly tagId: string }[]): StackPerson[] {
    return people.map((person) => ({ id: person.id, label: this.privacy.personLabel(person), anonymous: !this.showNames() }));
  }

  protected openPerson(person: StackPerson): void {
    this.links.go('people', { person: person.id });
  }

  // ── Attention rail on a tablet: swipe to acknowledge or resolve; handled rows fold away ────────

  private readonly toast = inject(Toaster);
  private readonly handled = handledAlerts();
  protected readonly ackAction: SwipeAction = { label: 'Acknowledge', icon: 'eye', tone: 'var(--color-info)' };
  protected readonly resolveAction: SwipeAction = { label: 'Resolve', icon: 'check', tone: 'var(--color-success)', check: true };

  protected swipe(alert: AtAlert, side: SwipeSide): void {
    if (side === 'start') {
      this.store.acknowledge(alert.id);
      this.toast.info('Acknowledged', alert.title);
    } else {
      this.store.resolve(alert.id);
      this.toast.success('Resolved', alert.title);
    }
  }

  protected leave(event: AnimationCallbackEvent, id: string): void {
    if (this.handled.has(id)) collapseLeave(event);
    else event.animationComplete();
  }

  protected personLabel(person: { readonly name: string; readonly role: string; readonly tagId: string }): string {
    return this.privacy.personLabel(person);
  }

  /** Show a zone; with `fly`, the map also flies to it. */
  protected selectZone(id: string | null, sync = true, fly = false): void {
    this.zoneId.set(id);
    if (id && fly) {
      const zone = this.store.zoneById().get(id);
      if (zone && zone.floorId !== this.store.floorId()) this.store.setFloor(zone.floorId);
      this.mapFocus.set({ kind: 'room', id, seq: ++this.focusSeq });
    }
    this.shown.zone = id;
    if (sync) this.syncUrl({ zone: id, asset: null });
  }

  /**
   * Fly to an asset on its floor, pulse it and show its zone. Its record opens only when asked
   * (`open`): the drawer would cover the very spot the map just flew to.
   */
  protected locate(id: string, sync = true, open = false): void {
    const asset = this.store.assetById().get(id);
    if (!asset) return;
    this.store.setFloor(asset.floorId);
    this.zoneId.set(asset.zoneId);
    this.openId.set(open ? id : null);
    const layer: Layer = isVehicle(asset) ? 'vehicles' : 'assets';
    if (!this.layers().has(layer)) this.toggleLayer(layer);
    this.mapFocus.set({ kind: 'device', id, seq: ++this.focusSeq });
    this.shown.asset = id;
    if (sync) this.syncUrl({ zone: null, asset: id });
  }

  /** An alert in the rail: its asset on the map, else its zone, else the alert itself. */
  protected openAlert(alert: AtAlert): void {
    if (alert.assetId && this.store.assetById().has(alert.assetId)) this.locate(alert.assetId);
    else if (alert.zoneId && this.store.zoneById().has(alert.zoneId)) this.selectZone(alert.zoneId, true, true);
    else this.links.go('alerts', { alert: alert.id });
  }

  /** A pin's "Details": an asset's record opens here (it is already on screen); a person or a reader opens on its own page. */
  protected openDevice(id: string): void {
    if (this.store.assetById().has(id)) this.openId.set(id);
    else if (this.store.people().some((person) => person.id === id)) this.links.go('people', { person: id });
    else this.links.go('infrastructure', { reader: id });
  }

  protected closeAsset(): void {
    this.openId.set(null);
    this.syncUrl({ asset: null });
  }

  private syncUrl(params: Record<string, string | null>): void {
    if ('asset' in params) this.shown.asset = params['asset'];
    if ('zone' in params) this.shown.zone = params['zone'];
    void this.router.navigate([], { relativeTo: this.route, queryParams: params, queryParamsHandling: 'merge', replaceUrl: true });
  }
}

function percent(part: number, whole: number): number {
  return whole ? Math.round((part / whole) * 100) : 0;
}

/** "2 h", "90 min": a threshold the way people say it. */
function duration(minutes: number): string {
  return minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`;
}

