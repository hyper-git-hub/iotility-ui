import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, signal } from '@angular/core';
import { Observable, finalize, map, shareReplay, tap } from 'rxjs';
import { ApiResponse } from './fleet-dashboard-api.service';
import { environment } from '../../../environments/environment';

const FLEET_API = `${environment.fleetBaseUrl}/api`;
const DRIVER_API = `${environment.driverBaseUrl}/driver`;

/** GET /fms-fleet/api/common/violation row (shape verified against the dev gateway). */
export interface ViolationRecord {
  id?: string | number;
  vehicle_name: string;
  vehicle: string | number;
  vehicle_status: number;
  vehicle_allocation_status: boolean;
  violation_type: string;
  violation_name?: string | null;
  title?: string | null;
  speed: number | string | null;
  speed_threshold?: number | string;
  /** Speed limit; the API sends it for every type, but it only means something for Speed. */
  threshold?: number | string;
  event_generation_time: string;
  created_at?: string | null;
  latitude: number | string;
  longitude: number | string;
  lat?: number | string;
  long?: number | string;
  lng?: number | string;
  location: string;
  description: string;
  name?: string | null;
  driver?: number | null;
  driver_name?: string | null;
  device_id?: string | null;
  device_name?: string | null;
  geozone?: number | null;
  geozone_name?: string | null;
  in_zone?: boolean;
  out_zone?: boolean;
  /** DashCam evidence clip, when the event came with footage. */
  playback_url?: string | null;
  file_name?: string | null;
  // Fields added by the violations push (hand-off #38). Optional until every server has them.
  severity?: ViolationSeverity | null;
  category?: string | null;
  source?: ViolationSource | null;
  review_status?: ReviewStatus | null;
  review_note?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  fine_amount?: number | string | null;
  fine_status?: FineStatus | null;
  currency?: string | null;
  score_impact?: number | string | null;
  fleet_name?: string | null;
  job_id?: number | null;
  job_name?: string | null;
  route_id?: number | null;
  route_name?: string | null;
  /** Some builds send the route as one field. */
  route?: string | { id?: number; name?: string } | null;
  /** Footage; each url already carries its access token. */
  media?: ViolationMedia[] | null;
}

export type ViolationSeverity = 'critical' | 'high' | 'medium' | 'low';
export type ViolationSource = 'telematics' | 'dashcam' | 'manual';
export type ReviewStatus = 'pending' | 'acknowledged' | 'confirmed' | 'false_positive';
export type FineStatus = 'none' | 'pending' | 'paid' | 'disputed' | 'waived';

export interface ViolationMedia {
  /** front | rear | cabin | side (guessed by the backend from the file name). */
  camera: string;
  url: string;
}

/** GET /common/violation/types row. */
export interface ViolationType {
  id: number;
  name: string;
  severity: ViolationSeverity | null;
  category: string | null;
  source: ViolationSource | null;
}

export interface ViolationTypeCatalog {
  types: ViolationType[];
  categories: string[];
  severities: string[];
  sources: string[];
  reviewStatuses: string[];
  fineStatuses: string[];
}

/** GET /common/violation/summary, normalised. null means the server didn't send that card. */
export interface ViolationSummary {
  total: number | null;
  critical: number | null;
  pendingReview: number | null;
  unreviewed: number | null;
  /** 0–100. */
  falsePositiveRate: number | null;
  totalFines: number | null;
  finesPending: number | null;
  scoreImpact: number | null;
  currency: string | null;
}

/** One point of GET /common/violation/map. */
export interface ViolationMapPoint {
  id: number;
  latitude: number;
  longitude: number;
  severity: string | null;
  category: string | null;
}

/** GET /common/violation/fine/summary, normalised. */
export interface FineSummary {
  assessed: number | null;
  paid: number | null;
  pending: number | null;
  disputed: number | null;
  currency: string | null;
}

/** POST /common/violation/manual body. */
export interface ManualViolationBody {
  violation_type: number | null;
  violation_name?: string;
  category: string;
  severity: ViolationSeverity;
  driver: number | null;
  vehicle: number | null;
  event_generation_time: string;
  time_zone: string;
  location: string;
  description: string;
  fine_amount: number;
  fine_due_date: string | null;
}

