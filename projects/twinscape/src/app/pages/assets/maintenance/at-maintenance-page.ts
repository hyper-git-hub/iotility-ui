import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Segmented, Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { ListFoot } from '../../../shared/ui/list-foot/list-foot';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetDrawer } from '../workspace/asset-drawer';
import { AssetAction, AssetDialog } from '../workspace/asset-dialog';
import { Asset, WorkOrder } from '../workspace/at.model';
import { DAY, WORK_KIND, WORK_STATUS, categoryMeta, dueLabel, grouped, money, shortDate } from '../workspace/at.format';

type MaintenanceView = 'open' | 'due' | 'done';

/**
 * Maintenance: work orders from scheduled to done, and the assets whose planned service falls due
 * without one. An order in progress takes the asset out of service until it is completed.
 */
@Component({
  selector: 'app-at-maintenance-page',
  imports: [Segmented, TsIcon, ListFoot, AtPageHeader, AssetDrawer, AssetDialog],
  templateUrl: './at-maintenance-page.html',
  styleUrl: '../workspace/at-shared.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtMaintenancePage {
  protected readonly store = inject(AssetStore);
  private readonly toast = inject(Toaster);
  protected readonly workKind = WORK_KIND;
  protected readonly workStatus = WORK_STATUS;
  protected readonly dueLabel = dueLabel;
  protected readonly grouped = grouped;

  protected readonly view = signal<MaintenanceView>('open');
  protected readonly openId = signal<string | null>(null);
  protected readonly action = signal<AssetAction | null>(null);
  protected readonly limit = signal(30);

  protected readonly viewOptions = [
    { id: 'open', label: 'Open orders' },
    { id: 'due', label: 'Service due' },
    { id: 'done', label: 'Completed' },
  ];

  protected readonly open = computed(() =>
    this.store
      .workOrders()
      .filter((order) => order.status === 'scheduled' || order.status === 'in-progress')
      .sort((a, b) => Number(b.status === 'in-progress') - Number(a.status === 'in-progress') || a.dueAt - b.dueAt),
  );

  protected readonly done = computed(() =>
    this.store
      .workOrders()
      .filter((order) => order.status === 'done' || order.status === 'cancelled')
      .sort((a, b) => (b.completedAt ?? b.dueAt) - (a.completedAt ?? a.dueAt)),
  );

  /** Planned service inside the warning window with nothing booked for it yet. */
  protected readonly due = computed(() => {
    const now = this.store.now();
    const window = this.store.thresholds().serviceDueDays * DAY;
    const booked = new Set(this.open().map((order) => order.assetId));
    return this.store
      .activeAssets()
      .flatMap((asset) => {
        const next = this.store.nextServiceAt(asset);
        return next !== null && next - now <= window && !booked.has(asset.id) ? [{ asset, next }] : [];
      })
      .sort((a, b) => a.next - b.next);
  });

  protected readonly figures = computed(() => {
    const now = this.store.now();
    const monthAgo = now - 30 * DAY;
    const recent = this.store.workOrders().filter((order) => order.status === 'done' && (order.completedAt ?? 0) > monthAgo);
    return {
      inProgress: this.open().filter((order) => order.status === 'in-progress').length,
      overdue: this.open().filter((order) => order.dueAt < now).length,
      due: this.due().length,
      done: recent.length,
      spend: money(
        recent.reduce((sum, order) => sum + (order.cost ?? 0), 0),
        this.store.facility().currency,
      ),
    };
  });

  protected readonly count = computed(() => ({ open: this.open().length, due: this.due().length, done: this.done().length })[this.view()]);
  protected readonly visibleCount = computed(() => Math.min(this.limit(), this.count()));

  protected setView(value: string): void {
    this.view.set(value as MaintenanceView);
    this.limit.set(30);
  }

  protected asset(order: WorkOrder): Asset | undefined {
    return this.store.assetById().get(order.assetId);
  }

  protected iconFor(asset: Asset) {
    return categoryMeta(this.store.kind(), asset.category).icon;
  }

  protected date(at: number): string {
    return shortDate(at, this.store.facility().timeZone);
  }

  protected start(order: WorkOrder): void {
    this.store.startWorkOrder(order.id);
    this.toast.info('Work started', `${this.asset(order)?.name ?? 'Asset'} is out of service until the order is completed.`);
  }

  protected complete(order: WorkOrder): void {
    const asset = this.asset(order);
    if (asset) this.action.set({ kind: 'complete', asset, order });
  }

  protected cancel(order: WorkOrder): void {
    this.store.cancelWorkOrder(order.id);
    this.toast.info('Order cancelled', order.title);
  }

  protected schedule(asset: Asset): void {
    this.action.set({ kind: 'work', asset, title: 'Planned service', workKind: 'preventive' });
  }
}
