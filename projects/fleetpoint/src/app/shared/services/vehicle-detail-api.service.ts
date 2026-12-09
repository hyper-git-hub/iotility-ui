import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiResponse, withoutEmptyCards } from './fleet-dashboard-api.service';

export interface VehicleDetailRecord {
  [key: string]: unknown;
  id: number; name: string; registration: string; make: string; model: string; year: string;
  image: string | null; vehicle_type_image: string | null; status: number; online_status: boolean;
  speed: number | null; latitude: string | number | null; longitude: string | number | null;
  location: string | null; updated_time: string | null; updated_at: string | null;
  heavy_equipment: Record<string, unknown> | null;
  fleet_name: string | null; device_id: string | null; ignition_status: boolean; last_volume: unknown;
  km_per_day: number | null; vehicle_driver_name: string | null; total_distance_traveled: number | null;
  total_violations: number | null; next_maintenance: unknown;
}

export interface VehicleMetric { code: string; data: string | number | null; name: string; }

/** One point of GET fleet/vehicle/speed-trend: ISO 8601 UTC time and km/h, oldest first. */
export interface SpeedTrendPoint { timestamp: string; speed: number; }

@Injectable({ providedIn: 'root' })
export class VehicleDetailApiService {
  private readonly fleetApi = `${environment.fleetBaseUrl}/api`;
  private readonly gateway = environment.apiBaseUrl;

  constructor(private readonly http: HttpClient) {}

  getVehicle(id: string): Observable<ApiResponse<{ count: number; data: VehicleDetailRecord[] }>> {
    const params = new HttpParams().set('limit', 10).set('offset', 0).set('id', id).set('page_category', 'vehicle_detail_page');
    return this.http.get<ApiResponse<{ count: number; data: VehicleDetailRecord[] }>>(`${this.fleetApi}/fleet/vehicle`, { params });
  }

  /** The vehicle's speed over the last `minutes` (default 15), oldest first; the HUD's trend starts from it. */
  getSpeedTrend(id: string | number, minutes = 15): Observable<ApiResponse<{ count: number; data: SpeedTrendPoint[] }>> {
    const params = new HttpParams().set('vehicle_id', id).set('minutes', minutes);
    return this.http.get<ApiResponse<{ count: number; data: SpeedTrendPoint[] }>>(`${this.fleetApi}/fleet/vehicle/speed-trend`, { params });
  }

  getMetrics(id: string): Observable<ApiResponse<VehicleMetric[]>> {
    const params = new HttpParams().set('dashboard_id', 'VD').set('date', 'all').set('vehicle_id', id);
    return this.http
      .get<ApiResponse<(VehicleMetric | null)[]>>(`${this.fleetApi}/dashboard/cards`, { params })
      .pipe(withoutEmptyCards<VehicleMetric>());
  }

  getViolations(id: string): Observable<ApiResponse<unknown>> {
    const params = new HttpParams().set('offset', 0).set('limit', 10).set('days', 1000).set('vehicle_id', id);
    return this.http.get<ApiResponse<unknown>>(`${this.fleetApi}/common/violation`, { params });
  }

  getMaintenance(id: string): Observable<ApiResponse<unknown>> {
    const end = new Date(); const start = new Date(end); start.setDate(start.getDate() - 14);
    const format = (date: Date) => date.toISOString().slice(0, 19).replace('T', ' ');
    const params = new HttpParams().set('limit', 10).set('offset', 0).set('vehicle_id', id).set('start_date', format(start)).set('end_date', format(end));
    return this.http.get<ApiResponse<unknown>>(`${environment.maintenanceBaseUrl}/api/maintenance`, { params });
  }

  /**
   * The in-progress job of the driver allocated to this vehicle (fms-driver), shaped like a jobs
   * list row; `data` is `{}` when there is none.
   */
  getActiveJob(id: string): Observable<ApiResponse<Record<string, unknown>>> {
    return this.http.get<ApiResponse<Record<string, unknown>>>(`${environment.driverBaseUrl}/jobs/active-job-summary`, { params: { vehicle_id: id } });
  }

  getLastJob(id: string): Observable<ApiResponse<unknown>> {
    return this.http.get<ApiResponse<unknown>>(`${environment.driverBaseUrl}/jobs/last-job-summary`, { params: { vehicle_id: id } });
  }

  getMapTrail(id: string, startDatetime: string, endDatetime: string): Observable<ApiResponse<any>> {
    const params = new HttpParams()
      .set('vehicle_id', id)
      .set('start_datetime', startDatetime)
      .set('end_datetime', endDatetime)
      .set('ignition', 'true');
    return this.http.get<ApiResponse<any>>(`${this.fleetApi}/playback/map-trail`, { params });
  }

  getStops(id: string, startDatetime: string, endDatetime: string): Observable<ApiResponse<any>> {
    const params = new HttpParams()
      .set('vehicle_id', id)
      .set('start_datetime', startDatetime)
      .set('end_datetime', endDatetime)
      .set('duration', '4');
    return this.http.get<ApiResponse<any>>(`${this.fleetApi}/playback/stops`, { params });
  }

  getFillups(id: string, startDatetime: string, endDatetime: string): Observable<ApiResponse<any>> {
    const params = new HttpParams()
      .set('truck_id', id)
      .set('start_datetime', startDatetime)
      .set('end_datetime', endDatetime);
    return this.http.get<ApiResponse<any>>(`${environment.fleetBaseUrl}/iof/get_fillups`, { params });
  }

  getMileage(id: string, year?: string, month?: string): Observable<ApiResponse<any>> {
    let params = new HttpParams().set('vehicle_id', id);
    if (year) params = params.set('year', year);
    if (month) params = params.set('month', month);
    return this.http.get<ApiResponse<any>>(`${this.fleetApi}/fleet/mileage`, { params });
  }

  getSnapshot(id: string, timestamp: string): Observable<ApiResponse<any>> {
    const params = new HttpParams()
      .set('vehicle_id', id)
      .set('timestamp', timestamp);
    return this.http.get<ApiResponse<any>>(`${this.fleetApi}/fleet/snapshot`, { params });
  }
}