/**
 * GET · PUT /common/violation/config. Kept as the server's object so a save sends back every field,
 * including ones this screen doesn't edit; the screen reads and writes the keys below.
 */
export interface ViolationConfig {
  fleet_id?: number | null;
  speed_alert_threshold?: number | null;
  speed_violation_threshold?: number | null;
  speed_critical_threshold?: number | null;
  harsh_braking_g?: number | null;
  harsh_acceleration_g?: number | null;
  harsh_cornering_g?: number | null;
  idling_limit_minutes?: number | null;
  /** Violation type ids that are detected and fined. */
  active_types?: number[] | null;
  shift_start?: string | null;
  shift_end?: string | null;
  driving_outside_hours?: boolean | null;
  geozone_violations?: boolean | null;
  [key: string]: unknown;
}

/** A labelled count for the analytics charts. */
export interface ViolationCount {
  label: string;
  count: number;
}

/** GET /common/violation/analytics, normalised. */
export interface ViolationAnalytics {
  byType: ViolationCount[];
  /** label is the day (YYYY-MM-DD). */
  trend: ViolationCount[];
  /** label is the hour 0–23. */
  byHour: ViolationCount[];
  bySeverity: ViolationCount[];
  byCategory: ViolationCount[];
  topDrivers: ViolationCount[];
  topVehicles: ViolationCount[];
}

export interface DriverOption {
  id: number;
  name: string;
  status: number;
}

export interface ViolationFilters {
  offset: number;
  limit: number;
  order_by: string;
  order: string;
  search_text: string;
  violation_type: string;
  driver_id: string;
  start_datetime: string;
  end_datetime: string;
  time_zone: string;
  group: string;
  // Server filters added by the violations push; comma lists. Empty means no filter.
  severity?: string;
  category?: string;
  source?: string;
  review_status?: string;
  fleet_id?: string;
  vehicle_id?: string;
}

/** The filters every violation endpoint takes, so the table, map, summary and exports match. */
export type ViolationScope = Partial<Omit<ViolationFilters, 'offset' | 'limit' | 'order_by' | 'order'>>;

const SCOPE_KEYS = [
  'search_text', 'violation_type', 'driver_id', 'start_datetime', 'end_datetime', 'time_zone', 'group',
  'severity', 'category', 'source', 'review_status', 'fleet_id', 'vehicle_id',
] as const;

/** Adds the non-empty scope filters to params. */
export function violationScopeParams(scope: ViolationScope, params = new HttpParams()): HttpParams {
  for (const key of SCOPE_KEYS) {
    const value = scope[key];
    if (value !== undefined && value !== null && value !== '') params = params.set(key, value);
  }
  return params;
}

/** The reason a violation request failed: data.error on status 1001 (rely on status, not message). */
export function violationErrorText(source: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const body = source instanceof HttpErrorResponse ? source.error : source;
  const response = body as { status?: number; message?: string; data?: { error?: unknown } } | null;
  const text = (error: unknown): string => {
    if (typeof error === 'string') return error;
    if (Array.isArray(error)) return error.map(text).filter(Boolean).join(' ');
    if (error && typeof error === 'object') return Object.values(error).map(text).filter(Boolean).join(' ');
    return '';
  };
  if (response && typeof response === 'object' && response.status === 1001) return text(response.data?.error) || fallback;
  return fallback;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(String(value).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(parsed) ? parsed : null;
}

function pick(source: Record<string, unknown> | null | undefined, ...keys: string[]): unknown {
  for (const key of keys) if (source && source[key] !== undefined && source[key] !== null) return source[key];
  return undefined;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item : String(pick(record(item), 'id', 'value', 'name', 'label') ?? '')))
    .filter(Boolean);
}

