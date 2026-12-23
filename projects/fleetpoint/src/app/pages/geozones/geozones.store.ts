import { apiErrorText } from '@iotility/shared-ui';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, catchError, forkJoin, map, of } from 'rxjs';
import {
  GEOZONE_STATUS, GeozoneApiRecord, GeozoneStatistics, GeozonesApiService,
} from '../../shared/services/geozones-api.service';
import { FeedbackDialogBridgeService } from '../../shared/services/feedback-dialog-bridge.service';
import { GeozoneActivity, GeozoneRecord, toGeozoneActivity, toGeozoneRecord } from './geozones.data';

const RECENT_ACTIVITY_LIMIT = 5;

/** Geo-zones and their statistics mapped for the page; shared by the header and every tab. */
@Injectable({ providedIn: 'root' })
export class GeozonesStore {
  private readonly api = inject(GeozonesApiService);
  private readonly feedback = inject(FeedbackDialogBridgeService);

  readonly loaded = this.api.loaded;
  readonly today = signal<GeozoneStatistics | null>(null);
  readonly week = signal<GeozoneStatistics | null>(null);
  /** False until the first statistics response. */
  readonly statsLoaded = signal(false);
  /** The zone the form is editing; null when it isn't open for an edit. */
  readonly editing = signal<GeozoneApiRecord | null>(null);
  readonly zones = computed(() => {
    const today = new Map(this.today()?.zones.map((zone) => [zone.id, zone]));
    const week = new Map(this.week()?.zones.map((zone) => [zone.id, zone]));
    return this.api.zones().map((zone) => toGeozoneRecord(zone, today.get(zone.id), week.get(zone.id)));
  });

  refresh(): void {
    this.api.refresh();
    forkJoin({ today: this.api.statistics('today'), week: this.api.statistics('week') }).subscribe(({ today, week }) => {
      this.today.set(today);
      this.week.set(week);
      this.statsLoaded.set(true);
    });
  }

  edit(zone: GeozoneRecord): void {
    this.editing.set(this.api.zones().find((record) => String(record.id) === zone.id) ?? null);
  }

  recentActivity(zoneId: string): Observable<GeozoneActivity[]> {
    return this.api.events(Number(zoneId), RECENT_ACTIVITY_LIMIT).pipe(
      map((events) => events.map(toGeozoneActivity)),
      catchError(() => of([])),
    );
  }

  /** Confirms, deletes the zone and reloads. */
  async remove(zone: GeozoneRecord): Promise<boolean> {
    const confirmed = await this.feedback.open({
      type: 'warning',
      title: 'Delete geozone?',
      message: `${zone.name} will be permanently deleted.`,
      confirmText: 'Delete',
      cancelText: 'Cancel',
      showCancel: true,
    });
    if (!confirmed) return false;
    const failed = (message: string) =>
      void this.feedback.open({ type: 'error', title: 'Unable to delete', message, showCancel: false });
    return new Promise((resolve) =>
      this.api.delete(Number(zone.id)).subscribe({
        next: (response) => {
          if (response.status === GEOZONE_STATUS.deleted) {
            this.refresh();
            resolve(true);
            return;
          }
          if (response.status === GEOZONE_STATUS.notFound) {
            failed(`${zone.name} no longer exists. The list has been refreshed.`);
            this.refresh();
          } else {
            failed(apiErrorText(response, 'The geozone could not be deleted. Please try again.'));
          }
          resolve(false);
        },
        error: (error: unknown) => {
          failed(apiErrorText(error, 'The geozone could not be deleted. Please try again.'));
          resolve(false);
        },
      }),
    );
  }
}
