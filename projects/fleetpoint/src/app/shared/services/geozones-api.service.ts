import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, catchError, forkJoin, from, map, mergeMap, of, switchMap, toArray } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiResponse } from './fleet-dashboard-api.service';

const FLEET_API = `${environment.fleetBaseUrl}/api`;
const GEOZONE_API = `${FLEET_API}/geo-zone`;
/** Each zone nests full vehicle objects, so the list is slow with big pages. */
const PAGE_SIZE = 20;
const PAGE_CONCURRENCY = 3;
/** Enough POIs and routes for the form's link dropdowns. */
const LINK_OPTION_LIMIT = 100;

/** fms-fleet geo-zone status codes; read from `status`, not the HTTP code. */
export const GEOZONE_STATUS = { ok: 1000, created: 967, updated: 968, deleted: 969, notFound: 970 } as const;

export type GeozoneCategory = 'allowed' | 'restricted' | 'speed' | 'curfew' | 'poi' | 'corridor';
export type GeozoneAssignment = 'all' | 'fleet' | 'vehicle';

export interface GeozonePoint {
  lat: number;
  lng: number;
}

/** A circle zone's territory; radius is in kilometres. */
export interface GeozoneCircleTerritory extends GeozonePoint {
  radius: number;
}

export interface GeozoneLink {
  id: number;
  name: string | null;
}

/** GET fms-fleet/api/geo-zone row. */
export interface GeozoneApiRecord {
  id: number;
  name: string | null;
  description: string | null;
  /** "1" circle, "2" polygon. */
  zone_type: string | number | null;
  /** 1 active, 2 inactive. */
  status: number | null;
  total_vehicles: number | null;
  /** Assigned vehicle ids. */
  vehicle: number[] | null;
  assigned_vehicles: { id: number; name: string | null; fleet_name?: string | null }[] | null;
  /** Polygon points, or a circle as {lat, lng, radius}; sometimes sent as a JSON string. */
  territory: GeozonePoint[] | GeozoneCircleTerritory | string | null;
  zone_category: GeozoneCategory;
  alert_on_entry: boolean;
  alert_on_exit: boolean;
  /** km/h. */
  speed_limit: number | null;
  /** Minutes. */
  max_dwell: number | null;
  /** HH:MM:SS. */
  curfew_start: string | null;
  curfew_end: string | null;
  assignment_type: GeozoneAssignment;
  fleet_id: number | null;
  route_id: number | null;
  /** The POI linked through `poi_id`. */
  poi: GeozoneLink | null;
  route: GeozoneLink | null;
  created_at: string | null;
}

/** POST / PATCH fms-fleet/api/geo-zone body. access_type is derived by the server from zone_category. */
export interface SaveGeozonePayload {
  name: string;
  description: string;
  zone_type: 1 | 2;
  territory: GeozonePoint[] | GeozoneCircleTerritory;
  /** Kilometres; null for a polygon. */
  radius: number | null;
  zone_category: GeozoneCategory;
  alert_on_entry: boolean;
  alert_on_exit: boolean;
  speed_limit: number | null;
  max_dwell: number | null;
  curfew_start: string | null;
  curfew_end: string | null;
  assignment_type: GeozoneAssignment;
  fleet_id: number | null;
  /** Only for assignment_type "vehicle"; left out on PATCH to keep the current vehicles. */
  vehicle?: number[];
  /** Null on PATCH unlinks. */
  poi_id?: number | null;
  route_id?: number | null;
  status?: 1;
}

export interface GeozoneEventRecord {
  id: number;
  zone_id: number;
  zone_name: string | null;
  vehicle: number | null;
  vehicle_name: string | null;
  driver_name: string | null;
  event: 'entry' | 'exit';
  is_violation: boolean;
  location: string | null;
  /** ISO 8601 UTC. */
  timestamp: string;
}

export type GeozoneStatsPeriod = 'today' | 'week' | 'month';

export interface GeozoneZoneStats {
  id: number;
  name: string;
  vehicles_inside: number;
  visits: number;
  avg_dwell_minutes: number | null;
  violations: number;
}

export interface GeozoneChart {
  categories: string[];
  values: number[];
}

export interface GeozoneStatistics {
  summary: {
    total_zones: number;
    active_zones: number;
    vehicles_inside: number;
    visits: number;
    violations: number;
    avg_dwell_minutes: number | null;
  };
  zones: GeozoneZoneStats[];
  charts: { visits_by_zone: GeozoneChart; violations_by_zone: GeozoneChart };
}

interface Page<T> {
  count: number;
  data: T[];
}