/** {categories: [...], values: [...]} (the live API), [{name,count}], [[label,count]] or {label: count} → ViolationCount[]. */
function counts(value: unknown): ViolationCount[] {
  const series = record(value);
  if (series && Array.isArray(series['categories']) && Array.isArray(series['values'])) {
    const values = series['values'] as unknown[];
    return (series['categories'] as unknown[]).map((label, index) => ({ label: String(label), count: num(values[index]) ?? 0 }));
  }
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (Array.isArray(item)) return { label: String(item[0]), count: num(item[1]) ?? 0 };
      const row = record(item);
      return {
        label: String(pick(row, 'label', 'name', 'violation_type', 'type', 'date', 'day', 'hour', 'severity', 'category', 'driver_name', 'vehicle_name', 'key') ?? ''),
        count: num(pick(row, 'count', 'total', 'value')) ?? 0,
      };
    });
  }
  const map = record(value);
  return map ? Object.entries(map).map(([label, count]) => ({ label, count: num(count) ?? 0 })) : [];
}

function normaliseSummary(data: unknown): ViolationSummary {
  const d = record(data) ?? {};
  const fines = record(d['fines']);
  return {
    total: num(pick(d, 'total', 'total_violations', 'count')),
    critical: num(pick(d, 'critical')),
    pendingReview: num(pick(d, 'pending_review', 'pending')),
    unreviewed: num(pick(d, 'unreviewed')),
    falsePositiveRate: num(pick(d, 'false_positive_rate')),
    totalFines: num(fines ? pick(fines, 'total', 'assessed', 'total_amount', 'amount') : pick(d, 'total_fines', 'fines')),
    // A count: the header card and the Fines tab badge show how many fines are pending.
    finesPending: num(fines ? pick(fines, 'pending_count', 'pending') : pick(d, 'fines_pending_count', 'fines_pending')),
    scoreImpact: num(pick(d, 'score_impact')),
    currency: (pick(fines ?? {}, 'currency') ?? pick(d, 'currency') ?? null) as string | null,
  };
}

function normaliseTypes(data: unknown): ViolationTypeCatalog {
  const d = record(data);
  const list = Array.isArray(data) ? data : (pick(d, 'types', 'data', 'violation_types') as unknown[]) ?? [];
  const types = (Array.isArray(list) ? list : []).map((item) => {
    const row = record(item) ?? {};
    return {
      id: num(pick(row, 'id', 'violation_type', 'type_id')) ?? 0,
      name: String(pick(row, 'name', 'label', 'violation_name') ?? ''),
      severity: (pick(row, 'severity') as ViolationSeverity) ?? null,
      category: (pick(row, 'category') as string) ?? null,
      source: (pick(row, 'source') as ViolationSource) ?? null,
    };
  });
  const lists = record(pick(d, 'dropdowns', 'options', 'filters')) ?? d;
  const distinct = (key: keyof ViolationType) => [...new Set(types.map((type) => type[key]).filter(Boolean).map(String))];
  const listOr = (fallback: string[], ...keys: string[]) => {
    const found = strings(pick(lists, ...keys));
    return found.length ? found : fallback;
  };
  return {
    types,
    categories: listOr(distinct('category'), 'categories', 'category'),
    severities: listOr(['critical', 'high', 'medium', 'low'], 'severities', 'severity'),
    sources: listOr(['telematics', 'dashcam', 'manual'], 'sources', 'source'),
    reviewStatuses: listOr(['pending', 'acknowledged', 'confirmed', 'false_positive'], 'review_statuses', 'review_status'),
    fineStatuses: listOr(['pending', 'paid', 'disputed', 'waived'], 'fine_statuses', 'fine_status'),
  };
}

function normaliseMap(data: unknown): { count: number; points: ViolationMapPoint[] } {
  const d = record(data) ?? {};
  const fields = (Array.isArray(d['fields']) ? d['fields'] : ['id', 'latitude', 'longitude', 'severity', 'category']) as string[];
  const at = (name: string, fallback: number) => {
    const index = fields.indexOf(name);
    return index < 0 ? fallback : index;
  };
  const [id, lat, lng, severity, category] = [at('id', 0), at('latitude', 1), at('longitude', 2), at('severity', 3), at('category', 4)];
  const points = (Array.isArray(d['points']) ? (d['points'] as unknown[][]) : [])
    .map((point) => ({
      id: Number(point[id]),
      latitude: Number(point[lat]),
      longitude: Number(point[lng]),
      severity: (point[severity] as string) ?? null,
      category: (point[category] as string) ?? null,
    }))
    .filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
  return { count: num(d['count']) ?? points.length, points };
}

