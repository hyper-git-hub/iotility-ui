import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

/**
 * Footer for long lists: "Showing 30 of 1,284" and a button for the next page. Lists render in
 * pages so a thousand rows never land in the DOM at once, and nothing is cut off silently.
 */
@Component({
  selector: 'ts-list-foot',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ts-list-foot' },
  template: `
    <span class="tabular-nums">{{ summary() }}</span>
    @if (remaining() > 0) {
      <button type="button" class="ts-btn ts-btn-secondary ts-btn-sm" (click)="more.emit()">Show {{ next() }} more</button>
    }
  `,
})
export class ListFoot {
  readonly shown = input.required<number>();
  readonly total = input.required<number>();
  readonly step = input(30);
  readonly more = output<void>();

  protected readonly remaining = computed(() => Math.max(0, this.total() - this.shown()));
  protected readonly next = computed(() => Math.min(this.step(), this.remaining()).toLocaleString());
  protected readonly summary = computed(() =>
    this.remaining() > 0 ? `Showing ${this.shown().toLocaleString()} of ${this.total().toLocaleString()}` : `${this.total().toLocaleString()} shown`,
  );
}
