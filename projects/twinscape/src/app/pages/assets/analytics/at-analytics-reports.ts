import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { FilterBar, FilterChangeEvent, FilterDropdown, Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { AssetStore } from '../workspace/at-store';
import { downloadText, toCsv } from '../workspace/at.format';
import { REPORTS, ReportColumn, ReportDef, ReportRow, cellSort, cellText } from './at-report-builders';
import { pdfPending } from '../../../shared/export/pdf-pending';

interface SortState {
  readonly key: string;
  readonly dir: 1 | -1;
}

/** Rows quoted in an email body; mail clients cut long mailto links. */
const EMAIL_ROWS = 15;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] ?? char);
}

/**
 * Analytics › Reports: how the fleet is used and what is going wrong. Each report opens as a table
 * that can be searched, sorted and reordered, then printed, downloaded as CSV or emailed.
 */
@Component({
  selector: 'at-analytics-reports',
  imports: [FilterBar, TsIcon],
  templateUrl: './at-analytics-reports.html',
  styleUrls: ['../workspace/at-shared.css', './at-analytics-reports.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtAnalyticsReports {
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
  /** The value picked per filter column; a column left out shows every row. */
  protected readonly picked = signal<Readonly<Record<string, string>>>({});
  protected readonly sort = signal<SortState | null>(null);
  /** Column keys in the order the user dragged them into; empty means the report's own order. */
  private readonly order = signal<readonly string[]>([]);
  protected readonly dragging = signal<string | null>(null);
  /** The column the dragged one will land before; and the one that just landed (it flashes). */
  protected readonly dropTarget = signal<string | null>(null);
  protected readonly landed = signal<string | null>(null);
  private landTimer?: ReturnType<typeof setTimeout>;

  protected readonly columns = computed<readonly ReportColumn[]>(() => {
    const columns = this.table()?.columns ?? [];
    const order = this.order();
    if (!order.length) return columns;
    const byKey = new Map(columns.map((column) => [column.key, column]));
    return order.map((key) => byKey.get(key)).filter((column): column is ReportColumn => !!column);
  });

  /** One dropdown per filter column of the open report, listing the values that column holds. */
  protected readonly dropdowns = computed<FilterDropdown[]>(() => {
    const report = this.open();
    const table = this.table();
    if (!report || !table) return [];
    const picked = this.picked();
    return report.filters.flatMap((key) => {
      const column = table.columns.find((item) => item.key === key);
      if (!column) return [];
      const values = [...new Set(table.rows.map((row) => cellText(row[key])).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      const options = [{ id: 'all', label: `Any ${column.label.toLowerCase()}` }, ...values.map((value) => ({ id: value, label: value }))];
      return [{ id: key, label: column.label, options, selected: picked[key] ?? 'all', mode: 'single' as const, width: '13rem', searchable: values.length > 8 }];
    });
  });

  protected readonly rows = computed<readonly ReportRow[]>(() => {
    const table = this.table();
    if (!table) return [];
    const query = this.search().trim().toLowerCase();
    const picked = Object.entries(this.picked()).filter(([, value]) => value !== 'all');
    let rows = table.rows.filter((row) => picked.every(([key, value]) => cellText(row[key]) === value) && (!query || Object.values(row).some((cell) => cellText(cell).toLowerCase().includes(query))));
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

  protected readonly cellText = cellText;

  protected readonly counts = computed(() => new Map(REPORTS.map((report) => [report.id, report.build(this.store).rows.length])));

  protected openReport(report: ReportDef | null): void {
    this.search.set('');
    this.picked.set({});
    this.sort.set(null);
    this.order.set([]);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { report: report?.id ?? null }, queryParamsHandling: 'merge' });
  }

  protected filter(event: FilterChangeEvent): void {
    this.picked.update((picked) => ({ ...picked, [event.id]: event.option.id }));
  }

  protected clearFilters(): void {
    this.search.set('');
    this.picked.set({});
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

  /** Drag lift: the column header rises off the table as a floating chip that follows the pointer. */
  protected dragStart(event: DragEvent, key: string): void {
    this.dragging.set(key);
    const transfer = event.dataTransfer;
    if (!transfer) return;
    transfer.setData('text/plain', key);
    transfer.effectAllowed = 'move';
    const label = this.columns().find((column) => column.key === key)?.label ?? key;
    const ghost = liftedChip(label);
    document.body.append(ghost);
    transfer.setDragImage(ghost, 28, 26);
    // The browser has its snapshot once dragstart returns.
    setTimeout(() => ghost.remove());
  }

  protected dragOver(event: DragEvent, key: string): void {
    if (!this.dragging()) return;
    event.preventDefault();
    if (this.dropTarget() !== key) this.dropTarget.set(key);
  }

  protected drop(event: DragEvent, target: string): void {
    event.preventDefault();
    const moving = this.dragging();
    this.dragEnd();
    if (!moving || moving === target) return;
    const keys = this.columns().map((column) => column.key);
    keys.splice(keys.indexOf(moving), 1);
    keys.splice(keys.indexOf(target), 0, moving);
    this.order.set(keys);
    clearTimeout(this.landTimer);
    this.landed.set(moving);
    this.landTimer = setTimeout(() => this.landed.set(null), 800);
  }

  protected dragEnd(): void {
    this.dragging.set(null);
    this.dropTarget.set(null);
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

  /** PDF export waits on the backend. */
  protected exportPdf(): void {
    pdfPending(this.toast);
  }
}

/**
 * The image dragged under the pointer: the column's name on a raised card, tilted a touch, with a
 * soft shadow. Built off-screen with inline styles (it lives in <body>, outside this component's
 * styles), padded so the shadow is inside the snapshot.
 */
function liftedChip(label: string): HTMLElement {
  const dark = document.documentElement.classList.contains('dark');
  const frame = document.createElement('div');
  frame.style.cssText = 'position:fixed;top:-200px;left:-200px;padding:14px 18px 22px;pointer-events:none;';
  const chip = document.createElement('div');
  chip.textContent = label;
  chip.style.cssText = [
    'display:inline-flex;align-items:center;gap:8px;padding:8px 14px;border-radius:10px',
    'font:600 11px/1 Inter,system-ui,sans-serif;letter-spacing:0.06em;text-transform:uppercase',
    `color:${dark ? '#fff' : '#1f2a3d'};background:${dark ? '#211b2c' : '#fff'}`,
    'border:1.5px solid #8b5cf6;transform:rotate(-2deg) scale(1.04)',
    'box-shadow:0 12px 24px -10px rgba(76,29,149,.45),0 4px 8px -4px rgba(15,23,42,.2)',
  ].join(';');
  frame.append(chip);
  return frame;
}
