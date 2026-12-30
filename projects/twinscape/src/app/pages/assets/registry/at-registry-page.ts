import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { DropdownOption, FilterBar, FilterChangeEvent, FilterDropdown, SegmentOption, Segmented, Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { ListFoot } from '../../../shared/ui/list-foot/list-foot';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetDrawer } from '../workspace/asset-drawer';
import { AssetEditor } from '../workspace/asset-editor';
import { ImportDialog } from '../workspace/import-dialog';
import { Asset, Lifecycle } from '../workspace/at.model';
import { CONNECTIVITY, LIFECYCLE, TECH, TECHS, ago, categoryMeta, stamp } from '../workspace/at.format';
import { exportRegister } from '../workspace/at-export';
import { printLabels } from '../workspace/at-labels';
import { pdfPending } from '../../../shared/export/pdf-pending';

const PAGE = 30;

type QuickFilter = 'all' | 'online' | 'offline' | 'violation';
const QUICK: readonly { id: QuickFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'online', label: 'Online' },
  { id: 'offline', label: 'Offline' },
  { id: 'violation', label: 'Breaking a rule' },
];
const isQuick = (value: string | null): value is QuickFilter => QUICK.some((item) => item.id === value);

/**
 * The asset register: every tag in the facility with where it is, whether it is online and when it
 * was last seen. Filters live in the URL so a figure elsewhere opens the same list; rows can be
 * selected in bulk for labels or export.
 */
