import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Segmented } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { ListFoot } from '../../../shared/ui/list-foot/list-foot';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetDrawer } from '../workspace/asset-drawer';
import { AssetAction, AssetDialog } from '../workspace/asset-dialog';
import { Asset } from '../workspace/at.model';
import { ago, categoryMeta, dueLabel, grouped, shortDate } from '../workspace/at.format';

type CustodyView = 'out' | 'available' | 'history';

/**
 * Custody: who holds what and until when. Overdue loans come first; anything available can be
 * issued from here, and every issue and return is kept as history.
 */
@Component({
  selector: 'app-at-custody-page',
  imports: [Segmented, TsIcon, ListFoot, AtPageHeader, AssetDrawer, AssetDialog],
  templateUrl: './at-custody-page.html',
  styleUrl: '../workspace/at-shared.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtCustodyPage {
  protected readonly store = inject(AssetStore);
  protected readonly ago = ago;
  protected readonly dueLabel = dueLabel;
  protected readonly grouped = grouped;

  protected readonly view = signal<CustodyView>('out');
  protected readonly search = signal('');
  protected readonly openId = signal<string | null>(null);
  protected readonly action = signal<AssetAction | null>(null);
  protected readonly limit = signal(30);

  protected readonly viewOptions = [
    { id: 'out', label: 'On loan' },
    { id: 'available', label: 'Available to issue' },
    { id: 'history', label: 'History' },
  ];

  protected readonly onLoan = computed(() =>
    this.store
      .activeAssets()
      .filter((asset) => asset.custody)
      .sort((a, b) => a.custody!.dueAt - b.custody!.dueAt),
  );

  protected readonly figures = computed(() => {
    const now = this.store.now();
    const loans = this.onLoan();
    return {
      out: loans.length,
      overdue: loans.filter((asset) => asset.custody!.dueAt < now).length,
      dueToday: loans.filter((asset) => asset.custody!.dueAt >= now && asset.custody!.dueAt - now < 86_400_000).length,
      holders: new Set(loans.map((asset) => asset.custody!.holder)).size,
    };
  });

  protected readonly available = computed(() => {
    const text = this.search().trim().toLowerCase();
    return this.store
      .activeAssets()
      .filter((asset) => asset.lifecycle === 'available' && !asset.custody && this.store.connectivity(asset) !== 'missing')
      .filter((asset) => !text || `${asset.name} ${asset.tagId} ${this.store.zoneName(asset.zoneId)}`.toLowerCase().includes(text))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  protected readonly loans = computed(() => {
    const text = this.search().trim().toLowerCase();
    return this.onLoan().filter((asset) => !text || `${asset.name} ${asset.tagId} ${asset.custody!.holder} ${asset.custody!.department}`.toLowerCase().includes(text));
  });

  protected readonly history = computed(() => {
    const text = this.search().trim().toLowerCase();
    return this.store
      .auditLog()
      .filter((entry) => entry.action === 'checked-out' || entry.action === 'checked-in')
      .filter((entry) => !text || `${this.store.assetById().get(entry.assetId)?.name ?? ''} ${entry.detail} ${entry.actor}`.toLowerCase().includes(text));
  });

  protected readonly shown = computed(() => {
    const view = this.view();
    return view === 'out' ? this.loans().length : view === 'available' ? this.available().length : this.history().length;
  });

  protected readonly visibleCount = computed(() => Math.min(this.limit(), this.shown()));

  protected setView(value: string): void {
    this.view.set(value as CustodyView);
    this.limit.set(30);
  }

  protected iconFor(asset: Asset) {
    return categoryMeta(this.store.kind(), asset.category).icon;
  }

  protected date(at: number): string {
    return shortDate(at, this.store.facility().timeZone);
  }

  protected assetName(id: string): string {
    return this.store.assetById().get(id)?.name ?? 'Removed asset';
  }
}
