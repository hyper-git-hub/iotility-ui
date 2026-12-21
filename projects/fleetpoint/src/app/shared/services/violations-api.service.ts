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
  /** Speed limit; the API sends it for every type, but it only means something for Speed. */
  threshold?: number | string;
  event_generation_time: string;
  created_at?: string | null;
  latitude: number | string;
  longitude: number | string;
  location: string;
  description: string;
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
  /** Lowercase key, e.g. out_zone; some rows send it (as Out_Zone) in violation_name. */
  key: string;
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
  /** Comma lists; empty means no filter. */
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
  return Array.isArray(value) ? value.map(String).filter(Boolean) : [];
}

/** A chart series ({categories, values}) or a top list ([{driver_name | vehicle_name, count}]) → ViolationCount[]. */
function counts(value: unknown): ViolationCount[] {
  if (Array.isArray(value)) {
    return value.map((item) => {
      const row = record(item);
      return { label: String(pick(row, 'driver_name', 'vehicle_name') ?? ''), count: num(row?.['count']) ?? 0 };
    });
  }
  const series = record(value);
  const labels = Array.isArray(series?.['categories']) ? (series['categories'] as unknown[]) : [];
  const values = Array.isArray(series?.['values']) ? (series['values'] as unknown[]) : [];
  return labels.map((label, index) => ({ label: String(label), count: num(values[index]) ?? 0 }));
}

function normaliseSummary(data: unknown): ViolationSummary {
  const d = record(data) ?? {};
  return {
    total: num(d['total']),
    critical: num(d['critical']),
    pendingReview: num(d['pending_review']),
    unreviewed: num(d['unreviewed']),
    falsePositiveRate: num(d['false_positive_rate']),
    totalFines: num(d['total_fines']),
    // A count: the header card and the Fines tab badge show how many fines are pending.
    finesPending: num(d['fines_pending_count']),
    scoreImpact: num(d['score_impact']),
    currency: (d['currency'] as string | null) ?? null,
  };
}

function normaliseTypes(data: unknown): ViolationTypeCatalog {
  const d = record(data) ?? {};
  const types = (Array.isArray(d['types']) ? d['types'] : []).map((item) => {
    const row = record(item) ?? {};
    return {
      id: num(row['id']) ?? 0,
      key: String(row['key'] ?? ''),
      name: String(row['name'] ?? ''),
      severity: (row['severity'] as ViolationSeverity) ?? null,
      category: (row['category'] as string) ?? null,
      source: (row['source'] as ViolationSource) ?? null,
    };
  });
  return {
    types,
    categories: strings(d['categories']),
    severities: strings(d['severities']),
    sources: strings(d['sources']),
    reviewStatuses: strings(d['review_statuses']),
  };
}

/** Points come as compact arrays in the order `fields` names; `truncated` when the server capped them. */
function normaliseMap(data: unknown): { count: number; truncated: boolean; points: ViolationMapPoint[] } {
  const d = record(data) ?? {};
  const fields = (Array.isArray(d['fields']) ? d['fields'] : []) as string[];
  const [id, lat, lng, severity, category] = ['id', 'latitude', 'longitude', 'severity', 'category'].map((name) => fields.indexOf(name));
  const points = (Array.isArray(d['points']) ? (d['points'] as unknown[][]) : [])
    .map((point) => ({
      id: Number(point[id]),
      latitude: Number(point[lat]),
      longitude: Number(point[lng]),
      severity: (point[severity] as string) ?? null,
      category: (point[category] as string) ?? null,
    }))
    .filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
  return { count: num(d['count']) ?? points.length, truncated: d['truncated'] === true, points };
}

function normaliseFineSummary(data: unknown): FineSummary {
  const d = record(data) ?? {};
  // Each status comes as {count, amount}; the tiles show amounts.
  const amount = (status: string) => num(record(d[status])?.['amount']);
  return {
    assessed: num(d['assessed_amount']),
    paid: amount('paid'),
    pending: amount('pending'),
    disputed: amount('disputed'),
    currency: (d['currency'] as string | null) ?? null,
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
    byType: counts(d['by_type']),
    trend: counts(d['trend']),
    byHour: counts(d['by_hour']),
    bySeverity: counts(d['by_severity']),
    byCategory: counts(d['by_category']),
    topDrivers: counts(d['top_drivers']),
    topVehicles: counts(d['top_vehicles']),
  };
}

/** Header cards; '—' for a value the summary didn't send. */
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
      .get<ApiResponse<{ count: number; data: ViolationRecord[] }>>(`${FLEET_API}/common/violation`, {
        params: new HttpParams().set('id', id).set('time_zone', timeZone),
      })
      .pipe(map((response) => response.data?.data?.[0] ?? null));
  }

  /** Every matching point for the map, no paging (#7). */
  getMapPoints(scope: ViolationScope): Observable<{ count: number; truncated: boolean; points: ViolationMapPoint[] }> {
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
      .pipe(map((response) => configFromApi(record(response.data) ?? {})));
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
