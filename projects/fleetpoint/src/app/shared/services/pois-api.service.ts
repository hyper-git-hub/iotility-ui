import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, OperatorFunction, catchError, map, shareReplay, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiResponse } from './fleet-dashboard-api.service';

const POI_API = `${environment.fleetBaseUrl}/api/poi`;

/** fms-fleet POI status codes; anything else on a read is a failure. */
export const POI_STATUS = { ok: 1000, created: 971, updated: 972, deleted: 973, notFound: 974 } as const;

export type PoiAssignmentType = 'all' | 'fleet' | 'vehicle';
export type PoiStatisticsPeriod = 'today' | 'week' | 'month';

/** A point `{ lat, lng }` or a polygon ring; either may arrive as a JSON string. */
export type PoiTerritory = string | { lat: number; lng: number } | { lat: number; lng: number }[] | null;

/** GET fms-fleet/api/poi row. */
export interface PoiApiRecord {
  id: number;
  name: string | null;
  type: number | null;
  type_code: string | null;
  type_name?: string | null;
  /** Returned as text ("150.0"); null for a polygon POI. */
  radius: number | string | null;
  territory: PoiTerritory;
  address: string | null;
  contact: string | null;
  phone: string | null;
  notes: string | null;
  assignment_type: PoiAssignmentType | null;
  fleet_id: number | null;
  vehicle: number[] | null;
  /** Active vehicles only. */
  assigned_trucks_count: number | null;
  alert_on_entry: boolean | null;
  alert_on_exit: boolean | null;
  /** Minutes. */
  max_dwell: number | null;
  /** Linked geozone id; visits are only tracked through it. */
  geo_zone: number | null;
  /** 1 active, 2 inactive. */
  status: number | null;
  created_at?: string | null;
}

/** POST/PATCH body. `vehicle` is only sent for a vehicle assignment, so a PATCH leaves the list alone otherwise. */
export interface PoiPayload {
  name: string;
  /** Omitted when editing a system (zone/route) POI, whose type cannot change. */
  type_code?: string;
  /** Required on create; on edit only sent when moved, so a polygon POI keeps its shape. */
  territory?: { lat: number; lng: number };
  radius?: number;
  address: string;
  contact: string;
  phone: string;
  notes: string;
  max_dwell: number | null;
  alert_on_entry: boolean;
  alert_on_exit: boolean;
  assignment_type: PoiAssignmentType;
  fleet_id: number | null;
  vehicle?: number[];
}

export interface PoiListQuery {
  search?: string;
  /** A type code; the API also accepts ids and comma-separated lists. */
  poiType?: string;
  limit?: number;
  offset?: number;
}

export interface PoiTypeOption {
  id: number;
  code: string;
  name: string;
  /** False for the system types (zone, route), which can be shown but not chosen. */
  selectable: boolean;
}

export interface PoiStatisticsRow {
  id: number;
  name: string;
  type_code: string;
  has_zone: boolean;
  visits: number;
  avg_dwell_minutes: number | null;
  sla_breaches: number;
  vehicles_inside: number;
  exclusion_violations: number;
  active_alerts: number;
}

export interface PoiStatistics {
  summary: {
    total_pois: number;
    pois_with_zone: number;
    pois_without_zone: number;
    visits: number;
    avg_dwell_minutes: number | null;
    sla_breaches: number;
    exclusion_violations: number;
    active_alerts: number;
    vehicles_inside: number;
  };
  by_type: { type_code: string; name: string; count: number }[];
  pois: PoiStatisticsRow[];
}

export interface PoiVisitRecord {
  id: number;
  poi_id: number;
  vehicle: number;
  vehicle_name: string | null;
  driver_name: string | null;
  /** ISO 8601 UTC. */
  entry_time: string;
  /** Null while the vehicle is inside or when no exit was recorded. */
  exit_time: string | null;
  /** Counts up to now while inside; null when the exit is unknown. */
  dwell_minutes: number | null;
  status: 'completed' | 'inside' | 'unknown';
  sla_breach: boolean;
}

export interface PoiPage<T> {
  count: number;
  data: T[];
}

