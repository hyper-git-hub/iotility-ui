import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  DataTable,
  DataTableCellTemplate,
  DataTablePaginationConfig,
  DataTableSkeleton,
  DropdownOption,
  Skeleton,
  TableColumn,
  TableRow,
} from '@iotility/shared-ui';
import { Subscription } from 'rxjs';
import { FeedbackDialogBridgeService } from '../../../shared/services/feedback-dialog-bridge.service';
import { MaintenanceApiService } from '../../../shared/services/maintenance-api.service';
import {
  FineStatus,
  FineSummary,
  ViolationRecord,
  ViolationType,
  ViolationsApiService,
  violationErrorText,
} from '../../../shared/services/violations-api.service';
import { violationTypeName } from '../violations.data';

const PAGE_SIZE = 25;
const NOT_AVAILABLE = '—';
/** Shown when neither the rows, the summary nor the account profile name a currency. */
const FALLBACK_CURRENCY = '£';
const STATUS_LABEL: Record<string, string> = { pending: 'Pending', paid: 'Paid', disputed: 'Disputed', waived: 'Waived', none: 'None' };
const STATUS_TONE: Record<string, string> = { pending: 'warning', paid: 'success', disputed: 'danger', waived: 'info' };
const ACTION_TEXT: Record<'paid' | 'disputed' | 'waived', { verb: string; done: string }> = {
  paid: { verb: 'mark as paid', done: 'marked as paid' },
  disputed: { verb: 'dispute', done: 'disputed' },
  waived: { verb: 'waive', done: 'waived' },
};

/** "GBP" → "£1,410"; a symbol or unknown code is put in front of the number. */
function formatMoney(value: number | string | null | undefined, currency: string): string {
  if (value === null || value === undefined || value === '') return NOT_AVAILABLE;
  const amount = Number(value);
  if (!Number.isFinite(amount)) return NOT_AVAILABLE;
  if (/^[A-Za-z]{3}$/.test(currency)) {
    try {
      return new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency.toUpperCase(), maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(amount);
    } catch {
      // Not an ISO code the browser knows: fall through to the plain prefix.
    }
  }
  const number = amount.toLocaleString('en-GB', { maximumFractionDigits: 2 });
  return currency.length > 1 ? `${currency} ${number}` : `${currency}${number}`;
}

