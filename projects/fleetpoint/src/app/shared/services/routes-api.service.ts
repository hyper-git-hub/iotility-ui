import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, catchError, map, of, shareReplay, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiResponse } from './fleet-dashboard-api.service';

const ROUTE_API = `${environment.fleetBaseUrl}/api/route`;
const FLEET_API = `${environment.fleetBaseUrl}/api/fleet`;

/** Route endpoints answer 1000 for reads and writes; errors are 1001 with the reason in data.error. */
export const ROUTE_OK = 1000;

type RouteListResponse<T> = ApiResponse<{ count: number; resp_data: T[] }>;

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

/** One leg between consecutive points; durations in minutes, distance in metres. */
export interface RouteSubroute {
  polyline?: string;
  distance: number | null;
  travel_duration: number | null;
  estimated_arrival: number | null;
  stay_time: number | null;
}

export type DispatchMode = 'manual' | 'suggested' | 'auto';

/** A vehicle's run of a route: a row of GET /api/route/allocation, also nested in a route. */
export interface RouteAllocationRecord {
  id: number;
  route?: number | null;
  route_name?: string | null;
  vehicle?: number | string | null;
  vehicle_name?: string | null;
  driver_id?: number | null;
  driver_name?: string | null;
  origin_name?: string | null;
  destination_name?: string | null;
  no_of_stops?: number | null;
  description?: string | null;
  /** 1 scheduled, 2 en-route, 3 completed, 4 aborted, 5 delayed, 6 on time, 7 cancelled. */
  job_status?: number | null;
  /** "Scheduled" | "En-Route" | "Completed" | "Aborted" | "Delayed" | "On Time" | "Cancelled". */
  job_status_display?: string | null;
  /** ISO 8601 UTC. */
  start_date?: string | null;
  end_date?: string | null;
  dispatch_mode?: DispatchMode | null;
  /** Filled once the run has finished and its adherence was read, else null. */
  compliance_score?: number | null;
  deviation_count?: number | null;
  stops_completed?: number | null;
}

/** One stop of a run, keyed "Origin", "Stop 1".. "Destination" in stop_status. */
export interface RunStopStatus {
  name?: string | null;
  arrival_status?: string | null;
  time_status?: string | null;
  eta?: string | null;
  arrival_time?: string | null;
}

/** GET /api/route/allocation?id= */
export interface RouteRunDetail extends RouteAllocationRecord {
  /** Besides the stops it holds "Updated_at" (a timestamp or null), which is not a stop. */
  stop_status?: Record<string, RunStopStatus | string | null> | null;
}

/** GET fms-fleet/api/route row. */
export interface RouteApiRecord {
  id: number;
  name: string | null;
  origin: GeoPoint | null;
  origin_name: string | null;
  destination: GeoPoint | null;
  destination_name: string | null;
  no_of_stops: number | null;
  stops: GeoPoint[] | null;
  stop_names: { stop_name: string | null }[] | null;
  subroutes: RouteSubroute[] | null;
  /** Metres. */
  distance: number | null;
  /** Minutes. */
  travel_duration: number | null;
  estimated_arrival: number | null;
  /** Encoded polyline (precision 5). */
  polyline: string | null;
  description: string | null;
  /** Metres a vehicle may stray before it counts as off route. */
  tolerance: number | null;
  fleet: number | null;
  fleet_name: string | null;
  is_template: boolean | null;
  /** 0 to 100, over finished runs; null until one has a score. */
  avg_compliance: number | null;
  route_allocations: RouteAllocationRecord[] | null;
  created_at: string | null;
}

/** Fields of a route that aren't its path; editable while runs are scheduled or running. */
export interface RouteDetailsPayload {
  name: string;
  description: string | null;
  tolerance: number;
  fleet: number | null;
  is_template: boolean;
}

