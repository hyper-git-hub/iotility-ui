import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Modal, Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetDrawer } from '../workspace/asset-drawer';
import { AssetAction, AssetDialog } from '../workspace/asset-dialog';
import { Asset, Disposal, DisposalStatus } from '../workspace/at.model';
import { DAY, DISPOSAL_METHOD, DISPOSAL_STATUS, categoryMeta, grouped, money, shortDate } from '../workspace/at.format';

const ORDER: Readonly<Record<DisposalStatus, number>> = { requested: 0, approved: 1, completed: 2, rejected: 3 };
/** Offline this long and an asset is suggested for write-off. */
const GONE_AFTER = 2 * DAY;
const DEAD_BATTERY_PCT = 10;

/** An asset no one has asked to dispose of yet, but which looks lost or dead. */
interface Candidate {
  readonly asset: Asset;
  readonly reason: string;
}

/**
 * Disposals: retiring an asset takes a request, an approval by a different administrator and a
 * recorded outcome. Book value is shown beside each so the write-off is visible before approval.
 */
@Component({
  selector: 'app-at-disposals-page',
  imports: [Modal, TsIcon, AtPageHeader, AssetDrawer, AssetDialog],
  templateUrl: './at-disposals-page.html',
  styleUrls: ['../workspace/at-shared.css', '../workspace/asset-dialog.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtDisposalsPage {
  protected readonly store = inject(AssetStore);
  private readonly toast = inject(Toaster);
  protected readonly method = DISPOSAL_METHOD;
  protected readonly status = DISPOSAL_STATUS;
  protected readonly grouped = grouped;

  protected readonly openId = signal<string | null>(null);
  protected readonly action = signal<AssetAction | null>(null);
  protected readonly completing = signal<Disposal | null>(null);
  protected readonly recovered = signal('');
  protected readonly recoveredError = computed(() => {
    const value = Number(this.recovered());
    return this.recovered().trim() === '' || !Number.isFinite(value) || value < 0 ? 'Enter the amount recovered (0 if none).' : '';
  });

  protected readonly rows = computed(() =>
    this.store
      .disposals()
      .slice()
      .sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.requestedAt - a.requestedAt),
  );

  /** Offline two days or more, or a dead tag that has stopped reporting, with no disposal open. */
  protected readonly candidates = computed<Candidate[]>(() => {
    const now = this.store.now();
    const open = new Set(this.store.disposals().filter((item) => item.status !== 'rejected').map((item) => item.assetId));
    return this.store
      .activeAssets()
      .filter((asset) => !open.has(asset.id) && this.store.connectivity(asset) === 'missing' && now - asset.lastSeenAt >= GONE_AFTER)
      .map((asset) => {
        const days = Math.floor((now - asset.lastSeenAt) / DAY);
        const dead = asset.battery !== null && asset.battery < DEAD_BATTERY_PCT;
        return { asset, reason: dead ? `Tag dead: battery ${asset.battery}%, silent ${days} days` : `Offline for ${days} days` };
      })
      .sort((a, b) => a.asset.lastSeenAt - b.asset.lastSeenAt);
  });

  protected readonly figures = computed(() => {
    const items = this.store.disposals();
    const completed = items.filter((item) => item.status === 'completed');
    const currency = this.store.facility().currency;
    return {
      pending: items.filter((item) => item.status === 'requested').length,
      approved: items.filter((item) => item.status === 'approved').length,
      completed: completed.length,
      candidates: this.candidates().length,
      recovered: money(completed.reduce((sum, item) => sum + (item.recovered ?? 0), 0), currency),
    };
  });

  protected asset(item: Disposal): Asset | undefined {
    return this.store.assetById().get(item.assetId);
  }

  protected iconFor(asset: Asset) {
    return categoryMeta(this.store.kind(), asset.category).icon;
  }

  protected date(at: number): string {
    return shortDate(at, this.store.facility().timeZone);
  }

  /** Why the current user can't approve, so the disabled button explains itself. */
  protected blockedReason(item: Disposal): string {
    if (!this.store.isAdmin()) return 'Only administrators approve disposals';
    return item.requestedBy === this.store.userName() ? 'You requested this, so another administrator must approve it' : '';
  }

  protected dispose(asset: Asset): void {
    this.action.set({ kind: 'dispose', asset });
  }

  protected decide(item: Disposal, approve: boolean): void {
    this.store.decideDisposal(item.id, approve);
    const name = this.asset(item)?.name ?? 'Asset';
    if (approve) this.toast.success('Disposal approved', name);
    else this.toast.info('Disposal rejected', `${name} is back in service`);
  }

  protected startComplete(item: Disposal): void {
    this.recovered.set('');
    this.completing.set(item);
  }

  protected complete(): void {
    const item = this.completing();
    if (!item || this.recoveredError()) return;
    this.store.completeDisposal(item.id, Number(this.recovered()));
    this.toast.success('Asset retired', `${this.asset(item)?.name ?? 'Asset'} disposed and its tag released`);
    this.completing.set(null);
  }
}