function normaliseFineSummary(data: unknown): FineSummary {
  const d = record(data) ?? {};
  /* The live API sends each status as {count, amount}; the tiles show amounts. */
  const amount = (...keys: string[]) => {
    const value = pick(d, ...keys);
    const nested = record(value);
    return num(nested ? pick(nested, 'amount', 'total') : value);
  };
  return {
    assessed: amount('assessed_amount', 'assessed', 'total_assessed', 'total'),
    paid: amount('paid', 'total_paid'),
    pending: amount('pending', 'total_pending'),
    disputed: amount('disputed', 'total_disputed', 'disputed_appealed'),
    currency: (pick(d, 'currency') as string) ?? null,
  };
}

/* The live config keeps the screen's limits in a `thresholds` object next to the top-level
   speed_limit, active_types, shift hours, fine amounts and currency. The screen edits one flat
   object, so reading lifts `thresholds` up and saving puts those keys back in it. */
const CONFIG_TOP_LEVEL = ['fleet_id', 'speed_limit', 'active_types', 'shift_start', 'shift_end', 'fine_amounts', 'currency'];
const CONFIG_READ_ONLY = ['id', 'level', 'inherited', 'modified_by', 'updated_at', 'thresholds'];

function configFromApi(raw: Record<string, unknown>): ViolationConfig {
  const config: ViolationConfig = { ...(record(raw['thresholds']) ?? {}), ...raw };
  // The speed limit is the violation threshold unless the thresholds name one of their own.
  if (config.speed_violation_threshold == null && raw['speed_limit'] != null) config.speed_violation_threshold = num(raw['speed_limit']);
  return config;
}

function configToApi(config: ViolationConfig): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  const thresholds: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    if (CONFIG_READ_ONLY.includes(key) || value === undefined) continue;
    if (CONFIG_TOP_LEVEL.includes(key)) body[key] = value;
    else thresholds[key] = value;
  }
  if (config.speed_violation_threshold != null) body['speed_limit'] = config.speed_violation_threshold;
  body['thresholds'] = thresholds;
  return body;
}

function normaliseAnalytics(data: unknown): ViolationAnalytics {
  const d = record(data) ?? {};
  return {
    byType: counts(pick(d, 'by_type')),
    trend: counts(pick(d, 'trend', 'over_time')),
    byHour: counts(pick(d, 'by_hour')),
    bySeverity: counts(pick(d, 'by_severity')),
    byCategory: counts(pick(d, 'by_category')),
    topDrivers: counts(pick(d, 'top_drivers')),
    topVehicles: counts(pick(d, 'top_vehicles')),
  };
}

/** Header cards. Values the API doesn't provide for the whole filtered range are shown as '—'. */
export interface ViolationPageSummary {
  total: number | string;
  critical: number | string;
  pending: number | string;
  finesPending: number | string;
  totalFines: string;
  scoreImpact: number | string;
}

export type ViolationDateRange = 'today' | 'week' | 'month';

function formatViolationDateTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * Local-day window for the shared violation date-range control. Today starts at
 * midnight, week on Monday and month on the 1st; the API is called with the
 * resolved `time_zone` so these stay local wall-clock bounds.
 */
export function violationDateRange(range: ViolationDateRange): {
  start_datetime: string;
  end_datetime: string;
} {
  const now = new Date();
  const start = new Date(now);
  if (range === 'today') {
    start.setHours(0, 0, 0, 0);
  }
  if (range === 'week') {
    const weekday = now.getDay();
    start.setDate(now.getDate() - (weekday === 0 ? 6 : weekday - 1));
    start.setHours(0, 0, 0, 0);
  }
  if (range === 'month') {
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
  }
  return {
    start_datetime: formatViolationDateTime(start),
    end_datetime: formatViolationDateTime(now),
  };
}

