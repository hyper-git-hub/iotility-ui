import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TsModal } from '../../../shared/ui/modal/modal';
import { TsIcon } from '../../../shared/ui/icon';
import { SmartBuildingStore } from '../workspace/sb-store';
import { OUTCOME_LABEL } from '../workspace/sb.format';

/**
 * Per-device outcome of one command, as the acceptance check asks: which devices confirmed, which
 * failed, which never answered. Unsuccessful devices can be retried in one step.
 */
@Component({
  selector: 'app-command-results',
  imports: [TsModal, TsIcon],
  template: `
    <ts-modal [open]="!!run()" size="md" labelledBy="cmd-title" (closed)="closed.emit()">
      <div modal-header class="min-w-0">
        <p class="ts-eyebrow">Command results</p>
        <h2 id="cmd-title" class="cr-title">{{ run()?.label }}</h2>
      </div>
      @if (run(); as current) {
        <div class="cr-summary" aria-live="polite">
          <div data-tone="success"><strong>{{ counts().confirmed }}</strong><span>Confirmed</span></div>
          <div data-tone="danger"><strong>{{ counts().failed }}</strong><span>Failed</span></div>
          <div data-tone="warning"><strong>{{ counts().unconfirmed }}</strong><span>Unconfirmed</span></div>
          <div data-tone="muted"><strong>{{ counts().pending }}</strong><span>Waiting</span></div>
        </div>
        <div class="cr-progress" aria-hidden="true"><span [style.transform]="'scaleX(' + counts().done / current.targets.length + ')'"></span></div>
        <ul class="cr-list">
          @for (target of current.targets; track target.deviceId) {
            <li [attr.data-outcome]="target.outcome">
              <span class="cr-icon">
                @switch (target.outcome) {
                  @case ('pending') { <i class="spin"></i> }
                  @case ('confirmed') { <ts-icon name="check" /> }
                  @case ('failed') { <ts-icon name="x" /> }
                  @default { <ts-icon name="wifiOff" /> }
                }
              </span>
              <div class="min-w-0 flex-1">
                <p class="cr-name">{{ target.deviceName }} <small>{{ target.deviceId }}</small></p>
                <p class="cr-sub">{{ target.location }}@if (target.detail) { · {{ target.detail }} }</p>
              </div>
              <span class="cr-chip">{{ label[target.outcome] }}</span>
            </li>
          }
        </ul>
      }
      <div modal-footer class="cr-foot">
        <p class="ts-hint">Unconfirmed devices may still have switched; check them on site.</p>
        <div class="flex gap-2">
          @if (counts().pending === 0 && counts().failed + counts().unconfirmed > 0) {
            <button type="button" class="ts-btn ts-btn-secondary" (click)="retry()"><ts-icon name="history" />Retry {{ counts().failed + counts().unconfirmed }}</button>
          }
          <button type="button" class="ts-btn ts-btn-primary" (click)="closed.emit()">Done</button>
        </div>
      </div>
    </ts-modal>
  `,
  styles: `
    @reference "../../../../styles.css";
    .cr-title { @apply mt-1 truncate text-lg font-bold tracking-tight text-ink dark:text-white; }
    .cr-summary { @apply grid grid-cols-4 gap-2; }
    .cr-summary div {
      @apply flex flex-col gap-0.5 rounded-xl border border-line px-3 py-2.5 dark:border-dark-line;
      --tone: var(--color-muted);
    }
    .cr-summary [data-tone='success'] { --tone: var(--color-success); }
    .cr-summary [data-tone='danger'] { --tone: var(--color-danger); }
    .cr-summary [data-tone='warning'] { --tone: var(--color-warning); }
    .cr-summary strong { @apply text-xl font-bold leading-none; color: var(--tone); font-variant-numeric: tabular-nums; }
    .cr-summary span { @apply text-[11px] text-muted; }
    .cr-progress { @apply mt-3 h-1 overflow-hidden rounded-full bg-line dark:bg-dark-line; }
    .cr-progress span { @apply block h-full origin-left rounded-full bg-brand-600; transition: transform 300ms var(--ease-out); }
    .cr-list { @apply mt-3 flex max-h-[45vh] flex-col divide-y divide-line overflow-y-auto dark:divide-dark-line; }
    .cr-list li { @apply flex items-center gap-3 py-2.5; --tone: var(--color-muted); }
    .cr-list li[data-outcome='confirmed'] { --tone: var(--color-success); }
    .cr-list li[data-outcome='failed'] { --tone: var(--color-danger); }
    .cr-list li[data-outcome='unconfirmed'] { --tone: var(--color-warning); }
    .cr-icon {
      @apply grid size-7 shrink-0 place-items-center rounded-full text-sm;
      color: var(--tone);
      background: color-mix(in srgb, var(--tone) 12%, transparent);
      transition: color 200ms ease, background-color 200ms ease;
    }
    .cr-icon ts-icon { animation: pop 260ms var(--ease-spring) both; }
    @keyframes pop { from { opacity: 0; transform: scale(0.6); } }
    .cr-name { @apply truncate text-[13px] font-medium text-ink dark:text-white; }
    .cr-name small { @apply ml-1 font-mono text-[10px] text-muted; }
    .cr-sub { @apply truncate text-[11px] text-muted; }
    .cr-chip { @apply text-[11px] font-semibold; color: var(--tone); }
    .spin { @apply inline-block size-3 rounded-full border-2 border-current border-t-transparent; animation: spin 700ms linear infinite; }
    @keyframes spin { to { rotate: 360deg; } }
    .cr-foot { @apply flex w-full flex-wrap items-center justify-between gap-3; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CommandResults {
  readonly runId = input<string | null>(null);
  readonly closed = output<void>();
  private readonly store = inject(SmartBuildingStore);
  protected readonly label = OUTCOME_LABEL;

  protected readonly run = computed(() => {
    const id = this.runId();
    return id ? (this.store.commandRuns().find((run) => run.id === id) ?? null) : null;
  });

  protected readonly counts = computed(() => {
    const targets = this.run()?.targets ?? [];
    const count = (outcome: string) => targets.filter((target) => target.outcome === outcome).length;
    const pending = count('pending');
    return { confirmed: count('confirmed'), failed: count('failed'), unconfirmed: count('unconfirmed'), pending, done: targets.length - pending };
  });

  readonly retried = output<string>();

  protected retry(): void {
    const id = this.runId();
    const next = id ? this.store.retryCommand(id) : null;
    if (next) this.retried.emit(next.id);
  }
}
