import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { CountUp, Skeleton } from '@iotility/shared-ui';

/** One live headline number on a vertical's card. */
export interface PulseFigure {
  readonly label: string;
  /** Formatted value ("3,303"); counted up from its previous value. */
  readonly value: string;
  readonly note: string;
  /** `warn` colours the note; `danger` colours the value and the note. */
  readonly tone?: 'warn' | 'danger';
}

/**
 * A vertical's three live figures on hairlines. With no figures yet it draws skeletons in the same
 * boxes, so the card keeps its height while the vertical's store loads.
 */
@Component({
  selector: 'app-pulse-figures',
  imports: [CountUp, Skeleton],
  template: `
    @if (figures(); as list) {
      <dl class="pulse">
        @for (figure of list; track figure.label) {
          <div class="pulse-fig">
            <dt>{{ figure.label }}</dt>
            <dd [class.danger]="figure.tone === 'danger'" [uiCountUp]="figure.value"></dd>
            <p [class.warn]="figure.tone === 'warn'" [class.danger]="figure.tone === 'danger'">
              {{ figure.note }}
            </p>
          </div>
        }
      </dl>
    } @else {
      <div class="pulse" aria-hidden="true">
        @for (slot of slots; track slot) {
          <div class="pulse-fig">
            <div class="pulse-line pulse-line-label"><ui-skeleton width="4.5rem" height="0.625rem" /></div>
            <div class="pulse-line pulse-line-value"><ui-skeleton width="3.5rem" height="1.375rem" /></div>
            <div class="pulse-line pulse-line-note"><ui-skeleton width="6rem" height="0.625rem" /></div>
          </div>
        }
      </div>
    }
  `,
  styleUrl: './pulse-figures.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PulseFigures {
  readonly figures = input<readonly PulseFigure[] | null>(null);
  protected readonly slots = [0, 1, 2];
}
