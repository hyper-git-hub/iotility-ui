import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * A checkmark that draws itself: the ring sweeps round, then the tick strokes in. For moments that
 * confirm something is done or fine ("All clear", "Everything in place", a swipe that will resolve).
 * Draws when it appears; bind `drawn` to draw (and undraw) it on demand. Static with reduced motion.
 */
@Component({
  selector: 'ts-check',
  template: `
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <circle class="ring" cx="24" cy="24" r="21" pathLength="1" />
      <path class="tick" d="M14.5 24.5 21 31l12.5-13" pathLength="1" />
    </svg>
  `,
  styles: `
    :host {
      --check-color: var(--color-success);
      display: inline-grid;
      width: 2.5rem;
      height: 2.5rem;
      color: var(--check-color);
    }
    svg { width: 100%; height: 100%; overflow: visible; }
    circle, path {
      fill: none;
      stroke: currentColor;
      stroke-linecap: round;
      stroke-linejoin: round;
      stroke-dasharray: 1;
    }
    .ring { stroke-width: 2.5; opacity: 0.35; transform: rotate(-90deg); transform-origin: center; }
    .tick { stroke-width: 3.5; }
    /* Drawn: the ring first, the tick as it closes; undrawn: both retract. */
    .ring { stroke-dashoffset: 1; transition: stroke-dashoffset 520ms cubic-bezier(0.65, 0, 0.35, 1); }
    .tick { stroke-dashoffset: 1; transition: stroke-dashoffset 360ms cubic-bezier(0.23, 1, 0.32, 1) 300ms; }
    :host(.drawn) .ring, :host(.drawn) .tick { stroke-dashoffset: 0; }
    :host(.drawn) svg { animation: check-settle 520ms 520ms cubic-bezier(0.34, 1.36, 0.64, 1) backwards; }
    @keyframes check-settle { from { scale: 0.92; } }
    @starting-style {
      :host(.drawn) .ring, :host(.drawn) .tick { stroke-dashoffset: 1; }
    }
    @media (prefers-reduced-motion: reduce) {
      .ring, .tick { transition: none; }
      :host(.drawn) svg { animation: none; }
    }
  `,
  host: { '[class.drawn]': 'drawn()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TsCheck {
  readonly drawn = input(true);
}
