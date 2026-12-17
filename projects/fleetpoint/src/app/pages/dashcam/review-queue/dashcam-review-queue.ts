import { AnimationCallbackEvent, Component, computed, inject, signal } from '@angular/core';
import { Skeleton, SmoothHeight } from '@iotility/shared-ui';
import { FeedbackDialogBridgeService } from '../../../shared/services/feedback-dialog-bridge.service';
import { ReviewStatus, violationErrorText } from '../../../shared/services/violations-api.service';
import {
  DashcamEvent,
  NOT_AVAILABLE,
  SEVERITY_TONES,
  categoryLabel,
  footageCameras,
  footageUrl,
  severityLabel,
} from '../dashcam.data';
import { DashcamStore } from '../dashcam.store';
import { DashcamVideoTile } from '../video-tile/video-tile';

const ACTION_TITLES: Record<ReviewStatus, string> = {
  pending: 'Review',
  acknowledged: 'Acknowledge',
  confirmed: 'Raise Violation',
  false_positive: 'False Positive',
};

function without<T>(map: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const next = { ...map };
  delete next[key];
  return next;
}

@Component({
  selector: 'app-dashcam-review-queue',
  imports: [DashcamVideoTile, Skeleton, SmoothHeight],
  templateUrl: './dashcam-review-queue.html',
  styleUrl: './dashcam-review-queue.css',
})
export class DashcamReviewQueue {
  private readonly store = inject(DashcamStore);
  private readonly feedback = inject(FeedbackDialogBridgeService);
  protected readonly loaded = this.store.loaded;
  protected readonly notAvailable = NOT_AVAILABLE;
  protected readonly categoryLabel = categoryLabel;
  protected readonly severityLabel = severityLabel;
  protected readonly severityTones = SEVERITY_TONES;
  protected readonly footage = footageUrl;
  protected readonly fullFootageCameras = (event: DashcamEvent) => footageCameras(event, ['Front', 'Cabin', 'Rear', 'Side']);
  /** Pending events (or events without a review state yet); a saved review removes the event from here. */
  protected readonly queue = this.store.queue;
  protected readonly expandedId = signal<string | null>(null);
  /** Review note typed per event, sent with whichever action is taken. */
  protected readonly notes = signal<Readonly<Record<string, string | undefined>>>({});
  /** Events whose review is being saved; their buttons are disabled until the server answers. */
  protected readonly saving = signal<ReadonlySet<string>>(new Set());
  /** Action being saved per event, for the button label. */
  private readonly savingAction = signal<Readonly<Record<string, ReviewStatus>>>({});
  protected readonly bulkSaving = signal(false);
  protected readonly busy = computed(() => this.bulkSaving() || this.saving().size > 0);

  protected toggle(event: DashcamEvent): void {
    this.expandedId.update((id) => (id === event.id ? null : event.id));
  }

  protected setNote(event: DashcamEvent, value: string): void {
    this.notes.update((notes) => ({ ...notes, [event.id]: value }));
  }

  protected isSaving(event: DashcamEvent, status?: ReviewStatus): boolean {
    if (this.bulkSaving()) return !status || status === 'acknowledged';
    if (!this.saving().has(event.id)) return false;
    return !status || this.savingAction()[event.id] === status;
  }

  /** Acknowledge, Raise Violation (confirmed) or False Positive: saved via PATCH /violation/review. */
  protected resolve(event: DashcamEvent, status: ReviewStatus): void {
    if (this.bulkSaving() || this.saving().has(event.id)) return;
    const note = (this.notes()[event.id] ?? '').trim();
    this.saving.update((ids) => new Set(ids).add(event.id));
    this.savingAction.update((actions) => ({ ...actions, [event.id]: status }));
    this.store.review([event], status, note).subscribe({
      next: () => {
        this.done(event.id);
        this.notes.update((notes) => without(notes, event.id));
        if (this.expandedId() === event.id) this.expandedId.set(null);
      },
      error: (error: unknown) => {
        this.done(event.id);
        this.showError(ACTION_TITLES[status], error);
      },
    });
  }

  protected async resolveAll(): Promise<void> {
    const events = this.queue();
    if (!events.length || this.busy()) return;
    const confirmed = await this.feedback.open({
      type: 'question',
      title: 'Acknowledge all events?',
      message: `${events.length} DashCam ${events.length === 1 ? 'event' : 'events'} will be marked as acknowledged.`,
      confirmText: 'Acknowledge All',
      cancelText: 'Cancel',
      showCancel: true,
    });
    if (!confirmed) return;
    this.bulkSaving.set(true);
    this.store.review(events, 'acknowledged').subscribe({
      next: () => {
        this.bulkSaving.set(false);
        this.expandedId.set(null);
        void this.feedback.open({
          type: 'success',
          title: 'Events acknowledged',
          message: `${events.length} DashCam ${events.length === 1 ? 'event was' : 'events were'} acknowledged.`,
          confirmText: 'Done',
          showCancel: false,
        });
      },
      error: (error: unknown) => {
        this.bulkSaving.set(false);
        this.showError('Bulk Acknowledge', error);
      },
    });
  }

  private done(id: string): void {
    this.saving.update((ids) => {
      const next = new Set(ids);
      next.delete(id);
      return next;
    });
    this.savingAction.update((actions) => without(actions, id));
  }

  private showError(action: string, error: unknown): void {
    void this.feedback.open({
      type: 'error',
      title: `${action} not saved`,
      message: violationErrorText(error, 'The review could not be saved. Please try again.'),
      confirmText: 'Close',
      showCancel: false,
    });
  }

  /** Resolved item slides out, then its slot (and the list gap) closes so the rest glide up instead of jumping. */
  protected collapseResolved(event: AnimationCallbackEvent): void {
    const item = event.target as HTMLElement;
    const reduceMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const gap = parseFloat(getComputedStyle(item.parentElement ?? item).rowGap) || 0;
    const height = `${item.offsetHeight}px`;
    const away = reduceMotion ? 'none' : 'translateX(24px)';
    item.style.pointerEvents = 'none';
    item
      .animate(
        [
          { opacity: 1, transform: 'none', height, marginBottom: '0px' },
          { opacity: 0, transform: away, height, marginBottom: '0px', offset: 0.45 },
          {
            opacity: 0,
            transform: away,
            height: '0px',
            paddingTop: '0px',
            paddingBottom: '0px',
            borderWidth: '0px',
            marginBottom: `${-gap}px`,
          },
        ],
        { duration: reduceMotion ? 200 : 420, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
      )
      .finished.finally(() => event.animationComplete());
  }
}