/** POST /api/route body (hypernym-fms-fe's postFleetRoute plus the details). */
export interface SaveRoutePayload extends RouteDetailsPayload {
  origin: GeoPoint;
  destination: GeoPoint;
  no_of_stops: number;
  stops: GeoPoint[];
  travel_mode: 'DRIVE';
  routing_preference: 'TRAFFIC_AWARE';
  distance: number;
  polyline: string;
  travel_duration: number;
  estimated_arrival: number;
  subroutes: (RouteSubroute & { origin: GeoPoint; destination: GeoPoint })[];
  origin_name: string;
  destination_name: string;
  stop_names: { stop_name: string }[];
}

/** POST /api/route/allocation body; dates in UTC "yyyy-MM-dd HH:mm:ss". Auto mode may leave vehicle and driver out. */
export interface DispatchPayload {
  route_id: number;
  vehicle_id?: number;
  driver_id?: number;
  start_dates: string[];
  end_dates?: string[];
  dispatch_mode: DispatchMode;
  job_id?: number;
  description: string | null;
}

/** PATCH /api/route/allocation?id= body: cancel a scheduled run, or edit a scheduled or running one. */
export type RunUpdatePayload = { cancel: true } | { description?: string | null; end_date?: string };

export interface RouteListQuery {
  limit: number;
  offset: number;
  search?: string;
  fleetId?: string;
  template?: boolean;
}

export interface RunListQuery {
  limit: number;
  offset: number;
  /** API words: scheduled, en-route, completed, aborted, delayed, on time, cancelled. */
  status?: string[];
  search?: string;
  routeId?: number;
  /** "YYYY-MM-DD" in the viewer's time zone; runs overlapping the range. */
  startDate?: string;
  endDate?: string;
}

export interface Page<T> {
  count: number;
  records: T[];
}

/** GET /api/route/summary */
export interface RoutesSummary {
  total_routes: number;
  template_routes: number;
  total_runs: number;
  scheduled: number;
  en_route: number;
  completed: number;
  cancelled: number;
  avg_compliance: number | null;
  auto_dispatched: number;
}

/** GET /api/route/allocation/adherence?id= */
export interface RunAdherence {
  id: number;
  /** The live API sends "not_started" for a run that hasn't begun (the hand-off says "scheduled"). */
  state: 'not_started' | 'scheduled' | 'running' | 'completed' | 'cancelled';
  job_status_display: string | null;
  tolerance: number | null;
  compliance_score: number | null;
  deviation_count: number | null;
  stops_completed: number | null;
  stops_total: number | null;
  gps_points: number;
  window: { start: string | null; end: string | null } | null;
  /** Encoded polyline (precision 5) of the GPS points the vehicle drove. */
  actual_route: string | null;
  stops: { name: string | null; latitude: number; longitude: number; reached: boolean }[] | null;
}

export interface AvailableVehicle {
  vehicle_id: number;
  vehicle_name: string | null;
  fleet_id: number | null;
  fleet_name: string | null;
  driver_id: number | null;
  driver_name: string | null;
  driver_score: number | null;
  is_busy: boolean;
  busy_reason: string | null;
  busy_until: string | null;
}

export interface AvailableDriver {
  driver_id: number;
  driver_name: string | null;
  driver_score: number | null;
  vehicle_id: number | null;
  vehicle_name: string | null;
  is_busy: boolean;
  busy_until: string | null;
}

/** GET /api/route/availability */
export interface DispatchAvailability {
  summary: { vehicles_total: number; vehicles_free: number; vehicles_busy: number; drivers_total: number; drivers_free: number; drivers_busy: number } | null;
  vehicles: AvailableVehicle[];
  drivers: AvailableDriver[];
}

/** A row of GET /api/route/allocation/suggestions, best first. */
export interface DispatchSuggestion {
  rank: number;
  vehicle_id: number;
  vehicle_name: string | null;
  fleet_name: string | null;
  driver_id: number;
  driver_name: string | null;
  driver_score: number | null;
  distance_to_origin_km: number | null;
  reason: string | null;
}

export interface FleetWithVehicles {
  id: number;
  name: string;
  vehicles: { id: number; name: string }[];
}

