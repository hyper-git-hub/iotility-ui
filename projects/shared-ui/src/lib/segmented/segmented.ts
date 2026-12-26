import { Component, input, model } from '@angular/core';
import { TabIndicator } from '../tab-indicator/tab-indicator';

export interface SegmentOption<T extends string = string> {
  readonly id: T;
  readonly label: string;
  /** Optional SVG path drawn before the label: a 24 × 24 stroke icon by default. */
  readonly icon?: string;
  /** The icon is a filled 256 × 256 path (e.g. Phosphor) instead. */
  readonly iconFilled?: boolean;
}

/**
 * Segmented control: one surface, a thumb that glides to the chosen option (the shared tab
 * indicator in its pill form). For small, mutually exclusive views — period, layer, list/plan.
 */
@Component({
  selector: 'ui-segmented',
  imports: [TabIndicator],
  template: `
    <div
      class="ui-seg"
      role="radiogroup"
      [attr.aria-label]="label()"
      [class.small]="size() === 'sm'"
      sharedTabIndicator
      tabIndicatorVariant="pill"
    >
      @for (option of options(); track option.id) {
        <button
          type="button"
          role="radio"
          [class.active]="value() === option.id"
          [attr.aria-checked]="value() === option.id"
          (click)="value.set(option.id)"
        >
          @if (option.icon) {
            <svg [attr.viewBox]="option.iconFilled ? '0 0 256 256' : '0 0 24 24'" [class.filled]="option.iconFilled" aria-hidden="true"><path [attr.d]="option.icon" /></svg>
          }
          <span>{{ option.label }}</span>
        </button>
      }
    </div>
  `,
  styleUrl: './segmented.css',
})
export class Segmented {
  readonly options = input.required<readonly SegmentOption[]>();
  readonly value = model.required<string>();
  readonly label = input('Options');
  readonly size = input<'md' | 'sm'>('md');
}
