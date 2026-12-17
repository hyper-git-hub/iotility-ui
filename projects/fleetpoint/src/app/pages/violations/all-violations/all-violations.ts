import { Component, OnDestroy, OnInit, computed, effect, signal, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { catchError, finalize, Observable, of, Subscription, switchMap, throwError, timeout } from 'rxjs';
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
  Tooltip,
  TableColumn,
  TableRow,
} from '@iotility/shared-ui';
import {
  ViolationsApiService,
  ViolationDateRange,
  ViolationRecord as ApiViolation,
  ViolationFilters,
  ViolationMapPoint,
  ViolationMedia,
  ViolationScope,
  ViolationTypeCatalog,
  ReviewStatus,
  FineStatus,
  violationDateRange,
  violationErrorText,
} from '../../../shared/services/violations-api.service';
import { MaintenanceApiService } from '../../../shared/services/maintenance-api.service';
import { FeedbackDialogBridgeService } from '../../../shared/services/feedback-dialog-bridge.service';
import { formatViolationMoney, violationKey, violationLabel } from '../violations.data';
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
  /** Title Case; the row's `category`, else derived from the type (VIOLATION_TYPE_MAP). */
  category: string;
  /** Title Case; the row's `severity`, else derived from type and speed. */
  severity: string;
  /** Title Case; the row's `source`, else DashCam when the event carries footage, otherwise Telematics. */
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

const VIOLATION_TYPE_MAP: Record<string, { label: string; category: string; severity: string }> = {
  Speed: { label: 'Speed', category: 'Speeding', severity: 'Critical' },
  HarshBraking: { label: 'Harsh Braking', category: 'Behaviour', severity: 'Medium' },
  HarshAcceleration: { label: 'Harsh Acceleration', category: 'Behaviour', severity: 'Medium' },
  SharpTurn: { label: 'Sharp Turning', category: 'Behaviour', severity: 'Medium' },
  Idle: { label: 'Idle', category: 'Behaviour', severity: 'Low' },
  TerritoryViolation: { label: 'Territory Violation', category: 'Geozone', severity: 'High' },
  RoadDeparture: { label: 'Road Departure', category: 'Safety', severity: 'High' },
  ForwardCollision: { label: 'Forward Collision', category: 'Safety', severity: 'Critical' },
  Geozone: { label: 'Geozone', category: 'Geozone', severity: 'High' },
  InZone: { label: 'In Zone', category: 'Geozone', severity: 'High' },
  OutOfZone: { label: 'Out of Zone', category: 'Geozone', severity: 'High' },
};

/** Filter values used when GET /violation/types fails (option ids are the API's lowercase values). */
const STATIC_CATEGORIES = ['speeding', 'behaviour', 'safety', 'compliance', 'geozone'];
const STATIC_SEVERITIES = ['critical', 'high', 'medium', 'low'];
const STATIC_SOURCES = ['telematics', 'dashcam', 'manual'];
const STATIC_REVIEW_STATUSES = ['pending', 'acknowledged', 'confirmed', 'false_positive'];
/** How long the first list load waits for the type catalogue before using the static options. */
const TYPES_WAIT_MS = 5000;
type FilterControl = 'category' | 'severity' | 'source' | 'review';

function filterOptions(allLabel: string, values: string[]): DropdownOption[] {
  const ids = [...new Set(values.map(violationKey).filter(Boolean))];
  return [{ id: 'all', label: allLabel }, ...ids.map((id) => ({ id, label: violationLabel(id) }))];
}

/** One page of the list per request. */
const PAGE_SIZE = 25;
/** The map loads its own, larger set in the background: batches of 250, one request at a time. */
const MAP_BATCH_SIZE = 250;
/** The user picks how many the map holds (remembered per browser); more fills slower, never laggier. */
const MAP_LIMIT_OPTIONS = [2000, 5000];
const MAP_LIMIT_STORAGE_KEY = 'fleetpoint:violation-map-limit';
function storedMapLimit(): number {
  try {
    const stored = Number(localStorage.getItem(MAP_LIMIT_STORAGE_KEY));
    return MAP_LIMIT_OPTIONS.includes(stored) ? stored : MAP_LIMIT_OPTIONS[0];
  } catch {
    return MAP_LIMIT_OPTIONS[0];
  }
}
/** Recently visited pages are kept briefly so paging back is instant, without keeping stale data around. */
const PAGE_CACHE_SIZE = 8;
const PAGE_CACHE_TTL_MS = 60_000;
interface CachedPage {
  count: number;
  rows: ViolationDisplay[];
  at: number;
}

