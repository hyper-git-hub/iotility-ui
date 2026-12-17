import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, catchError, forkJoin, map, of, switchMap } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ApiResponse } from './fleet-dashboard-api.service';
import { ReviewStatus, ViolationRecord, ViolationsApiService } from './violations-api.service';

type ListResponse<T> = ApiResponse<{ count: number; data: T[] }>;

/** The AI camera violation types hypernym-fms-fe's DashCam playback and AI report list. */
export const DASHCAM_VIOLATION_TYPES = '70,71,72,73,74,75,76,77,79,80,81,82';

/** Where hypernym-fms-fe loads an event's evidence clip or snapshot from. */
export const DASHCAM_MEDIA_URL = 'https://sahnproduk.blob.core.windows.net/dashcam/tailgating/';

/** GET fms-fleet/api/fleet/available_dashcam_devices row. */
export interface DashcamDeviceRecord {
  vehicle_id: number;
  /** Vehicle registration. */
  name: string | null;
  device_id: string | null;
  device_type: string | null;
  notifications?: number | null;
  // Live fields added by the violations push (hand-off #11). Optional until every server has them.
  online?: boolean | null;
  last_seen?: string | null;
  driver_name?: string | null;
  channels?: { id: number | string; name: string }[] | null;
  /** Last fix; some builds send these flat on the row instead. */
  position?: { latitude?: number | string | null; longitude?: number | string | null; speed?: number | string | null; location?: string | null } | null;
  speed?: number | string | null;
  location?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
}

/** GET fms-fleet/api/common/violation row (the fields the FMS DashCam pages read). */
export interface DashcamViolationRecord extends Partial<Pick<ViolationRecord,
  'severity' | 'category' | 'source' | 'review_status' | 'review_note' | 'reviewed_by' | 'reviewed_at' |
  'fine_amount' | 'fine_status' | 'currency' | 'score_impact' | 'fleet_name' | 'job_name' | 'route_name' | 'route' | 'media' |
  'latitude' | 'longitude'>> {
  id: number;
  vehicle: number | null;
  vehicle_name: string | null;
  driver_name: string | null;
  violation_type: string | null;
  violation_name: string | null;
  device_id: string | null;
  speed: string | number | null;
  location: string | null;
  description: string | null;
  /** UTC ISO time. */
  event_generation_time: string | null;
  file_name: string | null;
}

/**
 * fms-fleet DashCam endpoints, same flow as hypernym-fms-fe's dashcam livestream, playback and AI report.
 * Devices and events are loaded once and shared by the header and every DashCam tab.
 */
@Injectable({ providedIn: 'root' })
export class DashcamApiService {
  private readonly http = inject(HttpClient);
  private readonly violationsApi = inject(ViolationsApiService);
  private readonly timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  readonly devices = signal<DashcamDeviceRecord[]>([]);
  readonly events = signal<DashcamViolationRecord[]>([]);
  /** False until the first load finishes. */
  readonly loaded = signal(false);

  refresh(): void {
    forkJoin({
      devices: this.http
        .get<ListResponse<DashcamDeviceRecord>>(`${environment.fleetBaseUrl}/api/fleet/available_dashcam_devices`, {
          params: new HttpParams().set('time_zone', this.timeZone),
        })
        .pipe(
          map((response) => response.data?.data ?? []),
          catchError(() => of([])),
        ),
      events: this.loadEvents(),
    }).subscribe(({ devices, events }) => {
      this.devices.set(devices);
      this.events.set(events);
      this.loaded.set(true);
    });
  }

  /** Applies a saved review to the loaded rows, so the header, queue and every tab update without a reload. */
  markReviewed(ids: (number | string)[], status: ReviewStatus, note: string): void {
    const saved = new Set(ids.map(Number));
    const now = new Date().toISOString();
    this.events.update((rows) =>
      rows.map((row) =>
        saved.has(Number(row.id))
          ? { ...row, review_status: status, review_note: note || row.review_note, reviewed_at: now }
          : row,
      ),
    );
  }

  /**
   * Servers with the violation types route (#8) filter by source, so ask for source=dashcam there, and
   * also pass the catalog's DashCam type ids so a server that ignores source still returns only those.
   * Without the catalog, or when that request fails, fall back to the AI camera type ids.
   */
  private loadEvents(): Observable<DashcamViolationRecord[]> {
    const byTypeIds = this.eventsRequest(new HttpParams().set('violation_type', DASHCAM_VIOLATION_TYPES)).pipe(
      catchError(() => of([])),
    );
    return this.violationsApi.getTypes().pipe(
      switchMap((catalog) => {
        const ids = catalog.types.filter((type) => type.source === 'dashcam' && type.id).map((type) => type.id);
        let params = new HttpParams().set('source', 'dashcam');
        if (ids.length) params = params.set('violation_type', ids.join(','));
        return this.eventsRequest(params);
      }),
      catchError(() => byTypeIds),
    );
  }

  private eventsRequest(filter: HttpParams): Observable<DashcamViolationRecord[]> {
    const params = filter.set('time_zone', this.timeZone).set('limit', 1000).set('offset', 0);
    return this.http
      .get<ListResponse<DashcamViolationRecord>>(`${environment.fleetBaseUrl}/api/common/violation`, { params })
      .pipe(map((response) => response.data?.data ?? []));
  }
}
