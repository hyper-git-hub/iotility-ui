import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';

/** One printed character: a rolling digit column, or fixed text (prefix, separator, unit). */
interface OdometerCell {
  /** Place counted from the right, so the units column keeps its element when the width changes. */
  readonly key: string;
  readonly digit: number | null;
  readonly char: string;
  readonly place: number;
}

const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/**
 * A figure that rolls each digit into place like a mechanical counter, instead of jumping or counting
 * through every value. Digits are matched by place from the right, so 98 → 102 rolls the units and
 * tens and slides a new hundreds column in. Text that isn't a number ("—", "12:40") is shown as-is.
 * Screen readers get the plain value; the columns are decoration. With reduced motion the value
 * changes at once.
 *
 * Marks the host with `data-trend="up|down"` for a moment after a live change, like `uiCountUp`,
 * so a card can flash the change.
 */
@Component({
  selector: 'ui-odometer',
  template: `
    <span class="odo-sr">{{ text() }}</span>
    <span class="odo" aria-hidden="true">
      @for (cell of cells(); track cell.key) {
        @if (cell.digit === null) {
          <span class="odo-fixed">{{ cell.char }}</span>
        } @else {
          <span class="odo-col" animate.enter="odo-col-in" [style.--place]="cell.place">
            <span class="odo-strip" [style.--digit]="rolled() ? cell.digit : 0">
              @for (digit of digits; track digit) {
                <span>{{ digit }}</span>
              }
            </span>
          </span>
        }
      }
    </span>
  `,
  styles: `
    :host { display: inline-flex; max-width: 100%; }
    .odo-sr {
      position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden;
      clip-path: inset(50%); white-space: nowrap;
    }
    .odo { display: inline-flex; align-items: flex-start; }
    .odo-fixed { white-space: pre; }
    .odo-col {
      display: inline-block;
      height: 1lh;
      overflow: hidden;
      /* Soft top and bottom edges, so digits roll in and out of a slot instead of being cut off. */
      mask-image: linear-gradient(transparent, #000 14%, #000 86%, transparent);
    }
    .odo-strip {
      display: flex;
      flex-direction: column;
      transform: translateY(calc(var(--digit, 0) * -10%));
      transition: transform 900ms cubic-bezier(0.22, 1, 0.36, 1);
      /* Right to left: the units settle first, larger places follow a beat later. */
      transition-delay: calc(var(--place, 0) * 45ms);
      font-variant-numeric: tabular-nums;
    }
    .odo-strip > span { display: block; height: 1lh; text-align: center; }
    .odo-col-in { animation: odo-col-in 420ms cubic-bezier(0.22, 1, 0.36, 1) backwards; }
    @keyframes odo-col-in {
      from { opacity: 0; transform: translateY(-35%); }
    }
    @media (prefers-reduced-motion: reduce) {
      .odo-strip { transition: none; }
      .odo-col-in { animation: none; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Odometer {
  readonly value = input.required<string | number | null | undefined>();

  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  protected readonly digits = DIGITS;
  /** False for the first frame, so the first value rolls up from zero rather than appearing. */
  protected readonly rolled = signal(false);

  protected readonly text = computed(() => {
    const value = this.value();
    if (typeof value === 'number') return Number.isFinite(value) ? value.toLocaleString('en-US') : '';
    return String(value ?? '');
  });

  protected readonly cells = computed<OdometerCell[]>(() => {
    const text = this.text();
    // A value with no digit, or with letters between digits (a time, an id), doesn't roll.
    const rolls = /\d/.test(text) && /^[^\d]*[\d.,\s]*[^\d]*$/.test(text);
    const chars = [...text];
    let place = 0;
    return chars
      .map((char, index) => {
        const fromRight = chars.length - 1 - index;
        const digit = rolls && char >= '0' && char <= '9' ? Number(char) : null;
        return { char, digit, fromRight };
      })
      .reverse()
      .map(({ char, digit, fromRight }) => ({
        key: digit === null ? `t${fromRight}:${char}` : `d${place}`,
        digit,
        char,
        place: digit === null ? 0 : place++,
      }))
      .reverse();
  });

  private previous: number | null = null;
  private trendTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    afterNextRender(() => requestAnimationFrame(() => this.rolled.set(true)));
    effect(() => {
      const number = Number(this.text().replace(/[^\d.-]/g, ''));
      untracked(() => this.flagTrend(Number.isFinite(number) && /\d/.test(this.text()) ? number : null));
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.trendTimer));
  }

  private flagTrend(next: number | null): void {
    const previous = this.previous;
    this.previous = next;
    if (previous === null || next === null || previous === next) return;
    clearTimeout(this.trendTimer);
    this.host.dataset['trend'] = next > previous ? 'up' : 'down';
    this.trendTimer = setTimeout(() => delete this.host.dataset['trend'], 1200);
  }
}
