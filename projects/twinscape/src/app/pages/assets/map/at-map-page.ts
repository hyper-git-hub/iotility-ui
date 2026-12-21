import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TsIcon } from '../../../shared/ui/icon';
import { TsFloorMap } from '../../../shared/ui/floor-map/floor-map';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { AssetDrawer } from '../workspace/asset-drawer';
import { AtMapLayer, atFloorMap, atZoneOverlays } from '../workspace/at-floor-map';
import { Asset } from '../workspace/at.model';
import { ALERT_KIND, CONNECTIVITY, LIFECYCLE, SEVERITY, ago, categoryMeta } from '../workspace/at.format';

interface LayerOption {
  readonly id: AtMapLayer;
  readonly label: string;
}

/**
 * Live map: tags, people and readers on the floor as they move. Find an asset to jump to its floor
 * and zone; select a zone to see what is in it, the rules that cover it and anything wrong there.
 */
@Component({
  selector: 'app-at-map-page',
  imports: [TsIcon, TsFloorMap, AtPageHeader, AssetDrawer],
  templateUrl: './at-map-page.html',
  styleUrls: ['../workspace/at-shared.css', './at-map-page.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtMapPage {
  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });

  protected readonly lifecycle = LIFECYCLE;
  protected readonly connectivityMeta = CONNECTIVITY;
  protected readonly alertKind = ALERT_KIND;
  protected readonly severity = SEVERITY;
  protected readonly ago = ago;

  protected readonly layers = signal<ReadonlySet<AtMapLayer>>(new Set(['assets', 'readers']));
  protected readonly zoneId = signal<string | null>(null);
  protected readonly openId = signal<string | null>(null);
  protected readonly find = signal('');

  protected readonly layerOptions = computed<LayerOption[]>(() => [
    { id: 'assets', label: 'Assets' },
    ...(this.store.kind() === 'hospital' ? [{ id: 'people' as const, label: 'People' }] : []),
    { id: 'readers', label: 'Readers' },
  ]);

  constructor() {
    effect(() => {
      const params = this.query();
      untracked(() => {
        const asset = params.get('asset');
        const zone = params.get('zone');
        if (asset) this.locate(asset, false);
        else if (zone && this.store.zoneById().has(zone)) this.selectZone(zone, false);
      });
    });
  }

  protected readonly plan = computed(() => atFloorMap(this.store, this.store.floor(), this.layers()));
  protected readonly overlays = computed(() => atZoneOverlays(this.store, this.store.floor()));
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
      client: zone.clientId ? this.store.clientById().get(zone.clientId) : undefined,
    };
  });

  protected readonly matches = computed(() => {
    const text = this.find().trim().toLowerCase();
    if (text.length < 2) return [];
    return this.store
      .assets()
      .filter((asset) => `${asset.name} ${asset.tagId} ${asset.serial}`.toLowerCase().includes(text))
      .slice(0, 8);
  });

  protected toggleLayer(id: AtMapLayer): void {
    this.layers.update((set) => {
      const next = new Set(set);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected iconFor(asset: Asset) {
    return categoryMeta(this.store.kind(), asset.category).icon;
  }

  protected selectZone(id: string | null, sync = true): void {
    this.zoneId.set(id);
    if (sync) this.syncUrl({ zone: id, asset: null });
  }

  /** Jump to an asset: its floor, its zone, then its record. */
  protected locate(id: string, sync = true): void {
    const asset = this.store.assetById().get(id);
    if (!asset) return;
    this.find.set('');
    this.store.setFloor(asset.floorId);
    this.zoneId.set(asset.zoneId);
    this.openId.set(id);
    if (!this.layers().has('assets')) this.toggleLayer('assets');
    if (sync) this.syncUrl({ zone: null, asset: id });
  }

  /** The map's device pop-up: assets open here, people and readers on their own pages. */
  protected openDevice(id: string): void {
    if (this.store.assetById().has(id)) this.locate(id);
    else if (this.store.people().some((person) => person.id === id)) this.links.go('people', { person: id });
    else this.links.go('infrastructure', { reader: id });
  }

  protected closeAsset(): void {
    this.openId.set(null);
    this.syncUrl({ asset: null, zone: this.zoneId() });
  }

  private syncUrl(queryParams: Record<string, string | null>): void {
    void this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams, queryParamsHandling: 'merge' });
  }
}