/** Same display as the All Violations table: "4 Mar 2026 · 14:05". */
function formatDate(value: string | null | undefined): string {
  if (!value) return NOT_AVAILABLE;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${date.getDate()} ${date.toLocaleString('en', { month: 'short' })} ${date.getFullYear()} · ${hours}:${minutes}`;
}

@Component({
  selector: 'app-violation-fines',
  imports: [DataTable, DataTableCellTemplate, DataTableSkeleton, Skeleton],
  templateUrl: './violation-fines.html',
  styleUrl: './violation-fines.css',
})
export class ViolationFines {
  private readonly api = inject(ViolationsApiService);
  private readonly feedback = inject(FeedbackDialogBridgeService);
  /** The account currency from the user profile, for rows and tiles that don't send one. */
  private readonly accountCurrency = inject(MaintenanceApiService).currency;
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;
  private summaryRequest?: Subscription;
  private searchTimer?: ReturnType<typeof setTimeout>;

  protected readonly records = signal<ViolationRecord[]>([]);
  protected readonly total = signal(0);
  protected readonly page = signal(1);
  protected readonly loading = signal(true);
  /** False until the first page arrives: the table skeleton shows until then. */
  protected readonly loaded = signal(false);
  /** Why the last page request failed (null when it didn't). */
  protected readonly error = signal<string | null>(null);
  protected readonly search = signal('');
  protected readonly status = signal('all');
  /** Row ids with an update in flight; their buttons are disabled. */
  protected readonly busy = signal<ReadonlySet<string>>(new Set());

  protected readonly summary = signal<FineSummary | null>(null);
  /** Type catalogue, for type names (rows may send the type's key). */
  private readonly types = signal<ViolationType[]>([]);
  protected readonly summaryLoading = signal(true);
  protected readonly summaryError = signal(false);

  protected readonly statusOptions: DropdownOption[] = [
    { id: 'all', label: 'All Statuses' },
    ...(['pending', 'paid', 'disputed', 'waived'] as const).map((id) => ({ id, label: STATUS_LABEL[id] })),
  ];
  protected readonly statusLabel = computed(() => this.statusOptions.find((option) => option.id === this.status())?.label ?? 'All Statuses');

  protected readonly columns: TableColumn[] = [
    { key: 'id', label: 'Reference' },
    { key: 'type', label: 'Violation' },
    { key: 'driver', label: 'Driver' },
    { key: 'vehicle', label: 'Vehicle' },
    { key: 'timestamp', label: 'Date' },
    { key: 'fine', label: 'Fine Amount' },
    { key: 'fineStatus', label: 'Status' },
    { key: 'actions', label: 'Actions' },
  ];
  protected readonly columnLabels = this.columns.map((column) => column.label);

  protected readonly rows = computed<TableRow[]>(() => {
    const fallback = this.currency();
    return this.records().map((record) => {
      const status = String(record.fine_status ?? 'none').toLowerCase();
      return {
        id: record.id == null ? NOT_AVAILABLE : String(record.id),
        type: violationTypeName(record.violation_name || record.violation_type, this.types()) || NOT_AVAILABLE,
        driver: record.driver_name || 'Unassigned',
        vehicle: record.vehicle_name || (record.vehicle != null ? String(record.vehicle) : NOT_AVAILABLE),
        timestamp: formatDate(record.event_generation_time),
        fine: formatMoney(record.fine_amount, record.currency || fallback),
        fineStatus: STATUS_LABEL[status] ?? this.titleCase(status),
        statusKey: status,
        statusTone: STATUS_TONE[status] ?? '',
        actions: '',
      };
    });
  });

  protected readonly pagination = computed<DataTablePaginationConfig>(() => ({
    totalItems: this.total(),
    pageSize: PAGE_SIZE,
    page: this.page(),
    loading: this.loading(),
  }));
  protected readonly subtitle = computed(() => `${this.total()} ${this.total() === 1 ? 'violation' : 'violations'} with financial penalties`);
  protected readonly emptyMessage = computed(() =>
    this.error() ?? (this.search().trim() || this.status() !== 'all' ? 'No fines match these filters.' : 'No fines have been assessed yet.'),
  );

  /** Summary currency, then the account's, then the symbol this screen always showed. */
  private readonly currency = computed(() => this.summary()?.currency || this.accountCurrency() || FALLBACK_CURRENCY);
  protected readonly tiles = computed(() => {
    const summary = this.summary();
    const currency = this.currency();
    const value = (amount: number | null | undefined) => (this.summaryError() ? NOT_AVAILABLE : formatMoney(amount ?? 0, currency));
    return [
      { label: 'Total Assessed', value: value(summary?.assessed) },
      { label: 'Paid', value: value(summary?.paid) },
      { label: 'Pending', value: value(summary?.pending) },
      { label: 'Disputed / Appealed', value: value(summary?.disputed) },
    ];
  });

  constructor() {
    this.api.getTypes().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({ next: (catalog) => this.types.set(catalog.types), error: () => undefined });
    this.load();
    this.loadSummary();
    this.destroyRef.onDestroy(() => clearTimeout(this.searchTimer));
  }

  protected setSearch(value: string): void {
    this.search.set(value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.reload(), 350);
  }

  protected selectStatus(option: DropdownOption): void {
    if (option.id === this.status()) return;
    this.status.set(option.id);
    this.reload();
  }

  protected changePage(page: number): void {
    if (page === this.page()) return;
    this.page.set(page);
    this.load();
  }

  protected retry(): void {
    this.error.set(null);
    this.load();
    if (this.summaryError()) this.loadSummary();
  }

  protected isBusy(row: TableRow): boolean {
    return this.busy().has(String(row['id']));
  }

  protected async setStatus(row: TableRow, status: 'paid' | 'disputed' | 'waived'): Promise<void> {
    const id = String(row['id']);
    if (this.isBusy(row)) return;
    if (status !== 'paid') {
      const confirmed = await this.feedback.open({
        type: 'question',
        title: status === 'disputed' ? 'Dispute this fine?' : 'Waive this fine?',
        message: `${row['fine']} for ${row['type']} (${row['driver']}, ${row['vehicle']}) will be ${ACTION_TEXT[status].done}.`,
        confirmText: status === 'disputed' ? 'Dispute' : 'Waive',
        cancelText: 'Cancel',
        showCancel: true,
      });
      if (!confirmed) return;
    }
    this.busy.update((ids) => new Set([...ids, id]));
    this.api
      .updateFine([id], status)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.clearBusy(id);
          if (Number(response?.status) === 1001 || Number(response?.status) === 1002) {
            this.updateFailed(status, response);
            return;
          }
          // Show the change at once, then bring the page and the tiles in line with the server.
          this.records.update((records) => records.map((record) => (String(record.id) === id ? { ...record, fine_status: status as FineStatus } : record)));
          this.load(true);
          this.loadSummary();
          this.api.summaryChanged.update((tick) => tick + 1);
          void this.feedback.open({
            type: 'success',
            title: 'Fine updated',
            message: `The fine for ${row['type']} was ${ACTION_TEXT[status].done}.`,
            confirmText: 'Done',
            showCancel: false,
          });
        },
        error: (error) => {
          this.clearBusy(id);
          this.updateFailed(status, error);
        },
      });
  }

  private updateFailed(status: 'paid' | 'disputed' | 'waived', error: unknown): void {
    void this.feedback.open({
      type: 'error',
      title: 'Unable to update fine',
      message: violationErrorText(error, `The fine could not be ${ACTION_TEXT[status].done}. Please try again.`),
      showCancel: false,
    });
  }

  private clearBusy(id: string): void {
    this.busy.update((ids) => new Set([...ids].filter((item) => item !== id)));
  }

  private reload(): void {
    this.page.set(1);
    this.load();
  }

  /** quiet keeps the rows on screen while the page refreshes after an update. */
  /** Called by the page after a manual violation is added. */
  refresh(): void {
    this.load(true);
    this.loadSummary();
  }

  private load(quiet = false): void {
    this.request?.unsubscribe();
    if (!quiet) this.loading.set(true);
    this.request = this.api
      .getFines({
        offset: (this.page() - 1) * PAGE_SIZE,
        limit: PAGE_SIZE,
        search_text: this.search().trim(),
        fine_status: this.status() === 'all' ? '' : this.status(),
      }, { time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          const records = response?.data?.data ?? [];
          const count = response?.data?.count ?? records.length;
          // An update can empty the last page under a status filter: step back instead of showing an empty table.
          if (!records.length && count && this.page() > 1) {
            this.page.set(Math.ceil(count / PAGE_SIZE));
            this.load(quiet);
            return;
          }
          this.records.set(records);
          this.total.set(count);
          this.error.set(null);
          this.loading.set(false);
          this.loaded.set(true);
        },
        error: (error) => {
          this.records.set([]);
          this.total.set(0);
          this.error.set(violationErrorText(error, 'Fines could not be loaded. Please try again.'));
          this.loading.set(false);
        },
      });
  }

  private loadSummary(): void {
    this.summaryRequest?.unsubscribe();
    if (!this.summary()) this.summaryLoading.set(true);
    this.summaryRequest = this.api
      .getFineSummary({ time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (summary) => {
          this.summary.set(summary);
          this.summaryError.set(false);
          this.summaryLoading.set(false);
        },
        error: () => {
          this.summaryError.set(true);
          this.summaryLoading.set(false);
        },
      });
  }

  private titleCase(value: string): string {
    return value.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
  }
}