/** fms-fleet geo-zone endpoints; zones are loaded once and shared by the header and every Geozones tab. */
@Injectable({ providedIn: 'root' })
export class GeozonesApiService {
  private readonly http = inject(HttpClient);
  private readonly timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  readonly zones = signal<GeozoneApiRecord[]>([]);
  /** False until the first load finishes. */
  readonly loaded = signal(false);

  /**
   * Loads every zone in small pages: the map draws all of them and the list has no zone_category filter,
   * so the tabs filter the loaded set.
   */
  refresh(): void {
    this.page(0)
      .pipe(
        switchMap((first) => {
          const offsets = Array.from({ length: Math.max(0, Math.ceil(first.count / PAGE_SIZE) - 1) }, (_, index) => (index + 1) * PAGE_SIZE);
          if (!offsets.length) return of(first.data);
          return from(offsets).pipe(
            mergeMap((offset) => this.page(offset).pipe(map((page) => ({ offset, rows: page.data }))), PAGE_CONCURRENCY),
            toArray(),
            map((pages) => [first.data, ...pages.sort((a, b) => a.offset - b.offset).map((page) => page.rows)].flat()),
          );
        }),
        catchError(() => of([])),
      )
      .subscribe((zones) => {
        this.zones.set(zones);
        this.loaded.set(true);
      });
  }

  create(payload: SaveGeozonePayload): Observable<ApiResponse<unknown>> {
    return this.http.post<ApiResponse<unknown>>(GEOZONE_API, payload);
  }

  update(id: number, payload: SaveGeozonePayload): Observable<ApiResponse<unknown>> {
    return this.http.patch<ApiResponse<unknown>>(GEOZONE_API, payload, { params: new HttpParams().set('id', id) });
  }

  delete(id: number): Observable<ApiResponse<unknown>> {
    return this.http.delete<ApiResponse<unknown>>(GEOZONE_API, { params: new HttpParams().set('id', id) });
  }

  /** Entry/exit events of one zone, newest first. */
  events(zoneId: number, limit: number): Observable<GeozoneEventRecord[]> {
    return this.http
      .get<ApiResponse<Page<GeozoneEventRecord>>>(`${GEOZONE_API}/events`, {
        params: new HttpParams().set('zone_id', zoneId).set('limit', limit).set('offset', 0),
      })
      .pipe(map((response) => (response.status === GEOZONE_STATUS.ok ? response.data?.data ?? [] : [])));
  }

  /** Visit, occupancy and violation estimates for the period; null when unavailable. */
  statistics(period: GeozoneStatsPeriod): Observable<GeozoneStatistics | null> {
    return this.http
      .get<ApiResponse<GeozoneStatistics>>(`${GEOZONE_API}/statistics`, {
        params: new HttpParams().set('filter_by', period).set('time_zone', this.timeZone),
      })
      .pipe(
        map((response) => (response.status === GEOZONE_STATUS.ok ? response.data ?? null : null)),
        catchError(() => of(null)),
      );
  }

  /** POIs and routes a zone can link to. System POIs (a zone's or route's own copy) are left out. */
  linkOptions(): Observable<{ pois: GeozoneLink[]; routes: GeozoneLink[] }> {
    const params = new HttpParams().set('limit', LINK_OPTION_LIMIT).set('offset', 0);
    return forkJoin({
      pois: this.http
        .get<ApiResponse<Page<GeozoneLink & { type_code?: string | null }>>>(`${FLEET_API}/poi`, { params })
        .pipe(
          map((response) => (response.data?.data ?? []).filter((poi) => poi.type_code !== 'zone' && poi.type_code !== 'route')),
          catchError(() => of([])),
        ),
      routes: this.http
        .get<ApiResponse<{ resp_data: GeozoneLink[] }>>(`${FLEET_API}/route`, { params })
        .pipe(
          map((response) => response.data?.resp_data ?? []),
          catchError(() => of([])),
        ),
    });
  }

  /** One zone by id (the list endpoint filtered to it); null when it is gone or the request fails. */
  get(id: number): Observable<GeozoneApiRecord | null> {
    return this.http
      .get<ApiResponse<Page<GeozoneApiRecord>>>(GEOZONE_API, { params: new HttpParams().set('id', id) })
      .pipe(
        map((response) => response.data?.data?.find((zone) => zone.id === id) ?? null),
        catchError(() => of(null)),
      );
  }

  private page(offset: number): Observable<Page<GeozoneApiRecord>> {
    return this.http
      .get<ApiResponse<Page<GeozoneApiRecord>>>(GEOZONE_API, {
        params: new HttpParams().set('limit', PAGE_SIZE).set('offset', offset),
      })
      .pipe(map((response) => ({ count: response.data?.count ?? 0, data: response.data?.data ?? [] })));
  }
}