@Component({
  selector: 'app-at-registry-page',
  imports: [FilterBar, Segmented, TsIcon, ListFoot, AtPageHeader, AssetDrawer, AssetEditor, ImportDialog],
  templateUrl: './at-registry-page.html',
  styleUrls: ['../workspace/at-shared.css', './at-registry-page.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtRegistryPage {
  protected readonly store = inject(AssetStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(Toaster);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });

  protected readonly connectivityMeta = CONNECTIVITY;
  protected readonly lifecycleMeta = LIFECYCLE;
  protected readonly tech = TECH;
  protected readonly ago = ago;

  protected readonly search = signal('');
  protected readonly quick = signal<QuickFilter>('all');
  protected readonly category = signal('all');
  protected readonly lifecycle = signal('all');
  protected readonly techFilter = signal('all');
  protected readonly zone = signal('all');
  protected readonly openId = signal<string | null>(null);
  /** undefined: editor closed; null: new asset. */
  protected readonly editing = signal<Asset | null | undefined>(undefined);
  protected readonly importing = signal(false);
  protected readonly selected = signal<ReadonlySet<string>>(new Set());
  protected readonly limit = signal(PAGE);

  constructor() {
    effect(() => {
      const params = this.query();
      untracked(() => {
        // Older links filtered by `connectivity=missing|uncertain`: both mean offline now.
        const show = params.get('show') ?? (params.get('connectivity') ? (params.get('connectivity') === 'online' ? 'online' : 'offline') : null);
        this.quick.set(isQuick(show) ? show : 'all');
        this.category.set(params.get('category') ?? 'all');
        this.lifecycle.set(params.get('lifecycle') ?? 'all');
        this.techFilter.set(params.get('tech') ?? 'all');
        this.zone.set(params.get('zone') ?? 'all');
        this.openId.set(params.get('asset'));
      });
    });
    // A new facility has other assets and zones: nothing selected there carries over.
    let facility = this.store.facilityId();
    effect(() => {
      const next = this.store.facilityId();
      if (next === facility) return;
      facility = next;
      untracked(() => {
        this.clearSelection();
        this.zone.set('all');
        this.category.set('all');
        this.syncUrl();
      });
    });
    effect(() => {
      this.search();
      this.quick();
      this.category();
      this.lifecycle();
      this.techFilter();
      this.zone();
      untracked(() => this.limit.set(PAGE));
    });
  }

  protected readonly dropdowns = computed<FilterDropdown[]>(() => {
    const all = (label: string): DropdownOption => ({ id: 'all', label });
    const categories = Object.entries(this.store.categories()).map(([id, meta]) => ({ id, label: meta.label }));
    const lifecycles = (Object.keys(LIFECYCLE) as Lifecycle[]).map((id) => ({ id, label: LIFECYCLE[id].label }));
    const techs = TECHS.map((id) => ({ id, label: TECH[id].label }));
    const zones = this.store.zones().map((zone) => ({ id: zone.id, label: zone.name }));
    return [
      { id: 'category', label: 'Category', options: [all('All categories'), ...categories], selected: this.category(), mode: 'single', width: '12rem', searchable: true },
      { id: 'zone', label: 'Zone', options: [all('All zones'), ...zones], selected: this.zone(), mode: 'single', width: '12rem', searchable: true },
      { id: 'tech', label: 'Tracking', options: [all('BLE and RFID'), ...techs], selected: this.techFilter(), mode: 'single', width: '10rem' },
      { id: 'lifecycle', label: 'Lifecycle', options: [all('Any lifecycle'), ...lifecycles], selected: this.lifecycle(), mode: 'single', width: '11rem' },
    ];
  });

  /** Whether an asset belongs under a quick filter; the counts and the list share it. */
  private matchesQuick(asset: Asset, quick: QuickFilter): boolean {
    switch (quick) {
      case 'violation':
        return this.store.breaches(asset).length > 0;
      case 'online':
      case 'offline':
        return asset.lifecycle !== 'retired' && this.store.connectivity(asset) === quick;
      default:
        return true;
    }
  }

  protected readonly quickOptions = computed<SegmentOption[]>(() => {
    const assets = this.store.assets();
    return QUICK.map((item) => ({ id: item.id, label: `${item.label} (${assets.filter((asset) => this.matchesQuick(asset, item.id)).length})` }));
  });

  protected readonly rows = computed(() => {
    const search = this.search().trim().toLowerCase();
    const quick = this.quick();
    return this.store
      .assets()
      .filter((asset) => {
        if (!this.matchesQuick(asset, quick)) return false;
        if (this.category() !== 'all' && asset.category !== this.category()) return false;
        if (this.lifecycle() !== 'all' && asset.lifecycle !== this.lifecycle()) return false;
        if (this.techFilter() !== 'all' && asset.tech !== this.techFilter()) return false;
        if (this.zone() !== 'all' && asset.zoneId !== this.zone()) return false;
        if (!search) return true;
        return `${asset.name} ${asset.tagId} ${asset.serial} ${asset.model} ${asset.owner} ${this.store.zoneName(asset.zoneId)}`.toLowerCase().includes(search);
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  protected readonly visible = computed(() => this.rows().slice(0, this.limit()));
  protected readonly selectedAssets = computed(() => this.store.assets().filter((asset) => this.selected().has(asset.id)));
  protected readonly allVisibleSelected = computed(() => this.visible().length > 0 && this.visible().every((asset) => this.selected().has(asset.id)));

  protected iconFor(asset: Asset) {
    return categoryMeta(this.store.kind(), asset.category).icon;
  }

  protected flagged(asset: Asset): boolean {
    return this.store.breaches(asset).length > 0;
  }

  protected flagLabel(asset: Asset): string {
    return `Breaking ${this.store.breaches(asset).map((rule) => rule.name).join(', ')}`;
  }

  protected stampOf(at: number): string {
    return stamp(at, this.store.facility().timeZone);
  }

  protected setQuick(id: string): void {
    this.quick.set(isQuick(id) ? id : 'all');
    this.syncUrl();
  }

  protected categoryLabel(asset: Asset): string {
    return categoryMeta(this.store.kind(), asset.category).label;
  }

  protected filter(event: FilterChangeEvent): void {
    const set = { category: this.category, lifecycle: this.lifecycle, tech: this.techFilter, zone: this.zone }[event.id];
    set?.set(event.option.id);
    this.syncUrl();
  }

  protected clear(): void {
    this.search.set('');
    this.quick.set('all');
    this.category.set('all');
    this.lifecycle.set('all');
    this.techFilter.set('all');
    this.zone.set('all');
    this.syncUrl();
  }

  protected open(id: string | null): void {
    this.openId.set(id);
    this.syncUrl();
  }

  protected toggle(id: string): void {
    this.selected.update((set) => {
      const next = new Set(set);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected clearSelection(): void {
    this.selected.set(new Set());
  }

  protected toggleVisible(): void {
    const ids = this.visible().map((asset) => asset.id);
    const select = !this.allVisibleSelected();
    this.selected.update((set) => {
      const next = new Set(set);
      ids.forEach((id) => (select ? next.add(id) : next.delete(id)));
      return next;
    });
  }

  protected print(assets: readonly Asset[]): void {
    if (!printLabels(assets, this.store.facility().name)) this.toast.danger('Labels not opened', 'Allow pop-ups for this site to print labels.');
  }

  protected exportCsv(assets: readonly Asset[]): void {
    exportRegister(this.store, assets, `${this.store.facility().id}-assets.csv`);
  }

  protected saved(id: string): void {
    this.editing.set(undefined);
    this.open(id);
  }

  private syncUrl(): void {
    const value = (signal: string) => (signal === 'all' ? null : signal);
    void this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParams: { show: value(this.quick()), category: value(this.category()), lifecycle: value(this.lifecycle()), tech: value(this.techFilter()), zone: value(this.zone()), asset: this.openId() },
    });
  }

  /** PDF export waits on the backend. */
  protected exportPdf(): void {
    pdfPending(this.toast);
  }
}
