import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { BarChart, ChartCard, ChartSeries, ChartSlice, DonutChart, Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { IconName } from '../../../shared/ui/icons';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AlertKind } from '../workspace/at.model';
import { ALERT_KIND, DISPOSAL_METHOD, DISPOSAL_STATUS, SEVERITY, WORK_KIND, WORK_STATUS, downloadText, shortDate, toCsv } from '../workspace/at.format';
import { exportRegister } from '../workspace/at-export';

interface ReportDef {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly icon: IconName;
  readonly rows: () => number;
  readonly run: () => void;
}

const KIND_COLOR: Readonly<Record<AlertKind, string>> = {
  geofence: '#ef4444',
  wander: '#e11d48',
  missing: '#f97316',
  battery: '#eab308',
  overdue: '#8b5cf6',
  service: '#0ea5e9',
  warranty: '#64748b',
  wms: '#14b8a6',
  reader: '#6366f1',
  contract: '#d946ef',
};

/**
 * Reports: how the fleet is used and what is going wrong, with every register and log downloadable
 * as CSV for finance, audit or the CMMS.
 */
@Component({
  selector: 'app-at-reports-page',
  imports: [BarChart, ChartCard, DonutChart, TsIcon, AtPageHeader],
  templateUrl: './at-reports-page.html',
  styleUrls: ['../workspace/at-shared.css', './at-reports-page.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtReportsPage {
  protected readonly store = inject(AssetStore);
  private readonly toast = inject(Toaster);

  /** Share of each category in use: low means idle stock, near 100 % means a shortage. */
  protected readonly utilisation = computed(() => {
    const categories = this.store.categories();
    const keys = Object.keys(categories).filter((key) => this.store.activeAssets().some((asset) => asset.category === key));
    const pct = keys.map((key) => {
      const items = this.store.activeAssets().filter((asset) => asset.category === key);
      return Math.round((items.filter((asset) => asset.lifecycle === 'in_use').length / items.length) * 100);
    });
    const series: ChartSeries[] = [{ name: 'In use %', data: pct, color: '#6366f1' }];
    return { categories: keys.map((key) => categories[key].label), series };
  });

  protected readonly alertMix = computed<ChartSlice[]>(() => {
    const counts = new Map<AlertKind, number>();
    for (const alert of this.store.alerts()) if (alert.status !== 'resolved') counts.set(alert.kind, (counts.get(alert.kind) ?? 0) + 1);
    return [...counts].map(([kind, value]) => ({ label: ALERT_KIND[kind].label, value, color: KIND_COLOR[kind] }));
  });

  protected readonly reports = computed<ReportDef[]>(() => [
    { id: 'register', title: 'Asset register', description: 'Every asset with location, status, holder and book value.', icon: 'list', rows: () => this.store.assets().length, run: () => exportRegister(this.store, this.store.assets(), this.file('asset-register')) },
    { id: 'alerts', title: 'Alert log', description: 'Every alert raised, its severity and who handled it.', icon: 'bell', rows: () => this.store.alerts().length, run: () => this.alertsCsv() },
    { id: 'custody', title: 'Custody history', description: 'Issues and returns, by asset, holder and user.', icon: 'user', rows: () => this.custody().length, run: () => this.auditCsv('custody-history', this.custody()) },
    { id: 'maintenance', title: 'Work orders', description: 'Planned and corrective work, assignees and cost.', icon: 'sliders', rows: () => this.store.workOrders().length, run: () => this.ordersCsv() },
    { id: 'disposals', title: 'Disposals', description: 'Requests, approvals, method and value recovered.', icon: 'trash', rows: () => this.store.disposals().length, run: () => this.disposalsCsv() },
    { id: 'movements', title: 'Movement log', description: 'Zone-to-zone moves of every tag, for traceability.', icon: 'arrow', rows: () => this.store.movements().length, run: () => this.movementsCsv() },
    { id: 'audit', title: 'Audit trail', description: 'Every change made to any asset, with the user who made it.', icon: 'history', rows: () => this.store.auditLog().length, run: () => this.auditCsv('audit-trail', this.store.auditLog()) },
  ]);

  private readonly custody = computed(() => this.store.auditLog().filter((entry) => entry.action === 'checked-out' || entry.action === 'checked-in'));

  protected download(report: ReportDef): void {
    if (!report.rows()) {
      this.toast.info('Nothing to export', `${report.title} has no rows yet.`);
      return;
    }
    report.run();
  }

  private file(name: string): string {
    return `${this.store.facility().id}-${name}-${new Date(this.store.now()).toISOString().slice(0, 10)}.csv`;
  }

  private date(at: number | undefined): string {
    return at ? shortDate(at, this.store.facility().timeZone) : '';
  }

  private name(assetId: string): string {
    return this.store.assetById().get(assetId)?.name ?? assetId;
  }

  private alertsCsv(): void {
    const rows = this.store.alerts().map((alert) => [this.date(alert.createdAt), ALERT_KIND[alert.kind].label, SEVERITY[alert.severity], alert.title, alert.detail, this.store.zoneName(alert.zoneId), alert.status, alert.handledBy ?? '', alert.note ?? '']);
    downloadText(this.file('alerts'), toCsv([['raised', 'type', 'severity', 'title', 'detail', 'zone', 'status', 'handled_by', 'note'], ...rows]));
  }

  private ordersCsv(): void {
    const rows = this.store.workOrders().map((order) => [order.id, this.name(order.assetId), WORK_KIND[order.kind], order.title, WORK_STATUS[order.status].label, order.assignee, this.date(order.dueAt), this.date(order.completedAt), order.cost ?? '', order.note ?? '']);
    downloadText(this.file('work-orders'), toCsv([['order', 'asset', 'type', 'title', 'status', 'assignee', 'due', 'completed', 'cost', 'note'], ...rows]));
  }

  private disposalsCsv(): void {
    const rows = this.store.disposals().map((item) => [this.name(item.assetId), item.reason, DISPOSAL_METHOD[item.method], DISPOSAL_STATUS[item.status].label, item.requestedBy, this.date(item.requestedAt), item.decidedBy ?? '', this.date(item.decidedAt), this.date(item.completedAt), item.recovered ?? '']);
    downloadText(this.file('disposals'), toCsv([['asset', 'reason', 'method', 'status', 'requested_by', 'requested', 'decided_by', 'decided', 'completed', 'recovered'], ...rows]));
  }

  private movementsCsv(): void {
    const rows = this.store
      .movements()
      .slice()
      .sort((a, b) => b.at - a.at)
      .map((move) => [this.date(move.at), this.name(move.assetId), this.store.zoneName(move.fromZoneId), this.store.zoneName(move.toZoneId)]);
    downloadText(this.file('movements'), toCsv([['at', 'asset', 'from', 'to'], ...rows]));
  }

  private auditCsv(name: string, entries: ReturnType<AssetStore['auditLog']>): void {
    const rows = entries.map((entry) => [this.date(entry.at), this.name(entry.assetId), entry.action, entry.detail, entry.actor]);
    downloadText(this.file(name), toCsv([['at', 'asset', 'action', 'detail', 'by'], ...rows]));
  }
}