/** The reason a route request failed (data.error), from a response or an HTTP error. */
export function routeErrorText(source: unknown): string | undefined {
  const body = source instanceof HttpErrorResponse ? source.error : source;
  const response = body as { message?: string; data?: { error?: unknown } } | null;
  const error = response?.data?.error;
  return typeof error === 'string' && error ? error : response?.message || undefined;
}

/** fms-fleet route endpoints (#24 to #32 of the backend hand-off). */
@Injectable({ providedIn: 'root' })
export class RoutesApiService {
  private readonly http = inject(HttpClient);
  private readonly timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  private fleets$?: Observable<FleetWithVehicles[]>;

  /** Bumped after every write so the header and each tab reload what they show. */
  readonly changes = signal(0);

  notifyChanged(): void {
    this.changes.update((value) => value + 1);
  }

  listRoutes(query: RouteListQuery): Observable<Page<RouteApiRecord>> {
    let params = new HttpParams().set('limit', query.limit).set('offset', query.offset);
    if (query.search) params = params.set('search_text', query.search);
    if (query.fleetId) params = params.set('fleet_id', query.fleetId);
    if (query.template != null) params = params.set('is_template', query.template);
    return this.http.get<RouteListResponse<RouteApiRecord>>(ROUTE_API, { params }).pipe(map(toPage));
  }

  getRoute(id: number): Observable<RouteApiRecord> {
    return this.http.get<ApiResponse<RouteApiRecord>>(ROUTE_API, { params: { id } }).pipe(map((response) => response.data));
  }

  createRoute(payload: SaveRoutePayload): Observable<ApiResponse<unknown>> {
    return this.write(this.http.post<ApiResponse<unknown>>(ROUTE_API, payload));
  }

  /** A changed path is refused while the route has scheduled or running runs. */
  updateRoute(id: number, payload: RouteDetailsPayload | SaveRoutePayload): Observable<ApiResponse<unknown>> {
    return this.write(this.http.patch<ApiResponse<unknown>>(ROUTE_API, payload, { params: { id } }));
  }

  deleteRoute(id: number): Observable<ApiResponse<unknown>> {
    return this.write(this.http.delete<ApiResponse<unknown>>(ROUTE_API, { params: { id } }));
  }

  /** The created runs (one per start date) are in data.resp_data. */
  dispatch(payload: DispatchPayload): Observable<ApiResponse<{ resp_data?: RouteAllocationRecord[] } | null>> {
    return this.write(this.http.post<ApiResponse<{ resp_data?: RouteAllocationRecord[] } | null>>(`${ROUTE_API}/allocation`, payload));
  }

  listRuns(query: RunListQuery): Observable<Page<RouteAllocationRecord>> {
    let params = new HttpParams().set('limit', query.limit).set('offset', query.offset).set('time_zone', this.timeZone);
    if (query.status?.length) params = params.set('status', query.status.join(','));
    if (query.search) params = params.set('search_text', query.search);
    if (query.routeId != null) params = params.set('route_id', query.routeId);
    if (query.startDate) params = params.set('start_date', query.startDate);
    if (query.endDate) params = params.set('end_date', query.endDate);
    return this.http.get<RouteListResponse<RouteAllocationRecord>>(`${ROUTE_API}/allocation`, { params }).pipe(map(toPage));
  }

  getRun(id: number): Observable<RouteRunDetail> {
    return this.http
      .get<ApiResponse<RouteRunDetail>>(`${ROUTE_API}/allocation`, { params: { id } })
      .pipe(map((response) => response.data));
  }

  updateRun(id: number, payload: RunUpdatePayload): Observable<ApiResponse<unknown>> {
    return this.write(this.http.patch<ApiResponse<unknown>>(`${ROUTE_API}/allocation`, payload, { params: { id } }));
  }

  adherence(id: number): Observable<RunAdherence> {
    return this.http
      .get<ApiResponse<RunAdherence>>(`${ROUTE_API}/allocation/adherence`, { params: { id } })
      .pipe(map((response) => response.data));
  }

