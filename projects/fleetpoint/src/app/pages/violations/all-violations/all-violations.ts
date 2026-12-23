import { Component, OnDestroy, OnInit, computed, signal, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { catchError, finalize, Observable, of, Subscription, switchMap, throwError } from 'rxjs';
import {
  DataTable,
  DataTableSkeleton,
  DataTableBottomPanel,
  DataTableCellTemplate,
  DropdownOption,
  FilterBar,
  FilterChangeEvent,
  FilterDropdown,
  Skeleton,
  TableColumn,
  TableRow,
  Toaster,
  apiErrorText,
} from '@iotility/shared-ui';
import {
  ViolationsApiService,
  ViolationDateRange,
  ViolationRecord as ApiViolation,
  ViolationFilters,
  ViolationMapPoint,
  ViolationMedia,
  ViolationScope,
  ViolationType,
  ViolationTypeCatalog,
  ReviewStatus,
  FineStatus,
  violationDateRange,
} from '../../../shared/services/violations-api.service';
import { MaintenanceApiService } from '../../../shared/services/maintenance-api.service';
import { FeedbackDialogBridgeService } from '../../../shared/services/feedback-dialog-bridge.service';
import { formatViolationMoney, violationKey, violationLabel, violationTypeName } from '../violations.data';
import { ViolationMap } from './violation-map';

export const VIOLATION_ICON: Record<string, string> = {
  Speed: '<path d="m13 2-9 12h8l-1 8 9-12h-8l1-8Z"/>',
  HarshBraking: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  HarshAcceleration: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  SharpTurn: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  Idle: '<circle cx="12" cy="12" r="8"/><path d="M12 8v5h4"/>',
  TerritoryViolation: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1Z"/><path d="M4 22v-7"/>',
  Geozone: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1Z"/><path d="M4 22v-7"/>',
  InZone: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1Z"/><path d="M4 22v-7"/>',
  OutOfZone: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1Z"/><path d="M4 22v-7"/>',
  RoadDeparture: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>',
  ForwardCollision: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>',
  Default: '<path d="M12 3 4 6v6c0 4 3 7 8 9 5-2 8-5 8-9V6l-8-3Z"/><path d="M12 8v5m0 3h.01"/>',
};

const SOURCE_ICON: Record<string, string> = {
  Telematics: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/></svg>',
  DashCam: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>',
  Manual: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
};

/** Placeholder for values the violations API doesn't provide (the app-wide convention). */
export const NOT_AVAILABLE = '—';

export interface ViolationDisplay {
  id: string;
  type: string;
  /** Alert title from the API, e.g. "Speed Violation Alert". */
  title: string;
  /** Title Case category, severity and source from the row. */
  category: string;
  severity: string;
  source: string;
  driver: string;
  vehicle: string;
  device: string;
  fleet: string;
  route: string;
  location: string;
  geozone: string;
  timestamp: string;
  /** 0 when the API sent no speed. */
  speedKph: number;
  /** Speed limit; only set for Speed violations (the API repeats it on every type). */
  thresholdKph: number;
  speedDisplay: string;
  /** API value (pending | acknowledged | confirmed | false_positive), '' when the row has none. */
  reviewStatus: string;
  /** Title Case review status, '—' when the row has none. */
  review: string;
  /** null renders as '—'. */
  fine: number | null;
  fineDisplay: string;
  /** Title Case fine status, '—' when none. */
  fineStatus: string;
  /** API fine status (pending | paid | disputed | waived), '' when there is no fine. */
  fineStatusKey: string;
  scoreImpact: string;
  playbackUrl: string | null;
  media: ViolationMedia[];
  description: string;
  latitude: number;
  longitude: number;
  /** A map point (id, position, severity, category only): the rest loads on click. */
  partial?: boolean;
}

type FilterControl = 'category' | 'severity' | 'source' | 'review';

function filterOptions(allLabel: string, values: string[]): DropdownOption[] {
  const ids = [...new Set(values.map(violationKey).filter(Boolean))];
  return [{ id: 'all', label: allLabel }, ...ids.map((id) => ({ id, label: violationLabel(id) }))];
}

/** One page of the list per request. */
const PAGE_SIZE = 25;
/** Recently visited pages are kept briefly so paging back is instant, without keeping stale data around. */
const PAGE_CACHE_SIZE = 8;
const PAGE_CACHE_TTL_MS = 60_000;
interface CachedPage {
  count: number;
  rows: ViolationDisplay[];
  at: number;
}

/** Toast title once a review or fine action is saved. */
const ACTION_DONE: Partial<Record<ReviewStatus | FineStatus, string>> = {
  acknowledged: 'Marked as reviewed',
  confirmed: 'Fine raised',
  false_positive: 'Marked as false positive',
  paid: 'Fine marked as paid',
  disputed: 'Fine disputed',
  waived: 'Fine waived',
};
const DETAIL_FAILED = "This violation's details could not be loaded.";

@Component({
  selector: 'app-all-violations',
  imports: [DataTable, DataTableBottomPanel, DataTableCellTemplate, DataTableSkeleton, FilterBar, Skeleton, ViolationMap],
  templateUrl: './all-violations.html',
  styleUrl: './all-violations.css',
})
export class AllViolations implements OnInit, OnDestroy {
  protected readonly violations = signal<ViolationDisplay[]>([]);
  protected readonly totalCount = signal(0);
  protected readonly loading = signal(true);
  protected readonly page = signal(1);
  protected readonly pageSize = PAGE_SIZE;
  protected readonly selected = signal<ViolationDisplay | null>(null);
  protected readonly search = signal('');
  protected readonly dateRange = signal<ViolationDateRange>('today');
  /** Filter selections: option ids are the API's lowercase values ('all' = no filter). */
  protected readonly category = signal('all');
  protected readonly severity = signal('all');
  protected readonly source = signal('all');
  protected readonly review = signal('all');
  /** Option lists from GET /violation/types. */
  protected readonly categoryOptions = signal(filterOptions('All Categories', []));
  protected readonly severityOptions = signal(filterOptions('All Severity', []));
  protected readonly sourceOptions = signal(filterOptions('All Sources', []));
  protected readonly reviewOptions = signal(filterOptions('All Statuses', []));
  protected readonly filterDropdowns = computed<FilterDropdown[]>(() => [
    { id: 'category', ariaLabel: 'Filter by category', options: this.categoryOptions(), selected: this.category(), placeholder: 'All Categories' },
    { id: 'severity', ariaLabel: 'Filter by severity', options: this.severityOptions(), selected: this.severity(), placeholder: 'All Severity' },
    { id: 'source', ariaLabel: 'Filter by source', options: this.sourceOptions(), selected: this.source(), placeholder: 'All Sources' },
    { id: 'review', ariaLabel: 'Filter by review status', options: this.reviewOptions(), selected: this.review(), placeholder: 'All Statuses' },
  ]);
  protected readonly columns: TableColumn[] = [
    { key: 'type', label: 'Violation' },
    { key: 'driver', label: 'Driver' },
    { key: 'source', label: 'Source' },
    { key: 'severity', label: 'Severity' },
    { key: 'speedDisplay', label: 'Speed' },
    { key: 'timestamp', label: 'Time' },
    { key: 'fineDisplay', label: 'Fine' },
    { key: 'review', label: 'Status' },
  ];
  /** The table skeleton's headings, so loading keeps the real column titles. */
  protected readonly columnLabels = this.columns.map((column) => column.label);
  /** Every matching point from GET /violation/map (independent of the list page). */
  private readonly mapPoints = signal<ViolationDisplay[]>([]);
  protected readonly mapLoading = signal(false);
  /** Total matching when the server capped the map points, else null. */
  protected readonly mapCappedTotal = signal<number | null>(null);
  /** Loading state of the details of a map point picked outside the loaded page. */
  protected readonly detailState = signal<'idle' | 'loading' | 'error'>('idle');
  protected readonly detailError = signal('');
  /** Which camera of the selected violation's footage is shown. */
  protected readonly mediaIndex = signal(0);
  /** Map set + the current list page, so a selected row is always on the map. */
  protected readonly mapViolations = computed(() => {
    const points = this.mapPoints();
    const ids = new Set(points.map((point) => point.id));
    const extra = this.violations().filter((row) => !ids.has(row.id));
    return extra.length ? [...points, ...extra] : points;
  });
  protected readonly notAvailable = NOT_AVAILABLE;
  protected readonly paginationConfig = computed(() => ({
    totalItems: this.totalCount(),
    pageSize: PAGE_SIZE,
    page: this.page(),
    loading: this.loading(),
  }));
  // Same objects as violations(): no per-update copies, so the table keeps unchanged rows in place.
  protected readonly rows = computed(() => this.violations() as unknown as TableRow[]);

  private readonly filters: ViolationFilters = {
    offset: 0,
    limit: PAGE_SIZE,
    order_by: '',
    order: '',
    search_text: '',
    violation_type: '',
    driver_id: '',
    start_datetime: '',
    end_datetime: '',
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    group: '0',
  };
  /** Trusted icon markup, built once per key: a fresh SafeHtml each check made Angular rewrite every row's innerHTML. */
  private readonly iconCache = new Map<string, SafeHtml>();
  private searchTimer?: ReturnType<typeof setTimeout>;
  private requestSequence = 0;
  private requestSubscription?: Subscription;
  private readonly pageCache = new Map<string, CachedPage>();
  private mapSubscription?: Subscription;
  private mapSequence = 0;
  private typesSubscription?: Subscription;
  private detailSubscription?: Subscription;
  /** Full records fetched for map points, so re-selecting one is instant (cleared on reload). */
  private readonly detailCache = new Map<string, ViolationDisplay>();
  /** Type catalogue, for type names (rows may send the type's key). */
  private types: ViolationType[] = [];

  /** The account's currency, for fines the server sends without one. */
  private readonly accountCurrency = inject(MaintenanceApiService).currency;
  private readonly feedback = inject(FeedbackDialogBridgeService);
  private readonly toast = inject(Toaster);
  /** The details panel's review or fine action that is saving, so its buttons wait. */
  protected readonly acting = signal<string | null>(null);
  private actionSubscription?: Subscription;

  constructor(
    private readonly api: ViolationsApiService,
    private readonly sanitizer: DomSanitizer,
    private readonly route: ActivatedRoute,
    private readonly router: Router,
  ) {}

  ngOnInit(): void {
    // Page and filters live in the URL, so refresh, back/forward and shared links land on the same view.
    const params = this.route.snapshot.queryParamMap;
    const requested = params.get('range');
    const range: ViolationDateRange =
      requested === 'week' || requested === 'month' ? requested : 'today';
    // Vehicle deep link (e.g. "View all alerts" from live tracking) is applied as the API search term.
    const search = (params.get('q') ?? params.get('vehicle') ?? '').trim();
    if (search) {
      this.search.set(search);
      this.filters.search_text = search;
    }
    const page = Math.max(1, Number(params.get('page')) || 1);
    // The option lists come from the type catalogue (cached for the session), so the first load waits
    // for it; if it fails the list still loads, with no filter options.
    this.loading.set(true);
    this.typesSubscription = this.api.getTypes().pipe(catchError(() => of(null))).subscribe((catalog) => {
      this.applyCatalog(catalog);
      // Old links carry Title Case values ("DashCam"); the option ids are the API's lowercase ones.
      const restore = (control: FilterControl, value: string | null) => {
        const id = violationKey(value);
        if (id && this.optionsFor(control)().some((option) => option.id === id)) this.signalFor(control).set(id);
      };
      restore('category', params.get('category'));
      restore('severity', params.get('severity'));
      restore('source', params.get('source'));
      restore('review', params.get('review'));
      this.applyFilterParams();
      this.selectDateRange(range, page);
    });
  }

  ngOnDestroy(): void {
    this.actionSubscription?.unsubscribe();
    clearTimeout(this.searchTimer);
    this.typesSubscription?.unsubscribe();
    this.detailSubscription?.unsubscribe();
    this.requestSequence++;
    this.requestSubscription?.unsubscribe();
    this.mapSequence++;
    this.mapSubscription?.unsubscribe();
    this.api.exportFilters.set(null);
  }

  /** Reloads the list and map with fresh data (e.g. after a manual violation was saved). */
  refresh(): void {
    this.pageCache.clear();
    // Re-resolve the range so "now" moves forward and a just-created violation is inside it.
    this.selectDateRange(this.dateRange(), this.page());
  }

  protected selectFilter(event: FilterChangeEvent): void {
    const control = event.id as FilterControl;
    this.signalFor(control).set(event.option.id);
    this.applyFilterParams();
    this.reloadViolations();
  }

  protected changePage(page: number): void {
    if (page === this.page()) return;
    this.page.set(page);
    this.select(null);
    this.loadViolations();
  }

  /** From the map: a point outside the loaded page only has id/position/severity/category, so fetch it. */
  protected selectViolation(item: ViolationDisplay): void {
    if (!item.partial) {
      this.select(item);
      return;
    }
    const known = this.violations().find((row) => row.id === item.id) ?? this.detailCache.get(item.id);
    if (known) {
      this.select(known);
      return;
    }
    this.select(item);
    this.detailState.set('loading');
    this.detailSubscription = this.api.getViolation(item.id, this.filters.time_zone).subscribe({
      next: (record) => {
        if (this.selected()?.id !== item.id) return;
        if (!record) {
          this.detailError.set(DETAIL_FAILED);
          this.detailState.set('error');
          return;
        }
        const full = this.mapRecord(record);
        // Keep the point's id and position so the map selection and popup stay on the same dot.
        full.id = item.id;
        if (!Number.isFinite(full.latitude) || !Number.isFinite(full.longitude)) {
          full.latitude = item.latitude;
          full.longitude = item.longitude;
        }
        this.detailCache.set(item.id, full);
        this.selected.set(full);
        this.detailState.set('idle');
      },
      error: (error: unknown) => {
        if (this.selected()?.id !== item.id) return;
        this.detailError.set(apiErrorText(error, DETAIL_FAILED));
        this.detailState.set('error');
      },
    });
  }

  /* ── Review and fine actions (details panel) ──
     Mark Reviewed acknowledges the violation; Raise Fine confirms it, and confirming makes the
     server assess the fine set for its type in Configuration; False Positive dismisses it. Once a
     fine exists, it can be marked paid, disputed or waived here as on the Fines tab. */
  protected canReview(item: ViolationDisplay): boolean {
    return !item.partial && (item.reviewStatus === '' || item.reviewStatus === 'pending' || item.reviewStatus === 'acknowledged');
  }

  protected async reviewViolation(item: ViolationDisplay, status: ReviewStatus): Promise<void> {
    if (this.acting()) return;
    if (status === 'confirmed' || status === 'false_positive') {
      const fine = status === 'confirmed';
      const ok = await this.feedback.open({
        type: 'question',
        title: fine ? 'Raise a fine?' : 'Mark as false positive?',
        message: fine
          ? `${item.type} (${item.driver}, ${item.vehicle}) will be confirmed and fined the amount set for ${item.type} in Configuration.`
          : `${item.type} (${item.driver}, ${item.vehicle}) will be dismissed as a false positive.`,
        confirmText: fine ? 'Raise Fine' : 'False Positive',
        cancelText: 'Cancel',
        showCancel: true,
      });
      if (!ok) return;
    }
    this.runAction(item, status, this.api.review([item.id], status), 'Unable to update review');
  }

  protected async setFineStatus(item: ViolationDisplay, status: FineStatus): Promise<void> {
    if (this.acting()) return;
    if (status !== 'paid') {
      const ok = await this.feedback.open({
        type: 'question',
        title: status === 'disputed' ? 'Dispute this fine?' : 'Waive this fine?',
        message: `${item.fineDisplay} for ${item.type} (${item.driver}, ${item.vehicle}) will be ${status === 'disputed' ? 'disputed' : 'waived'}.`,
        confirmText: status === 'disputed' ? 'Dispute' : 'Waive',
        cancelText: 'Cancel',
        showCancel: true,
      });
      if (!ok) return;
    }
    this.runAction(item, status, this.api.updateFine([item.id], status), 'Unable to update fine');
  }

  private runAction(item: ViolationDisplay, action: ReviewStatus | FineStatus, request: Observable<{ status?: number | string } | null>, errorTitle: string): void {
    this.acting.set(action);
    this.actionSubscription?.unsubscribe();
    this.actionSubscription = request
      .pipe(
        switchMap((response) => {
          const code = Number(response?.status);
          if (code === 1001 || code === 1002) return throwError(() => response);
          // Re-read the row so review status, fine and score impact come from the server.
          return this.api.getViolation(item.id, this.filters.time_zone).pipe(catchError(() => of(null)));
        }),
      )
      .subscribe({
        next: (record) => {
          this.acting.set(null);
          const updated = record ? { ...this.mapRecord(record), id: item.id, latitude: item.latitude, longitude: item.longitude } : item;
          this.replaceViolation(updated);
          this.api.summaryChanged.update((tick) => tick + 1);
          if (action === 'confirmed' && record && updated.fine == null) {
            this.toast.warning('Confirmed without a fine', `No fine amount is set for ${item.type} in Configuration, so no fine was raised.`);
          } else {
            // Without the re-read row there is no telling whether a fine was raised.
            const done = action === 'confirmed' && !record ? 'Violation confirmed' : (ACTION_DONE[action] ?? 'Violation updated');
            this.toast.success(done, `${item.type} · ${item.driver}, ${item.vehicle}`);
          }
        },
        error: (error) => {
          this.acting.set(null);
          this.toast.danger(errorTitle, apiErrorText(error, 'The change could not be saved. Please try again.'));
        },
      });
  }

  /** Puts a re-read violation back in the table, the details cache and the selection. */
  private replaceViolation(updated: ViolationDisplay): void {
    this.violations.update((rows) => rows.map((row) => (row.id === updated.id ? { ...updated } : row)));
    if (this.detailCache.has(updated.id)) this.detailCache.set(updated.id, updated);
    if (this.selected()?.id === updated.id) this.selected.set(updated);
  }

  protected toggleSelection(item: ViolationDisplay): void {
    this.select(this.selected()?.id === item.id ? null : item);
  }

  protected selectRow(row: TableRow): void {
    const item = this.violations().find((violation) => violation.id === String(row['id']));
    if (item) this.toggleSelection(item);
  }

  /** Sets the selection and drops any details still loading for the previous one. */
  protected select(item: ViolationDisplay | null): void {
    this.detailSubscription?.unsubscribe();
    this.detailState.set('idle');
    if (item?.id !== this.selected()?.id) this.mediaIndex.set(0);
    this.selected.set(item);
  }

  /** The camera picked for the selected violation's footage (first one if the index is out of range). */
  protected mediaClip(item: ViolationDisplay): ViolationMedia {
    return item.media[this.mediaIndex()] ?? item.media[0];
  }

  protected isImage(url: string): boolean {
    return /\.(jpe?g|png|webp|gif)(\?|#|$)/i.test(url);
  }

  protected updateSearch(value: string): void {
    this.search.set(value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.filters.search_text = value.trim();
      this.reloadViolations();
    }, 350);
  }

  protected selectDateRange(range: ViolationDateRange, page = 1): void {
    this.dateRange.set(range);
    const { start_datetime, end_datetime } = violationDateRange(range);
    this.filters.start_datetime = start_datetime;
    this.filters.end_datetime = end_datetime;
    this.reloadViolations(page);
  }

  protected clearFilters(): void {
    this.category.set('all');
    this.severity.set('all');
    this.source.set('all');
    this.review.set('all');
    this.search.set('');
    this.filters.search_text = '';
    this.applyFilterParams();
    this.reloadViolations();
  }

  protected initials(name: string): string {
    return name.split(/\s+/).filter(Boolean).map((part) => part[0]).join('').slice(0, 2).toUpperCase() || '–';
  }

  protected firstName(name: string): string {
    return name.trim().split(/\s+/)[0] || 'Unassigned';
  }

  protected timeOnly(value: string): string {
    const match = value.match(/(\d{2}:\d{2})$/);
    return match?.[1] ?? value;
  }

  protected violationIcon(type: string): SafeHtml {
    const key = `type:${this.typeKey(type)}`;
    let icon = this.iconCache.get(key);
    if (!icon) {
      icon = this.sanitizer.bypassSecurityTrustHtml(
        `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${VIOLATION_ICON[this.typeKey(type)] ?? VIOLATION_ICON['Default']}</svg>`,
      );
      this.iconCache.set(key, icon);
    }
    return icon;
  }

  protected categoryIconColor(category: string): string {
    const colors: Record<string, string> = {
      Speeding: '#dc2626',
      Behaviour: '#e87500',
      Safety: '#ea580c',
      Compliance: '#7c3aed',
      Geozone: '#2563eb',
    };
    return colors[category] ?? '#64748b';
  }

  protected sourceIcon(source: string): SafeHtml {
    const key = `source:${source}`;
    let icon = this.iconCache.get(key);
    if (!icon) {
      icon = this.sanitizer.bypassSecurityTrustHtml(SOURCE_ICON[source] ?? '');
      this.iconCache.set(key, icon);
    }
    return icon;
  }

  protected sourceIconColor(source: string): string {
    const colors: Record<string, string> = {
      Telematics: '#8b5cf6',
      DashCam: '#2563eb',
      Manual: '#6b7280',
    };
    return colors[source] ?? '#6b7280';
  }

  protected violationIconBackground(type: string): string {
    const key = this.typeKey(type);
    if (key === 'Speed' || key === 'ForwardCollision') return '#fff1f2';
    if (key === 'TerritoryViolation' || key === 'Geozone' || key === 'InZone' || key === 'OutOfZone') return '#eff6ff';
    return '#fff8e8';
  }

  protected violationIconColor(type: string): string {
    const key = this.typeKey(type);
    if (key === 'Speed' || key === 'ForwardCollision') return '#f43f5e';
    if (key === 'TerritoryViolation' || key === 'Geozone' || key === 'InZone' || key === 'OutOfZone') return '#3b82f6';
    return '#ea6f00';
  }

  /** Loads the current page (served from the short-lived page cache when it was just visited). */
  private loadViolations(): void {
    const requestSequence = ++this.requestSequence;
    this.requestSubscription?.unsubscribe();
    this.syncUrl();
    const filters: ViolationFilters = { ...this.filters, offset: (this.page() - 1) * PAGE_SIZE, limit: PAGE_SIZE };
    this.api.exportFilters.set(filters);
    const key = JSON.stringify(filters);
    const cached = this.pageCache.get(key);
    if (cached && Date.now() - cached.at < PAGE_CACHE_TTL_MS) {
      this.applyPage(cached.count, cached.rows);
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    this.requestSubscription = this.api.getViolations(filters).pipe(
      finalize(() => {
        if (requestSequence === this.requestSequence) this.loading.set(false);
      }),
    ).subscribe({
      next: (response: { data?: { count: number; data: ApiViolation[] } }) => {
        if (requestSequence !== this.requestSequence) return;
        const data = response.data?.data ?? [];
        const count = response.data?.count ?? data.length;
        const rows = data.map((record: ApiViolation) => this.mapRecord(record));
        this.pageCache.delete(key);
        this.pageCache.set(key, { count, rows, at: Date.now() });
        if (this.pageCache.size > PAGE_CACHE_SIZE) this.pageCache.delete(this.pageCache.keys().next().value!);
        this.applyPage(count, rows);
      },
      error: () => undefined,
    });
  }

  private applyPage(count: number, rows: ViolationDisplay[]): void {
    this.totalCount.set(count);
    this.violations.set(rows);
    // A page beyond the end (stale link, shrunken result set) falls back to the last real page.
    const lastPage = Math.max(1, Math.ceil(count / PAGE_SIZE));
    if (this.page() > lastPage) {
      this.page.set(lastPage);
      this.loadViolations();
    }
  }

  private reloadViolations(page = 1): void {
    this.select(null);
    this.detailCache.clear();
    this.page.set(page);
    this.loadViolations();
    this.loadMapPoints();
  }

  /** Every matching point in one call (GET /violation/map, same scope as the list). */
  private loadMapPoints(): void {
    const sequence = ++this.mapSequence;
    this.mapSubscription?.unsubscribe();
    this.mapPoints.set([]);
    this.mapCappedTotal.set(null);
    this.mapLoading.set(true);
    this.mapSubscription = this.api.getMapPoints(this.scope()).subscribe({
      next: ({ count, truncated, points }) => {
        if (sequence !== this.mapSequence) return;
        this.mapPoints.set(points.map((point) => this.pointRecord(point)));
        this.mapCappedTotal.set(truncated ? count : null);
        this.mapLoading.set(false);
      },
      error: () => {
        if (sequence === this.mapSequence) this.mapLoading.set(false);
      },
    });
  }

  /** Mirrors page + filters into the URL (replaceUrl: no history entry per change). */
  private syncUrl(): void {
    const value = (current: string, fallback: string) => (current === fallback ? null : current);
    void this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParams: {
        range: value(this.dateRange(), 'today'),
        q: this.filters.search_text || null,
        vehicle: null,
        category: value(this.category(), 'all'),
        severity: value(this.severity(), 'all'),
        source: value(this.source(), 'all'),
        review: value(this.review(), 'all'),
        page: this.page() > 1 ? this.page() : null,
      },
    });
  }

  /** The list's filters without paging: what the map (and the page's summary cards) use. */
  private scope(): ViolationScope {
    const { offset, limit, order_by, order, ...scope } = this.filters;
    return scope;
  }

  /** Option lists from the type catalogue (null when it failed to load: no options). */
  private applyCatalog(catalog: ViolationTypeCatalog | null): void {
    if (!catalog) return;
    this.types = catalog.types;
    this.categoryOptions.set(filterOptions('All Categories', catalog.categories));
    this.severityOptions.set(filterOptions('All Severity', catalog.severities));
    this.sourceOptions.set(filterOptions('All Sources', catalog.sources));
    this.reviewOptions.set(filterOptions('All Statuses', catalog.reviewStatuses));
  }

  /** Writes the dropdown selections into the request filters. */
  private applyFilterParams(): void {
    const param = (value: string) => (value === 'all' ? '' : value);
    this.filters.category = param(this.category());
    this.filters.severity = param(this.severity());
    this.filters.source = param(this.source());
    this.filters.review_status = param(this.review());
  }

  private signalFor(control: FilterControl) {
    return { category: this.category, severity: this.severity, source: this.source, review: this.review }[control];
  }

  private optionsFor(control: FilterControl) {
    return {
      category: this.categoryOptions,
      severity: this.severityOptions,
      source: this.sourceOptions,
      review: this.reviewOptions,
    }[control];
  }

  /** A map point before its details are loaded. */
  private pointRecord(point: ViolationMapPoint): ViolationDisplay {
    const category = point.category ? violationLabel(point.category) : NOT_AVAILABLE;
    return {
      id: String(point.id),
      type: point.category ? `${category} Violation` : 'Violation',
      title: point.category ? `${category} Violation` : 'Violation',
      category,
      severity: point.severity ? violationLabel(point.severity) : NOT_AVAILABLE,
      source: NOT_AVAILABLE,
      driver: NOT_AVAILABLE,
      vehicle: NOT_AVAILABLE,
      device: NOT_AVAILABLE,
      fleet: NOT_AVAILABLE,
      route: NOT_AVAILABLE,
      location: NOT_AVAILABLE,
      geozone: NOT_AVAILABLE,
      timestamp: NOT_AVAILABLE,
      speedKph: 0,
      thresholdKph: 0,
      speedDisplay: NOT_AVAILABLE,
      reviewStatus: '',
      review: NOT_AVAILABLE,
      fine: null,
      fineDisplay: NOT_AVAILABLE,
      fineStatus: NOT_AVAILABLE,
      fineStatusKey: '',
      scoreImpact: NOT_AVAILABLE,
      playbackUrl: null,
      media: [],
      description: '',
      latitude: point.latitude,
      longitude: point.longitude,
      partial: true,
    };
  }

  private mapRecord(record: ApiViolation): ViolationDisplay {
    const type = violationTypeName(record.violation_name, this.types) || this.displayType(record.violation_type);
    const speedKph = Number(record.speed) || 0;
    // The API sends threshold on every type, but it is a speed limit: only meaningful for Speed.
    const thresholdKph = this.typeKey(record.violation_type) === 'Speed' ? Number(record.threshold) || 0 : 0;
    const media = (record.media ?? []).filter((item) => !!item?.url);
    const reviewStatus = record.review_status ? violationKey(record.review_status) : '';
    const fine = this.amount(record.fine_amount);
    const hasFine = fine != null && fine > 0;
    const fineStatus = record.fine_status && record.fine_status !== 'none' ? record.fine_status : '';
    const scoreImpact = this.amount(record.score_impact);
    const isExceeded = thresholdKph > 0 && speedKph > thresholdKph;
    const speedDisplay = !speedKph
      ? NOT_AVAILABLE
      : isExceeded
        ? `${speedKph} km/h ⚠`
        : thresholdKph
          ? `${speedKph} / ${thresholdKph} km/h`
          : `${speedKph} km/h`;
    return {
      id: String(record.id),
      type,
      title: record.title?.trim() || `${type} Alert`,
      category: record.category ? violationLabel(record.category) : NOT_AVAILABLE,
      severity: record.severity ? violationLabel(record.severity) : NOT_AVAILABLE,
      source: record.source ? violationLabel(record.source) : NOT_AVAILABLE,
      driver: record.driver_name || 'Unassigned',
      vehicle: record.vehicle_name || NOT_AVAILABLE,
      device: record.device_name || record.device_id || NOT_AVAILABLE,
      fleet: record.fleet_name || NOT_AVAILABLE,
      route: record.route_name || NOT_AVAILABLE,
      location: record.location || NOT_AVAILABLE,
      geozone: record.geozone_name || NOT_AVAILABLE,
      timestamp: record.event_generation_time ? this.formatDate(record.event_generation_time) : NOT_AVAILABLE,
      speedKph,
      thresholdKph,
      speedDisplay,
      reviewStatus,
      review: reviewStatus ? violationLabel(reviewStatus) : NOT_AVAILABLE,
      fine,
      fineDisplay: hasFine ? formatViolationMoney(fine, record.currency || this.accountCurrency()) : NOT_AVAILABLE,
      fineStatus: fineStatus ? violationLabel(fineStatus) : NOT_AVAILABLE,
      fineStatusKey: hasFine && fineStatus ? violationKey(fineStatus) : '',
      scoreImpact: scoreImpact == null ? NOT_AVAILABLE : String(scoreImpact),
      playbackUrl: record.playback_url || null,
      media,
      description: record.description || '',
      latitude: this.coordinate(record.latitude),
      longitude: this.coordinate(record.longitude),
    };
  }

  private typeKey(value: string): string {
    const compact = String(value ?? '').replace(/[\s_-]+/g, '').toLowerCase();
    const aliases: Record<string, string> = {
      speed: 'Speed', speeding: 'Speed', overspeed: 'Speed',
      harshbraking: 'HarshBraking', harshacceleration: 'HarshAcceleration',
      sharpturn: 'SharpTurn', sharpturning: 'SharpTurn',
      idle: 'Idle', idling: 'Idle', territoryviolation: 'TerritoryViolation',
      geozone: 'Geozone', geozoneviolation: 'Geozone', inzone: 'InZone', outofzone: 'OutOfZone',
      roaddeparture: 'RoadDeparture', roaddeparturewarning: 'RoadDeparture',
      forwardcollision: 'ForwardCollision', forwardcollisionwarning: 'ForwardCollision',
    };
    return aliases[compact] ?? String(value ?? '');
  }

  private displayType(value: string): string {
    return String(value || 'Violation')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replaceAll('_', ' ')
      .trim();
  }

  private amount(value: number | string | null | undefined): number | null {
    if (value === null || value === undefined || value === '') return null;
    const parsed = typeof value === 'number' ? value : Number(String(value).replace(/[^0-9.-]/g, ''));
    return Number.isFinite(parsed) ? parsed : null;
  }

  private coordinate(value: number | string | null | undefined): number {
    if (typeof value === 'string') value = value.trim();
    return value === '' || value == null ? Number.NaN : Number(value);
  }

  private formatDate(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    const day = date.getDate();
    const month = date.toLocaleString('en', { month: 'short' });
    const year = date.getFullYear();
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${day} ${month} ${year} · ${hours}:${minutes}`;
  }
}
