import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { Modal, Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { ReaderEditor } from './reader-editor';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { AssetAction, AssetDialog } from '../workspace/asset-dialog';
import { AssetDrawer } from '../workspace/asset-drawer';
import { Asset, Reader } from '../workspace/at.model';
import { TECH, ago, grouped } from '../workspace/at.format';

/**
 * Infrastructure: the readers that locate tags and the tags themselves. Offline readers and zones
 * with no coverage explain "missing" assets; low tag batteries are booked for a swap from here.
 */
@Component({
  selector: 'app-at-infrastructure-page',
  imports: [Modal, TsIcon, AtPageHeader, AssetDialog, AssetDrawer, ReaderEditor],
  templateUrl: './at-infrastructure-page.html',
  styleUrls: ['../workspace/at-shared.css', '../workspace/asset-dialog.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtInfrastructurePage {
  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);
  private readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly tech = TECH;
  protected readonly ago = ago;
  protected readonly grouped = grouped;

  protected readonly highlight = signal<string | null>(null);
  protected readonly action = signal<AssetAction | null>(null);
  protected readonly openId = signal<string | null>(null);
  private readonly toast = inject(Toaster);
  /** undefined = form closed, null = adding a new reader. */
  protected readonly editingReader = signal<Reader | null | undefined>(undefined);
  protected readonly removingReader = signal<Reader | null>(null);

  constructor() {
    effect(() => {
      const id = this.query().get('reader');
      untracked(() => this.highlight.set(id));
    });
  }

  protected readonly readers = computed(() =>
    this.store
      .readers()
      .slice()
      .sort((a, b) => Number(a.online) - Number(b.online) || a.name.localeCompare(b.name)),
  );

  protected readonly gaps = computed(() => {
    const covered = new Set(this.store.readers().filter((reader) => reader.online).map((reader) => reader.zoneId));
    return this.store.zones().filter((zone) => zone.kind !== 'corridor' && !covered.has(zone.id));
  });

  protected readonly lowTags = computed(() => {
    const limit = this.store.thresholds().batteryLowPct;
    const booked = new Set(this.store.workOrders().filter((order) => order.status !== 'done' && order.status !== 'cancelled' && /battery/i.test(order.title)).map((order) => order.assetId));
    return this.store
      .activeAssets()
      .filter((asset) => asset.battery !== null && asset.battery <= limit * 1.5)
      .sort((a, b) => (a.battery ?? 0) - (b.battery ?? 0))
      .map((asset) => ({ asset, booked: booked.has(asset.id), low: (asset.battery ?? 0) <= limit }));
  });

  protected readonly figures = computed(() => {
    const readers = this.store.readers();
    const live = this.store.activeAssets().filter((asset) => TECH[asset.tech].live);
    return {
      readers: readers.length,
      offline: readers.filter((reader) => !reader.online).length,
      tags: this.store.activeAssets().length,
      live: live.length,
      avgBattery: live.length ? Math.round(live.reduce((sum, asset) => sum + (asset.battery ?? 0), 0) / live.length) : 0,
    };
  });

  protected readonly techMix = computed(() =>
    (Object.keys(TECH) as (keyof typeof TECH)[]).map((key) => ({ key, ...TECH[key], count: this.store.activeAssets().filter((asset) => asset.tech === key).length })),
  );

  protected swap(asset: Asset): void {
    this.action.set({ kind: 'work', asset, title: `Replace tag battery (${asset.tagId})`, workKind: 'corrective' });
  }

  protected onReaderSaved(reader: Reader): void {
    this.toast.success(this.editingReader() ? 'Reader saved' : 'Reader added', reader.name);
    this.editingReader.set(undefined);
    this.highlight.set(reader.id);
  }

  protected removeReader(): void {
    const reader = this.removingReader();
    if (!reader) return;
    this.store.removeReader(reader.id);
    this.removingReader.set(null);
    this.toast.success('Reader removed', reader.name);
  }
}