  /** Counts over every route and run; with dates, runs overlapping them ("YYYY-MM-DD", viewer's day). Null if it fails. */
  summary(range: { startDate?: string; endDate?: string } = {}): Observable<RoutesSummary | null> {
    let params = new HttpParams().set('time_zone', this.timeZone);
    if (range.startDate) params = params.set('start_date', range.startDate);
    if (range.endDate) params = params.set('end_date', range.endDate);
    return this.http.get<ApiResponse<RoutesSummary>>(`${ROUTE_API}/summary`, { params }).pipe(
      map((response) => (response.status === ROUTE_OK ? response.data : null)),
      catchError(() => of(null)),
    );
  }

  /** Free and busy vehicles and drivers for a window (UTC "yyyy-MM-dd HH:mm:ss"). */
  availability(query: { start: string; end?: string; routeId?: number }): Observable<DispatchAvailability> {
    let params = new HttpParams().set('start_date', query.start);
    if (query.end) params = params.set('end_date', query.end);
    if (query.routeId != null) params = params.set('route_id', query.routeId);
    return this.http.get<ApiResponse<Partial<DispatchAvailability>>>(`${ROUTE_API}/availability`, { params }).pipe(
      map((response) => ({ summary: response.data?.summary ?? null, vehicles: response.data?.vehicles ?? [], drivers: response.data?.drivers ?? [] })),
    );
  }

  suggestions(query: { routeId: number; start: string; end?: string }): Observable<DispatchSuggestion[]> {
    let params = new HttpParams().set('route_id', query.routeId).set('start_date', query.start);
    if (query.end) params = params.set('end_date', query.end);
    return this.http
      .get<RouteListResponse<DispatchSuggestion>>(`${ROUTE_API}/allocation/suggestions`, { params })
      .pipe(map((response) => response.data?.resp_data ?? []));
  }

  /** Fleets with their assigned vehicles (the library's fleet filter, the route form, geozone and POI forms). */
  fleets(): Observable<FleetWithVehicles[]> {
    return (this.fleets$ ??= this.http
      .get<ApiResponse<{ data: { id: number; name: string; assigned_vehicles?: { id: number; name: string }[] | null }[] }>>(FLEET_API)
      .pipe(
        map((response) =>
          (response.data?.data ?? []).map((fleet) => ({
            id: fleet.id,
            name: fleet.name,
            vehicles: (fleet.assigned_vehicles ?? []).map(({ id, name }) => ({ id, name })),
          })),
        ),
        catchError(() => of([])),
        shareReplay(1),
      ));
  }

  /** Short English place name for a point ("Metro Bus Terminal Faizabad, skyways"), or null. */
  placeName(point: GeoPoint): Observable<string | null> {
    return this.http
      .get<{ display_name?: string }>(`${environment.nominatimBaseUrl}/reverse`, {
        params: new HttpParams()
          .set('format', 'json')
          .set('lat', point.latitude)
          .set('lon', point.longitude)
          .set('accept-language', 'en'),
      })
      .pipe(
        map((response) => response.display_name?.split(',').slice(0, 2).map((part) => part.trim()).join(', ') || null),
        catchError(() => of(null)),
      );
  }

  /**
   * Refusals come back as HTTP 400/404 with a 1001 body; they are passed on as responses whose message is the
   * reason (data.error), so the form flow can show it. Errors without such a body still throw.
   */
  private write<T>(request: Observable<ApiResponse<T>>): Observable<ApiResponse<T>> {
    const withReason = (response: ApiResponse<T>) =>
      response.status === ROUTE_OK ? response : { ...response, message: routeErrorText(response) ?? response.message };
    return request.pipe(
      map(withReason),
      catchError((error: unknown) => {
        const body = error instanceof HttpErrorResponse ? (error.error as ApiResponse<T> | null) : null;
        return body && typeof body.status === 'number' ? of(withReason(body)) : throwError(() => error);
      }),
    );
  }
}

function toPage<T>(response: RouteListResponse<T>): Page<T> {
  return { count: response.data?.count ?? 0, records: response.data?.resp_data ?? [] };
}
