import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Segmented, Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { ListFoot } from '../../../shared/ui/list-foot/list-foot';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetDrawer } from '../workspace/asset-drawer';
import { AssetAction, AssetDialog } from '../workspace/asset-dialog';
import { Asset, WorkOrder } from '../workspace/at.model';
import { WORK_KIND, WORK_STATUS, categoryMeta, dueLabel, grouped, shortDate } from '../workspace/at.format';
import { PRIORITY, PriorityRow, maintenancePriority } from '../workspace/at-insights';

type MaintenanceView = 'priority' | 'open' | 'done';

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

  protected readonly view = signal<MaintenanceView>('priority');
  protected readonly priorityMeta = PRIORITY;
  protected readonly openId = signal<string | null>(null);
  protected readonly action = signal<AssetAction | null>(null);
  protected readonly limit = signal(30);

  protected readonly viewOptions = [
    { id: 'priority', label: 'Priority' },
    { id: 'open', label: 'Open orders' },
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

  protected readonly priority = computed(() => maintenancePriority(this.store));

  protected readonly figures = computed(() => {
    const rows = this.priority();
    return {
      urgent: rows.filter((row) => row.priority === 'urgent').length,
      service: rows.filter((row) => row.priority === 'overdue' || row.priority === 'due-soon').length,
      overdue: rows.filter((row) => row.priority === 'overdue').length,
      inMaintenance: rows.filter((row) => row.priority === 'in-maintenance').length,
      inProgress: this.open().filter((order) => order.status === 'in-progress').length,
    };
  });

  protected readonly count = computed(() => ({ priority: this.priority().length, open: this.open().length, done: this.done().length })[this.view()]);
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

  protected logMaintenance(row: PriorityRow): void {
    const corrective = row.priority === 'urgent';
    this.action.set({ kind: 'work', asset: row.asset, title: corrective ? row.reason : 'Planned service', workKind: corrective ? 'corrective' : 'preventive' });
  }
}
