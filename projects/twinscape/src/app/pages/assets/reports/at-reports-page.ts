import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { BarChart, ChartCard, ChartSeries, ChartSlice, DonutChart, FilterBar, FilterChangeEvent, FilterDropdown, Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AlertKind } from '../workspace/at.model';
import { ALERT_KIND, downloadText, toCsv } from '../workspace/at.format';
import { REPORTS, ReportColumn, ReportDef, ReportRow, cellSort, cellText } from './at-report-builders';

interface SortState {
  readonly key: string;
  readonly dir: 1 | -1;
}

const KIND_COLOR: Readonly<Record<AlertKind, string>> = {
  geofence: '#ef4444',
  proximity: '#f43f5e',
  wander: '#e11d48',
  missing: '#f97316',
  battery: '#eab308',
  overdue: '#8b5cf6',
  service: '#0ea5e9',
  warranty: '#64748b',
  wms: '#14b8a6',
  reader: '#6366f1',
};

/** Rows quoted in an email body; mail clients cut long mailto links. */
const EMAIL_ROWS = 15;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? char);
}

/**
 * Reports: how the fleet is used and what is going wrong. Each report opens as a table that can be
 * searched, sorted and reordered, then printed, downloaded as CSV or emailed.
 */
@Component({
  selector: 'app-at-reports-page',
  imports: [BarChart, ChartCard, DonutChart, FilterBar, TsIcon, AtPageHeader],
  templateUrl: './at-reports-page.html',
  styleUrls: ['../workspace/at-shared.css', './at-reports-page.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtReportsPage {
  protected readonly store = inject(AssetStore);
  private readonly toast = inject(Toaster);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly reports = REPORTS;

  /** The open report lives in the URL so Back closes it and a link reopens it. */
  private readonly openId = toSignal(this.route.queryParamMap.pipe(map((params) => params.get('report'))), { initialValue: null });
  protected readonly open = computed(() => REPORTS.find((report) => report.id === this.openId()) ?? null);
  protected readonly table = computed(() => this.open()?.build(this.store) ?? null);

  protected readonly search = signal('');
  protected readonly assetFilter = signal('all');
  protected readonly sort = signal<SortState | null>(null);
  /** Column keys in the order the user dragged them into; empty means the report's own order. */
  private readonly order = signal<readonly string[]>([]);
  protected readonly dragging = signal<string | null>(null);

  protected readonly columns = computed<readonly ReportColumn[]>(() => {
    const columns = this.table()?.columns ?? [];
    const order = this.order();
    if (!order.length) return columns;
    const byKey = new Map(columns.map((column) => [column.key, column]));
    return order.map((key) => byKey.get(key)).filter((column): column is ReportColumn => !!column);
  });

  /** Movement history is read one asset at a time, as the demo does. */
  protected readonly dropdowns = computed<FilterDropdown[]>(() => {
    if (this.open()?.id !== 'movements') return [];
    const moved = new Set(this.store.movements().map((move) => move.assetId));
    const options = this.store
      .assets()
      .filter((asset) => moved.has(asset.id))
      .map((asset) => ({ id: asset.name, label: asset.name }))
      .sort((a, b) => a.label.localeCompare(b.label));
    return [{ id: 'asset', label: 'Asset', options: [{ id: 'all', label: 'All assets' }, ...options], selected: this.assetFilter(), mode: 'single', width: '14rem', searchable: true }];
  });

  protected readonly rows = computed<readonly ReportRow[]>(() => {
    const table = this.table();
    if (!table) return [];
    const query = this.search().trim().toLowerCase();
    const asset = this.assetFilter();
    let rows = table.rows.filter((row) => (asset === 'all' || row['asset'] === asset) && (!query || Object.values(row).some((cell) => cellText(cell).toLowerCase().includes(query))));
    const sort = this.sort();
    if (sort) {
      rows = rows.slice().sort((a, b) => {
        const x = cellSort(a[sort.key]);
        const y = cellSort(b[sort.key]);
        const diff = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
        return diff * sort.dir;
      });
    }
    return rows;
  });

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

  protected readonly cellText = cellText;

  protected readonly counts = computed(() => new Map(REPORTS.map((report) => [report.id, report.build(this.store).rows.length])));

  protected openReport(report: ReportDef | null): void {
    this.search.set('');
    this.assetFilter.set('all');
    this.sort.set(null);
    this.order.set([]);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { report: report?.id ?? null }, queryParamsHandling: 'merge' });
  }

  protected filter(event: FilterChangeEvent): void {
    if (event.id === 'asset') this.assetFilter.set(event.option.id);
  }

  protected clearFilters(): void {
    this.search.set('');
    this.assetFilter.set('all');
  }

  /** First click sorts up, second down, third back to the report's order. */
  protected toggleSort(key: string): void {
    const sort = this.sort();
    this.sort.set(sort?.key !== key ? { key, dir: 1 } : sort.dir === 1 ? { key, dir: -1 } : null);
  }

  protected sortState(key: string): 'ascending' | 'descending' | 'none' {
    const sort = this.sort();
    return sort?.key !== key ? 'none' : sort.dir === 1 ? 'ascending' : 'descending';
  }

  protected dragStart(event: DragEvent, key: string): void {
    this.dragging.set(key);
    event.dataTransfer?.setData('text/plain', key);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }

  protected dragOver(event: DragEvent): void {
    if (this.dragging()) event.preventDefault();
  }

  protected drop(event: DragEvent, target: string): void {
    event.preventDefault();
    const moving = this.dragging();
    this.dragging.set(null);
    if (!moving || moving === target) return;
    const keys = this.columns().map((column) => column.key);
    keys.splice(keys.indexOf(moving), 1);
    keys.splice(keys.indexOf(target), 0, moving);
    this.order.set(keys);
  }

  protected download(): void {
    const report = this.open();
    const rows = this.rows();
    if (!report || !rows.length) {
      this.toast.info('Nothing to export', 'No rows match the current search.');
      return;
    }
    const columns = this.columns();
    downloadText(this.fileName(report), toCsv([columns.map((column) => column.label), ...rows.map((row) => columns.map((column) => cellText(row[column.key])))]));
  }

  /** Prints the table on its own sheet, so the sidebar and the rest of the app stay off the paper. */
  protected print(): void {
    const report = this.open();
    if (!report) return;
    const sheet = window.open('', '_blank', 'width=1000,height=720');
    if (!sheet) {
      this.toast.warning('Print blocked', 'Allow pop-ups for this site to print reports.');
      return;
    }
    const columns = this.columns();
    const head = columns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join('');
    const body = this.rows()
      .map((row) => `<tr>${columns.map((column) => `<td>${escapeHtml(cellText(row[column.key]))}</td>`).join('')}</tr>`)
      .join('');
    const facility = escapeHtml(this.store.facility().name);
    sheet.document.write(
      `<!doctype html><title>${escapeHtml(report.title)}</title><style>body{font:12px system-ui,sans-serif;margin:24px;color:#0f172a}h1{font-size:18px;margin:0}p{color:#64748b;margin:4px 0 16px}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #e2e8f0;padding:6px 8px;text-align:left}th{font-size:10px;text-transform:uppercase;color:#64748b}</style><h1>${escapeHtml(report.title)}</h1><p>${facility} · ${this.rows().length} rows · ${new Date(this.store.now()).toLocaleString()}</p><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`,
    );
    sheet.document.close();
    sheet.focus();
    sheet.print();
  }

  /** Opens the mail app with a summary; the full table goes as the CSV download. */
  protected email(): void {
    const report = this.open();
    if (!report) return;
    const columns = this.columns();
    const rows = this.rows();
    const lines = rows.slice(0, EMAIL_ROWS).map((row) => columns.map((column) => cellText(row[column.key])).join(' | '));
    const more = rows.length > EMAIL_ROWS ? [`…and ${rows.length - EMAIL_ROWS} more rows (download the CSV for the full report).`] : [];
    const body = [`${report.title} — ${this.store.facility().name}`, `${rows.length} rows`, '', columns.map((column) => column.label).join(' | '), ...lines, ...more].join('\n');
    window.location.href = `mailto:?subject=${encodeURIComponent(`${report.title} · ${this.store.facility().short}`)}&body=${encodeURIComponent(body)}`;
  }

  private fileName(report: ReportDef): string {
    return `${this.store.facility().id}-${report.id}-${new Date(this.store.now()).toISOString().slice(0, 10)}.csv`;
  }
}