@Injectable({ providedIn: 'root' })
export class ViolationsApiService {
  readonly pageSummary = signal<ViolationPageSummary>({
    total: 0,
    critical: 0,
    pending: 0,
    finesPending: 0,
    totalFines: '£0',
    scoreImpact: 0,
  });
  /** True while a filtered violations request is in flight, so cards can show skeletons. */
  readonly pageSummaryLoading = signal(false);
  /** Bumped after a change that moves the header cards (a fine or review saved), so the page reloads its summary. */
  readonly summaryChanged = signal(0);
  /** Filters of the list on screen (set by All Violations), so the page's Export matches it; null on other tabs. */
  readonly exportFilters = signal<ViolationFilters | null>(null);
  private typesRequest?: Observable<ViolationTypeCatalog>;
  private readonly violationRequests = new Map<
    string,
    Observable<ApiResponse<{ count: number; data: ViolationRecord[] }>>
  >();

  constructor(private readonly http: HttpClient) {}

  setPageSummary(summary: ViolationPageSummary): void {
    this.pageSummary.set(summary);
  }

  getViolations(filters: ViolationFilters): Observable<ApiResponse<{ count: number; data: ViolationRecord[] }>> {
    const params = this.listParams(filters);
    // Identical requests in flight at the same time (e.g. sidebar badge + violations page) share one
    // call. Entries are dropped when it settles: a permanent cache kept "today" and the badge stale.
    const key = params.toString();
    const inFlight = this.violationRequests.get(key);
    if (inFlight) return inFlight;
    const request = this.http.get<ApiResponse<{ count: number; data: ViolationRecord[] }>>(
      `${FLEET_API}/common/violation`,
      { params },
    ).pipe(
      finalize(() => this.violationRequests.delete(key)),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
    this.violationRequests.set(key, request);
    return request;
  }

  exportXls(filters: ViolationFilters): Observable<Blob> {
    const params = this.buildExportParams(filters, 'xls');
    return this.http.get(`${FLEET_API}/common/violation`, {
      params,
      responseType: 'blob',
    });
  }

  exportPdf(filters: ViolationFilters): Observable<Blob> {
    const params = this.buildExportParams(filters, 'pdf');
    return this.http.get(`${FLEET_API}/common/violation`, {
      params,
      responseType: 'blob',
    });
  }

  /** Header cards for the same filters as the list (#2). */
  getSummary(scope: ViolationScope): Observable<ViolationSummary> {
    return this.http
      .get<ApiResponse<unknown>>(`${FLEET_API}/common/violation/summary`, { params: violationScopeParams(scope) })
      .pipe(map((response) => normaliseSummary(response.data)));
  }

  /** Type list and the dropdown lists (#8); loaded once per app session. */
  getTypes(): Observable<ViolationTypeCatalog> {
    this.typesRequest ??= this.http
      .get<ApiResponse<unknown>>(`${FLEET_API}/common/violation/types`)
      .pipe(
        map((response) => normaliseTypes(response.data)),
        // Kept for the session; a failed load is dropped so the next caller retries.
        tap({ error: () => (this.typesRequest = undefined) }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    return this.typesRequest;
  }

  /** One violation, for the map popup (#7). */
  getViolation(id: number | string, timeZone: string): Observable<ViolationRecord | null> {
    return this.http
      .get<ApiResponse<unknown>>(`${FLEET_API}/common/violation`, {
        params: new HttpParams().set('id', id).set('time_zone', timeZone),
      })
      .pipe(
        map((response) => {
          const data = record(response.data);
          const rows = data && Array.isArray(data['data']) ? (data['data'] as ViolationRecord[]) : null;
          return rows ? (rows[0] ?? null) : ((data as ViolationRecord | null) ?? null);
        }),
      );
  }

  /** Every matching point for the map, no paging (#7). */
  getMapPoints(scope: ViolationScope): Observable<{ count: number; points: ViolationMapPoint[] }> {
    return this.http
      .get<ApiResponse<unknown>>(`${FLEET_API}/common/violation/map`, { params: violationScopeParams(scope) })
      .pipe(map((response) => normaliseMap(response.data)));
  }

  /** Acknowledge, confirm (assesses the fine) or mark false positive, one or many (#3). */
  review(ids: (number | string)[], reviewStatus: ReviewStatus, note = ''): Observable<ApiResponse<unknown>> {
    return this.http.patch<ApiResponse<unknown>>(`${FLEET_API}/common/violation/review`, {
      ids: ids.map(Number),
      review_status: reviewStatus,
      note,
    });
  }

  /** Paged fines (#4). */
  getFines(
    page: { offset: number; limit: number; search_text?: string; fine_status?: string },
    scope: ViolationScope = {},
  ): Observable<ApiResponse<{ count: number; data: ViolationRecord[] }>> {
    let params = violationScopeParams(scope).set('offset', page.offset).set('limit', page.limit);
    if (page.search_text) params = params.set('search_text', page.search_text);
    if (page.fine_status) params = params.set('fine_status', page.fine_status);
    return this.http.get<ApiResponse<{ count: number; data: ViolationRecord[] }>>(`${FLEET_API}/common/violation/fine`, { params });
  }

  /** Mark paid, dispute or waive (#4). */
  updateFine(ids: (number | string)[], fineStatus: FineStatus, note = ''): Observable<ApiResponse<unknown>> {
    return this.http.patch<ApiResponse<unknown>>(`${FLEET_API}/common/violation/fine`, {
      ids: ids.map(Number),
      fine_status: fineStatus,
      note,
    });
  }

  getFineSummary(scope: ViolationScope = {}): Observable<FineSummary> {
    return this.http
      .get<ApiResponse<unknown>>(`${FLEET_API}/common/violation/fine/summary`, { params: violationScopeParams(scope) })
      .pipe(map((response) => normaliseFineSummary(response.data)));
  }

  /** Manual violation form (#6). */
  createManual(body: ManualViolationBody): Observable<ApiResponse<unknown>> {
    return this.http.post<ApiResponse<unknown>>(`${FLEET_API}/common/violation/manual`, body);
  }

  /** One fleet's settings, or the account default without a fleet (#5). */
  getConfig(fleetId?: number | string | null): Observable<ViolationConfig> {
    const params = fleetId ? new HttpParams().set('fleet_id', fleetId) : undefined;
    return this.http
      .get<ApiResponse<unknown>>(`${FLEET_API}/common/violation/config`, { params })
      .pipe(
        map((response) => {
          const data = response.data;
          // A list of configs (one per fleet) or a single object.
          const one = Array.isArray(data) ? data[0] : (record(data)?.['config'] ?? data);
          return configFromApi(record(one) ?? {});
        }),
      );
  }

  saveConfig(config: ViolationConfig, fleetId?: number | string | null): Observable<ApiResponse<unknown>> {
    const params = fleetId ? new HttpParams().set('fleet_id', fleetId) : undefined;
    return this.http.put<ApiResponse<unknown>>(`${FLEET_API}/common/violation/config`, configToApi(config), { params });
  }

  /** Chart counts, worked out on the server (#9). */
  getAnalytics(scope: ViolationScope): Observable<ViolationAnalytics> {
    return this.http
      .get<ApiResponse<unknown>>(`${FLEET_API}/common/violation/analytics`, { params: violationScopeParams(scope) })
      .pipe(map((response) => normaliseAnalytics(response.data)));
  }

  getDrivers(): Observable<ApiResponse<{ count: number; data: DriverOption[] }>> {
    return this.http.get<ApiResponse<{ count: number; data: DriverOption[] }>>(
      `${DRIVER_API}/`,
      {
        params: new HttpParams().set('time_zone', Intl.DateTimeFormat().resolvedOptions().timeZone),
      },
    );
  }

  private buildExportParams(filters: ViolationFilters, format: string): HttpParams {
    return this.listParams(filters).set('export', format);
  }

  /** Paging and sort, then the scope filters (empty ones are left out, as the new filters expect). */
  private listParams(filters: ViolationFilters): HttpParams {
    const base = new HttpParams()
      .set('offset', filters.offset)
      .set('limit', filters.limit)
      .set('order_by', filters.order_by)
      .set('order', filters.order);
    return violationScopeParams(filters, base);
  }
}