/** The territory's points: one for a marker POI, the ring for a polygon POI. */
export function territoryPoints(value: PoiTerritory): { lat: number; lng: number }[] {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value); } catch { return []; }
  }
  const list = (Array.isArray(parsed) ? parsed : [parsed]) as ({ lat?: unknown; lng?: unknown } | null)[];
  return list
    .map((point) => ({ lat: Number(point?.lat), lng: Number(point?.lng) }))
    .filter(({ lat, lng }) => Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng));
}

/** Where the POI's pin goes: the marker itself, or the polygon's average point. */
export function territoryCentre(value: PoiTerritory): { lat: number; lng: number } | null {
  const points = territoryPoints(value);
  if (!points.length) return null;
  const sum = points.reduce((total, point) => ({ lat: total.lat + point.lat, lng: total.lng + point.lng }), { lat: 0, lng: 0 });
  return { lat: sum.lat / points.length, lng: sum.lng / points.length };
}

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Unwraps a read, failing on any status other than 1000 (some failures come back as HTTP 200). */
function readData<T>(): OperatorFunction<ApiResponse<T>, T> {
  return map((response) => {
    if (response?.status !== POI_STATUS.ok) throw response;
    return response.data;
  });
}

@Injectable({ providedIn: 'root' })
export class PoisApiService {
  private readonly http = inject(HttpClient);
  private types$?: Observable<PoiTypeOption[]>;

  /** Bumped after a create/edit/delete so the page reloads. */
  readonly version = signal(0);

  changed(): void {
    this.version.update((value) => value + 1);
  }

  /** Filtered and searched on the server, newest first. */
  list({ search, poiType, limit = 1000, offset = 0 }: PoiListQuery = {}): Observable<PoiPage<PoiApiRecord>> {
    let params = new HttpParams()
      .set('limit', limit)
      .set('offset', offset)
      .set('order_by', 'created_at')
      .set('order', 'desc');
    if (search) params = params.set('search', search);
    if (poiType) params = params.set('poi_type', poiType);
    return this.http.get<ApiResponse<PoiPage<PoiApiRecord>>>(POI_API, { params }).pipe(readData());
  }

  /** Every POI type; cached, and retried on the next call if it failed. */
  types(): Observable<PoiTypeOption[]> {
    return (this.types$ ??= this.http.get<ApiResponse<PoiPage<PoiTypeOption>>>(`${POI_API}/types`).pipe(
      readData(),
      map((page) => page?.data ?? []),
      catchError((error) => {
        this.types$ = undefined;
        return throwError(() => error);
      }),
      shareReplay(1),
    ));
  }

  statistics(period: PoiStatisticsPeriod): Observable<PoiStatistics> {
    const params = new HttpParams().set('filter_by', period).set('time_zone', timeZone());
    return this.http.get<ApiResponse<PoiStatistics>>(`${POI_API}/statistics`, { params }).pipe(readData());
  }

  /** Newest first. Only POIs with a linked geozone have visits. */
  visits(poiId: number, period: PoiStatisticsPeriod, limit = 20, offset = 0): Observable<PoiPage<PoiVisitRecord>> {
    const params = new HttpParams()
      .set('poi_id', poiId)
      .set('filter_by', period)
      .set('time_zone', timeZone())
      .set('limit', limit)
      .set('offset', offset);
    return this.http.get<ApiResponse<PoiPage<PoiVisitRecord>>>(`${POI_API}/visits`, { params }).pipe(readData());
  }

  create(payload: PoiPayload): Observable<ApiResponse<PoiApiRecord>> {
    return this.http.post<ApiResponse<PoiApiRecord>>(POI_API, payload);
  }

  update(id: number, payload: PoiPayload): Observable<ApiResponse<PoiApiRecord>> {
    return this.http.patch<ApiResponse<PoiApiRecord>>(POI_API, payload, { params: new HttpParams().set('id', id) });
  }

  delete(id: number): Observable<ApiResponse<unknown>> {
    return this.http.delete<ApiResponse<unknown>>(POI_API, { params: new HttpParams().set('id', id) });
  }
}
