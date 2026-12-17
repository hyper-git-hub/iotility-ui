import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { DashcamApiService } from '../../shared/services/dashcam-api.service';
import {
  ReviewStatus,
  ViolationScope,
  ViolationSummary,
  ViolationType,
  ViolationsApiService,
} from '../../shared/services/violations-api.service';
import { DashcamEvent, NOT_AVAILABLE, categoryOptions, toDashcamEvent, toDashcamVehicle } from './dashcam.data';

export interface DashcamHeaderCounts {
  total: number | string;
  critical: number | string;
  unreviewed: number | string;
  violations: number | string;
  falsePositiveRate: string;
}

/** DashCam devices, events, type catalog and header counts for the page; shared by the header and every tab. */
@Injectable({ providedIn: 'root' })
export class DashcamStore {
  private readonly api = inject(DashcamApiService);
  private readonly violationsApi = inject(ViolationsApiService);
  private readonly timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  readonly loaded = this.api.loaded;
  /** GET /violation/types (#8); empty while it 404s, so labels and filters use the static lists. */
  readonly types = signal<ViolationType[]>([]);
  /** GET /violation/summary for source=dashcam (#2); null when it fails, so the header derives from events. */
  private readonly summary = signal<ViolationSummary | null>(null);
  /** False until the summary request settles (either way), so header cards don't flip from derived to server values. */
  readonly summarySettled = signal(false);

  readonly events = computed(() =>
    this.api.events().map((record) => toDashcamEvent(record, this.api.devices(), this.types())),
  );
  readonly vehicles = computed(() => this.api.devices().map((device) => toDashcamVehicle(device, this.events())));
  /** Awaiting review: pending, or no review state at all (servers without review_status yet). */
  readonly queue = computed(() => this.events().filter((event) => event.review === null || event.review === 'pending'));
  readonly categoryOptions = computed(() => categoryOptions(this.types(), this.events()));

  /** Server counts when the summary route answers; otherwise derived from the loaded events where they carry the data. */
  readonly header = computed<DashcamHeaderCounts>(() => {
    const events = this.events();
    const summary = this.summary();
    const count = (test: (event: DashcamEvent) => boolean) => events.filter(test).length;
    const hasSeverity = events.some((event) => event.severity !== null);
    const hasReview = events.some((event) => event.review !== null);
    const reviewed = count((event) => event.review !== null && event.review !== 'pending');
    const falsePositives = count((event) => event.review === 'false_positive');
    const serverRate = summary?.falsePositiveRate ?? null;
    return {
      total: summary?.total ?? events.length,
      critical: summary?.critical ?? (hasSeverity ? count((event) => event.severity === 'critical') : NOT_AVAILABLE),
      unreviewed:
        summary?.unreviewed ??
        summary?.pendingReview ??
        (hasReview ? count((event) => event.review === 'pending') : NOT_AVAILABLE),
      // The summary has no confirmed count; the loaded rows do once they carry review_status.
      violations: hasReview ? count((event) => event.review === 'confirmed') : NOT_AVAILABLE,
      falsePositiveRate:
        serverRate !== null
          ? `${Math.round(serverRate * 10) / 10}%`
          : reviewed
            ? `${Math.round((falsePositives / reviewed) * 1000) / 10}%`
            : NOT_AVAILABLE,
    };
  });

  /** The filters every DashCam request to the violation routes sends. */
  scope(): ViolationScope {
    return { time_zone: this.timeZone, source: 'dashcam' };
  }

  refresh(): void {
    this.api.refresh();
    this.violationsApi.getTypes().subscribe({
      next: (catalog) => this.types.set(catalog.types),
      error: () => this.types.set([]),
    });
    this.loadSummary();
  }

  /**
   * Saves a review (#3). Only after the server accepts it are the rows updated (they leave the queue) and
   * the header re-counted; on error nothing changes and the caller shows the reason.
   */
  review(events: DashcamEvent[], status: ReviewStatus, note = ''): Observable<unknown> {
    const ids = events.map((event) => event.recordId);
    return this.violationsApi.review(ids, status, note).pipe(
      tap(() => {
        this.api.markReviewed(ids, status, note);
        this.loadSummary();
      }),
    );
  }

  private loadSummary(): void {
    this.violationsApi.getSummary(this.scope()).subscribe({
      next: (summary) => {
        this.summary.set(summary);
        this.summarySettled.set(true);
      },
      error: () => {
        this.summary.set(null);
        this.summarySettled.set(true);
      },
    });
  }
}
