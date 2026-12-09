import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DateTimePicker, Skeleton } from '@iotility/shared-ui';
import { Modal } from '../../../shared/modal/modal';
import { FeedbackDialogBridgeService } from '../../../shared/services/feedback-dialog-bridge.service';
import { FormFlowService } from '../../../shared/services/form-flow.service';
import { ROUTE_OK, RouteRunDetail, RoutesApiService, RunStopStatus, routeErrorText } from '../../../shared/services/routes-api.service';
import { NOT_AVAILABLE, dispatchLabel, formatDateTime, percent, runStatus, toPickerValue, toUtcDateTime } from '../routes.data';

/** Statuses of a run that hasn't finished: its description and end time can still change. */
const OPEN_STATUSES = new Set(['Scheduled', 'En Route', 'Delayed', 'On Time']);

/** One run (GET /api/route/allocation?id=): its stops, an edit of description and end time, and cancelling a scheduled run. */
@Component({ selector: 'app-run-detail', imports: [DateTimePicker, Modal, Skeleton], templateUrl: './run-detail.html', styleUrl: './run-detail.css' })
export class RunDetail {
  readonly runId = input<number | null>(null);
  readonly closed = output<void>();
  /** The run was edited or cancelled. */
  readonly changed = output<void>();
  private readonly api = inject(RoutesApiService);
  private readonly feedback = inject(FeedbackDialogBridgeService);
  private readonly flow = inject(FormFlowService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly modal = viewChild.required(Modal);
  protected readonly run = signal<RouteRunDetail | null>(null);
  protected readonly description = signal('');
  protected readonly end = signal('');
  protected readonly status = computed(() => { const run = this.run(); return run ? runStatus(run) : null; });
  protected readonly editable = computed(() => OPEN_STATUSES.has(this.status() ?? ''));
  protected readonly cancellable = computed(() => this.status() === 'Scheduled');
  protected readonly facts = computed(() => {
    const run = this.run();
    if (!run) return [];
    return [
      { label: 'Status', value: this.status() ?? NOT_AVAILABLE },
      { label: 'Vehicle', value: run.vehicle_name || NOT_AVAILABLE },
      { label: 'Driver', value: run.driver_name || NOT_AVAILABLE },
      { label: 'Dispatch Mode', value: dispatchLabel(run.dispatch_mode) },
      { label: 'Start', value: formatDateTime(run.start_date) },
      { label: 'End', value: formatDateTime(run.end_date) },
      { label: 'Compliance', value: percent(run.compliance_score) },
      { label: 'Deviations', value: run.deviation_count != null ? String(run.deviation_count) : NOT_AVAILABLE },
    ];
  });
  /**
   * stop_status is keyed "Origin", "Stop 1".. "Destination"; a reached stop reports whether it was on time.
   * It also carries a bare "Updated_at" timestamp, which is not a stop.
   */
  protected readonly stops = computed(() => {
    const run = this.run();
    return Object.entries(run?.stop_status ?? {})
      .filter((entry): entry is [string, RunStopStatus] => !!entry[1] && typeof entry[1] === 'object')
      .map(([key, stop]) => ({
      key,
      name: (stop.name || (key === 'Origin' ? run?.origin_name : key === 'Destination' ? run?.destination_name : null))?.split(',')[0] || key,
      status: (stop?.arrival_status === 'Completed' ? stop.time_status || stop.arrival_status : stop?.arrival_status) || NOT_AVAILABLE,
      time: stop?.arrival_time ? `Arrived ${formatDateTime(stop.arrival_time)}` : stop?.eta ? `ETA ${formatDateTime(stop.eta)}` : '',
    }));
  });
  /** Only what changed is sent: the API refuses an edit with nothing to change. */
  private readonly edits = computed(() => {
    const run = this.run();
    const edits: { description?: string | null; end_date?: string } = {};
    if (!run) return edits;
    if (this.description().trim() !== (run.description ?? '').trim()) edits.description = this.description().trim() || null;
    if (this.end() && this.end() !== (run.end_date ? toPickerValue(run.end_date) : '')) edits.end_date = toUtcDateTime(this.end());
    return edits;
  });
  protected readonly hasEdits = computed(() => Object.keys(this.edits()).length > 0);
  protected readonly startValue = computed(() => { const start = this.run()?.start_date; return start ? toPickerValue(start) : ''; });

  constructor() {
    effect(() => {
      const id = this.runId();
      // The last run stays shown while the modal closes.
      if (id != null) untracked(() => this.load(id));
    });
  }

  protected async save(): Promise<void> {
    const run = this.run();
    if (!run || !this.hasEdits()) return;
    if (this.end() && this.end() <= this.startValue()) {
      void this.feedback.open({ type: 'warning', title: 'Check the end time', message: 'The end date/time must be after the start.', showCancel: false });
      return;
    }
    const response = await this.flow.submit(this.modal(), this.api.updateRun(run.id, this.edits()), {
      loading: 'Saving run...',
      success: { title: 'Run updated', message: `RUN-${run.id} was updated successfully.` },
      failure: { title: 'Unable to update run', message: 'The run could not be updated. Please try again.' },
      ok: (result) => result.status === ROUTE_OK,
    });
    if (response) this.changed.emit();
  }

  protected async cancelRun(): Promise<void> {
    const run = this.run();
    if (!run) return;
    const confirmed = await this.feedback.open({
      type: 'warning',
      title: 'Cancel this run?',
      message: `RUN-${run.id} will be cancelled and its job removed from the driver app. The vehicle and driver become free.`,
      confirmText: 'Cancel run',
      cancelText: 'Keep run',
      showCancel: true,
    });
    if (!confirmed) return;
    const response = await this.flow.submit(this.modal(), this.api.updateRun(run.id, { cancel: true }), {
      loading: 'Cancelling run...',
      success: { title: 'Run cancelled', message: `RUN-${run.id} was cancelled.` },
      failure: { title: 'Unable to cancel run', message: 'The run could not be cancelled. Please try again.' },
      ok: (result) => result.status === ROUTE_OK,
    });
    if (response) this.changed.emit();
  }

  protected async close(): Promise<void> {
    if (!(await this.flow.close(this.modal(), this.hasEdits()))) return;
    this.closed.emit();
  }

  private load(id: number): void {
    this.run.set(null);
    this.api.getRun(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (run) => {
        this.run.set(run);
        this.description.set(run.description ?? '');
        this.end.set(run.end_date ? toPickerValue(run.end_date) : '');
      },
      error: (error: unknown) => {
        void this.feedback.open({ type: 'error', title: 'Unable to open run', message: routeErrorText(error) ?? 'The run could not be loaded.', showCancel: false });
        this.closed.emit();
      },
    });
  }
}