@Component({
  selector: 'app-all-violations',
  imports: [DataTable, DataTableBottomPanel, DataTableCellTemplate, DataTableSkeleton, FilterBar, Skeleton, Tooltip, ViolationMap],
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
  protected readonly categoryOptions = signal(filterOptions('All Categories', STATIC_CATEGORIES));
  protected readonly severityOptions = signal(filterOptions('All Severity', STATIC_SEVERITIES));
  protected readonly sourceOptions = signal(filterOptions('All Sources', STATIC_SOURCES));
  protected readonly reviewOptions = signal(filterOptions('All Statuses', STATIC_REVIEW_STATUSES));
  /**
   * True once GET /violation/types answered, i.e. the backend has the violations push: category,
   * severity, source and review status are then sent as list/map/summary filters. Otherwise category
   * maps to violation_type ids and severity/source narrow the loaded page (the pre-push behaviour).
   */
  protected readonly serverFilters = signal(false);
  protected readonly filterDropdowns = computed<FilterDropdown[]>(() => [
    { id: 'category', ariaLabel: 'Filter by category', options: this.categoryOptions(), selected: this.category(), placeholder: 'All Categories' },
    { id: 'severity', ariaLabel: 'Filter by severity', options: this.severityOptions(), selected: this.severity(), placeholder: 'All Severity' },
    { id: 'source', ariaLabel: 'Filter by source', options: this.sourceOptions(), selected: this.source(), placeholder: 'All Sources' },
    // Review status only exists on rows from the new backend, so it is offered only then.
    ...(this.serverFilters()
      ? [{ id: 'review', ariaLabel: 'Filter by review status', options: this.reviewOptions(), selected: this.review(), placeholder: 'All Statuses' }]
      : []),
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
  /**
   * Fallback only (no server filters): the same narrowing for the list page and the map set. With
   * server filters every row and point already matches, and map points have no text to search.
   */
  private readonly matchesFilters = computed(() => {
    if (this.serverFilters()) return () => true;
    const query = this.search().toLowerCase();
    const category = this.category();
    const severity = this.severity();
    const source = this.source();
    return (item: ViolationDisplay) =>
      (category === 'all' || violationKey(item.category) === category) &&
      (severity === 'all' || violationKey(item.severity) === severity) &&
      (source === 'all' || violationKey(item.source) === source) &&
      (!query || `${item.type} ${item.driver} ${item.vehicle} ${item.location}`.toLowerCase().includes(query));
  });
  protected readonly filtered = computed(() => this.violations().filter(this.matchesFilters()));
  /** Background-loaded violations for the map (independent of the list page). */
  private readonly mapPoints = signal<ViolationDisplay[]>([]);
  protected readonly mapLoading = signal(false);
  /** True when the map holds every matching point from GET /violation/map (no limit control). */
  protected readonly mapFromServer = signal(false);
  protected readonly mapLimitOptions = MAP_LIMIT_OPTIONS;
  protected readonly mapLimit = signal(storedMapLimit());
  /** How many the map aims to show: everything matching, up to the chosen limit (paged fallback). */
  protected readonly mapTarget = computed(() => Math.min(this.totalCount(), this.mapLimit()));
  /** Loading state of the details of a map point picked outside the loaded page. */
  protected readonly detailState = signal<'idle' | 'loading' | 'error'>('idle');
  /** Which camera of the selected violation's footage is shown. */
  protected readonly mediaIndex = signal(0);
  /** Map set + the current list page, so a selected row is always on the map. */
  protected readonly mapViolations = computed(() => {
    const matches = this.matchesFilters();
    const points = this.mapPoints();
    const ids = new Set(points.map((point) => point.id));
    const extra = this.violations().filter((row) => !ids.has(row.id));
    return (extra.length ? [...points, ...extra] : points).filter(matches);
  });
  protected readonly notAvailable = NOT_AVAILABLE;
  protected readonly paginationConfig = computed(() => ({
    totalItems: this.totalCount(),
    pageSize: PAGE_SIZE,
    page: this.page(),
    loading: this.loading(),
  }));
  // Same objects as filtered(): no per-update copies, so the table keeps unchanged rows in place.
  protected readonly rows = computed(() => this.filtered() as unknown as TableRow[]);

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
  /** GET /violation/map failed on this visit: keep using the paged map instead of retrying it. */
  private mapRouteFailed = false;
  private typesSubscription?: Subscription;
  private detailSubscription?: Subscription;
  /** Full records fetched for map points, so re-selecting one is instant (cleared on reload). */
  private readonly detailCache = new Map<string, ViolationDisplay>();

  /** The account's currency, for fines the server sends without one. */
  private readonly accountCurrency = inject(MaintenanceApiService).currency;
  private readonly feedback = inject(FeedbackDialogBridgeService);
  /** The details panel's review or fine action that is saving, so its buttons wait. */
  protected readonly acting = signal<string | null>(null);
  private actionSubscription?: Subscription;

  constructor(
    private readonly api: ViolationsApiService,
    private readonly sanitizer: DomSanitizer,
    private readonly route: ActivatedRoute,
    private readonly router: Router,
  ) {
    // Cards describe the whole filtered range. The API only returns the total for it; counting the
    // other figures from the 25 loaded rows would contradict that total, so they show '—' until the
    // backend provides range-wide numbers.
    effect(() => {
      this.api.setPageSummary({
        total: this.totalCount(),
        critical: NOT_AVAILABLE,
        pending: NOT_AVAILABLE,
        finesPending: NOT_AVAILABLE,
        totalFines: NOT_AVAILABLE,
        scoreImpact: NOT_AVAILABLE,
      });
    });
  }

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
    // The option lists (and whether the new server filters exist) come from the type catalogue, so the
    // first load waits for it; it is cached for the session, and a failure falls back to static options.
    this.loading.set(true);
    this.api.pageSummaryLoading.set(true);
    this.typesSubscription = this.api.getTypes().pipe(
      timeout(TYPES_WAIT_MS),
      catchError(() => of(null)),
    ).subscribe((catalog) => {
      this.applyCatalog(catalog);
      // Old links carry Title Case values ("DashCam"); the option ids are the API's lowercase ones.
      const restore = (control: FilterControl, value: string | null) => {
        const id = violationKey(value);
        if (id && this.optionsFor(control)().some((option) => option.id === id)) this.signalFor(control).set(id);
      };
      restore('category', params.get('category'));
      restore('severity', params.get('severity'));
      restore('source', params.get('source'));
      if (this.serverFilters()) restore('review', params.get('review'));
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
    this.api.pageSummaryLoading.set(false);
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
    // Without server filters only category is an API filter (as violation_type ids); severity and
    // source narrow the loaded page, so no request is needed for them.
    if (this.serverFilters() || control === 'category') {
      this.reloadViolations();
    } else {
      this.select(null);
      this.syncUrl();
    }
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
          this.detailState.set('error');
          return;
        }
        const full = this.mapRecord(record, 0);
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
      error: () => {
        if (this.selected()?.id === item.id) this.detailState.set('error');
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

  private runAction(item: ViolationDisplay, action: string, request: Observable<{ status?: number | string } | null>, errorTitle: string): void {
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
          const updated = record ? { ...this.mapRecord(record, 0), id: item.id, latitude: item.latitude, longitude: item.longitude } : item;
          this.replaceViolation(updated);
          this.api.summaryChanged.update((tick) => tick + 1);
          if (action === 'confirmed' && updated.fine == null) {
            void this.feedback.open({
              type: 'warning',
              title: 'Confirmed without a fine',
              message: `No fine amount is set for ${item.type} in Configuration, so no fine was raised.`,
              confirmText: 'OK',
              showCancel: false,
            });
          }
        },
        error: (error) => {
          this.acting.set(null);
          void this.feedback.open({
            type: 'error',
            title: errorTitle,
            message: violationErrorText(error, 'The change could not be saved. Please try again.'),
            showCancel: false,
          });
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
      this.api.pageSummaryLoading.set(false);
      return;
    }
    this.loading.set(true);
    // Card values are filter-driven, so they show skeletons until the response lands.
    this.api.pageSummaryLoading.set(true);
    this.requestSubscription = this.api.getViolations(filters).pipe(
      finalize(() => {
        if (requestSequence !== this.requestSequence) return;
        this.loading.set(false);
        this.api.pageSummaryLoading.set(false);
      }),
    ).subscribe({
      next: (response: { data?: { count: number; data: ApiViolation[] } }) => {
        if (requestSequence !== this.requestSequence) return;
        const data = response.data?.data ?? [];
        const count = response.data?.count ?? data.length;
        const rows = data.map((record: ApiViolation, index: number) =>
          this.mapRecord(record, filters.offset + index),
        );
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

  /** User's choice of how many violations the paged map holds; raising it resumes, lowering it trims. */
  protected setMapLimit(limit: number): void {
    if (limit === this.mapLimit() || this.mapFromServer()) return;
    this.mapLimit.set(limit);
    try {
      localStorage.setItem(MAP_LIMIT_STORAGE_KEY, String(limit));
    } catch {
      /* storage unavailable: the choice just won't persist */
    }
    const loaded = this.mapPoints().length;
    if (loaded > limit) {
      this.mapSequence++;
      this.mapSubscription?.unsubscribe();
      this.mapLoading.set(false);
      this.mapPoints.update((points) => points.slice(0, limit));
    } else if (!this.mapLoading() && loaded < this.mapTarget()) {
      this.loadPagedMapPoints(loaded);
    }
  }

  /**
   * Every matching point in one call (GET /violation/map, same scope as the list). If that route
   * fails, the map falls back to paging the list (loadPagedMapPoints) for the rest of this visit.
   */
  private loadMapPoints(): void {
    if (this.mapRouteFailed) {
      this.loadPagedMapPoints();
      return;
    }
    const sequence = ++this.mapSequence;
    this.mapSubscription?.unsubscribe();
    this.mapPoints.set([]);
    this.mapLoading.set(true);
    this.mapSubscription = this.api.getMapPoints(this.scope()).subscribe({
      next: ({ points }) => {
        if (sequence !== this.mapSequence) return;
        this.mapFromServer.set(true);
        this.mapPoints.set(points.map((point) => this.pointRecord(point)));
        this.mapLoading.set(false);
      },
      error: () => {
        if (sequence !== this.mapSequence) return;
        this.mapRouteFailed = true;
        this.mapFromServer.set(false);
        this.loadPagedMapPoints();
      },
    });
  }

  /**
   * Fallback: fills the map with the latest violations for the current API filters, independent of
   * the list page: batches of MAP_BATCH_SIZE, one request at a time, appended as they land, stopping
   * at the chosen map limit or the end of the data. A filter change (or leaving the page) cancels it.
   * `from` > 0 continues an existing set (the limit was raised) instead of starting over.
   */
  private loadPagedMapPoints(from = 0): void {
    const sequence = ++this.mapSequence;
    this.mapSubscription?.unsubscribe();
    if (from === 0) this.mapPoints.set([]);
    this.mapLoading.set(true);
    const base: ViolationFilters = { ...this.filters, limit: MAP_BATCH_SIZE };
    const next = (offset: number) => {
      this.mapSubscription = this.api.getViolations({ ...base, offset }).subscribe({
        next: (response: { data?: { count: number; data: ApiViolation[] } }) => {
          if (sequence !== this.mapSequence) return;
          const data = response.data?.data ?? [];
          const total = Math.min(response.data?.count ?? 0, this.mapLimit());
          const batch = data.map((record, index) => this.mapRecord(record, offset + index));
          this.mapPoints.update((points) => [...points, ...batch]);
          const loaded = offset + data.length;
          if (data.length === MAP_BATCH_SIZE && loaded < total) next(loaded);
          else this.mapLoading.set(false);
        },
        error: () => {
          if (sequence === this.mapSequence) this.mapLoading.set(false);
        },
      });
    };
    next(from);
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

  /** Option lists from the type catalogue; null (types failed) keeps the static ones and the old filtering. */
  private applyCatalog(catalog: ViolationTypeCatalog | null): void {
    this.serverFilters.set(!!catalog);
    if (!catalog) return;
    const or = (values: string[], fallback: string[]) => (values.length ? values : fallback);
    this.categoryOptions.set(filterOptions('All Categories', or(catalog.categories, STATIC_CATEGORIES)));
    this.severityOptions.set(filterOptions('All Severity', or(catalog.severities, STATIC_SEVERITIES)));
    this.sourceOptions.set(filterOptions('All Sources', or(catalog.sources, STATIC_SOURCES)));
    this.reviewOptions.set(filterOptions('All Statuses', or(catalog.reviewStatuses, STATIC_REVIEW_STATUSES)));
  }

  /** Writes the dropdown selections into the request filters (server filters, or the old category ids). */
  private applyFilterParams(): void {
    const param = (value: string) => (value === 'all' ? '' : value);
    if (this.serverFilters()) {
      this.filters.violation_type = '';
      this.filters.category = param(this.category());
      this.filters.severity = param(this.severity());
      this.filters.source = param(this.source());
      this.filters.review_status = param(this.review());
    } else {
      this.filters.violation_type = this.violationTypeFilter(this.category());
      this.filters.category = '';
      this.filters.severity = '';
      this.filters.source = '';
      this.filters.review_status = '';
    }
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

  /** Fallback when the server has no `category` filter: the category's violation_type ids. */
  private violationTypeFilter(category: string): string {
    // IDs used by hypernym-fms-fe/development for /api/common/violation.
    return ({ speeding: '1', behaviour: '21,22,23', geozone: '36' } as Record<string, string>)[category] ?? '';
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

  private mapRecord(record: ApiViolation, index: number): ViolationDisplay {
    const typeKey = this.typeKey(record.violation_type);
    const mapping = VIOLATION_TYPE_MAP[typeKey] ?? {
      label: this.displayType(record.violation_type),
      category: 'Behaviour',
      severity: 'Medium',
    };
    const isSpeed = typeKey === 'Speed';
    const speedKph = Number(record.speed) || 0;
    // The API sends threshold on every type, but it is a speed limit: only meaningful for Speed.
    const thresholdKph = isSpeed ? Number(record.threshold ?? record.speed_threshold) || 0 : 0;
    const isCritical = isSpeed && thresholdKph > 0 && speedKph > thresholdKph * 1.25;
    // New row fields win; rows from servers without them keep the type-based derivation.
    const severity = record.severity ? violationLabel(record.severity) : isCritical ? 'Critical' : mapping.severity;
    const media = (record.media ?? []).filter((item) => !!item?.url);
    const source = record.source
      ? violationLabel(record.source)
      : record.playback_url || media.length ? 'DashCam' : 'Telematics';
    const reviewStatus = record.review_status ? violationKey(record.review_status) : '';
    const fine = this.amount(record.fine_amount);
    const fineStatus = record.fine_status && record.fine_status !== 'none' ? violationLabel(record.fine_status) : NOT_AVAILABLE;
    const scoreImpact = this.amount(record.score_impact);
    const route =
      record.route_name ||
      (typeof record.route === 'string' ? record.route : record.route?.name) ||
      NOT_AVAILABLE;
    const isExceeded = thresholdKph > 0 && speedKph > thresholdKph;
    const speedDisplay = !speedKph
      ? NOT_AVAILABLE
      : isExceeded
        ? `${speedKph} km/h ⚠`
        : thresholdKph
          ? `${speedKph} / ${thresholdKph} km/h`
          : `${speedKph} km/h`;
    return {
      id: record.id == null ? `VIO-${String(index + 1).padStart(4, '0')}` : String(record.id),
      type: record.violation_name?.trim() || mapping.label,
      title: record.title?.trim() || `${mapping.label} Alert`,
      category: record.category ? violationLabel(record.category) : mapping.category,
      severity,
      source,
      driver: record.driver_name || record.name || 'Unassigned',
      vehicle: record.vehicle_name || (record.vehicle != null ? String(record.vehicle) : NOT_AVAILABLE),
      device: record.device_name || record.device_id || NOT_AVAILABLE,
      fleet: record.fleet_name || NOT_AVAILABLE,
      route,
      location: record.location || NOT_AVAILABLE,
      geozone: record.geozone_name || NOT_AVAILABLE,
      timestamp: record.event_generation_time ? this.formatDate(record.event_generation_time) : NOT_AVAILABLE,
      speedKph,
      thresholdKph,
      speedDisplay,
      reviewStatus,
      review: reviewStatus ? violationLabel(reviewStatus) : NOT_AVAILABLE,
      fine,
      fineDisplay: fine != null && fine > 0 ? formatViolationMoney(fine, record.currency || this.accountCurrency()) : NOT_AVAILABLE,
      fineStatus,
      fineStatusKey: fine != null && fine > 0 && record.fine_status && record.fine_status !== 'none' ? violationKey(record.fine_status) : '',
      scoreImpact: scoreImpact == null ? NOT_AVAILABLE : String(scoreImpact),
      playbackUrl: record.playback_url || null,
      media,
      description: record.description || `${mapping.label} violation detected.`,
      latitude: this.coordinate(record.latitude ?? record.lat),
      longitude: this.coordinate(record.longitude ?? record.long ?? record.lng),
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
