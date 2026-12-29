import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, input, output, signal } from '@angular/core';
import { TsIcon } from '../icon';
import { IconName } from '../icons';
import { TsCheck } from '../check/ts-check';

/** What a swipe does: shown under the row as it slides, done when the row is let go past the mark. */
export interface SwipeAction {
  readonly label: string;
  readonly icon: IconName;
  /** A CSS colour for the panel under the row. */
  readonly tone: string;
  /** Draw a checkmark instead of the icon once the swipe is armed. */
  readonly check?: boolean;
}

export type SwipeSide = 'start' | 'end';

/** Share of the row's width a swipe must pass to arm (or a quick flick). */
const ARM = 0.38;
const FLICK = 0.65;

/**
 * Swipe actions for a list row on touch screens (tablets on the floor): drag the row right for the
 * `start` action, left for the `end` one. The action's panel shows underneath; past the mark it arms
 * (a tick, a little haptic bump), and letting go there does it: the row flies off and `swiped` fires.
 * Short of the mark it springs back. Vertical drags scroll the page as usual, and mice, pens over
 * a desk and keyboards use the row's normal click; this only adds a faster path on touch.
 */
@Component({
  selector: 'ts-swipe-row',
  imports: [TsIcon, TsCheck],
  template: `
    @if (start(); as action) {
      <div class="under under-start" [style.--tone]="action.tone" [class.armed]="armed() === 'start'" [class.shown]="offset() > 0" aria-hidden="true">
        @if (action.check) {
          <ts-check class="under-check" [drawn]="armed() === 'start'" />
        } @else {
          <ts-icon [name]="action.icon" />
        }
        <span>{{ action.label }}</span>
      </div>
    }
    @if (end(); as action) {
      <div class="under under-end" [style.--tone]="action.tone" [class.armed]="armed() === 'end'" [class.shown]="offset() < 0" aria-hidden="true">
        <span>{{ action.label }}</span>
        @if (action.check) {
          <ts-check class="under-check" [drawn]="armed() === 'end'" />
        } @else {
          <ts-icon [name]="action.icon" />
        }
      </div>
    }
    <div class="face" [class.settling]="settling()" [style.translate]="offset() + 'px 0'">
      <ng-content />
    </div>
  `,
  styles: `
    :host { position: relative; display: block; overflow: hidden; touch-action: pan-y; }
    .face { position: relative; z-index: 1; background: #fff; }
    :host-context(.dark) .face { background: var(--color-dark-surface); }
    .face.settling { transition: translate 420ms var(--ease-spring); }
    .under {
      position: absolute; inset: 0; display: flex; align-items: center; gap: 0.5rem; padding-inline: 1.25rem;
      font-size: 13px; font-weight: 600; color: #fff; opacity: 0;
      background: color-mix(in srgb, var(--tone) 72%, transparent);
      transition: background-color 200ms ease, opacity 120ms ease;
    }
    .under.shown { opacity: 1; }
    .under.armed { background: var(--tone); }
    .under-end { justify-content: flex-end; }
    .under ts-icon { font-size: 1.125rem; transition: scale 260ms var(--ease-overshoot); }
    .under.armed ts-icon { scale: 1.2; }
    .under-check { --check-color: #fff; width: 1.6rem; height: 1.6rem; }
    @media (prefers-reduced-motion: reduce) {
      .face.settling { transition: none; }
    }
  `,
  host: {
    '(pointerdown)': 'down($event)',
    '(pointermove)': 'move($event)',
    '(pointerup)': 'up($event)',
    '(pointercancel)': 'cancel()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TsSwipeRow {
  readonly start = input<SwipeAction | null>(null);
  readonly end = input<SwipeAction | null>(null);
  readonly swiped = output<SwipeSide>();

  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  protected readonly offset = signal(0);
  protected readonly armed = signal<SwipeSide | null>(null);
  protected readonly settling = signal(false);
  private readonly reduce = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  private gesture: { id: number; x0: number; y0: number; t0: number; axis: 'x' | 'y' | null } | null = null;
  private justDragged = false;
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    // Capture phase: the row's own click handler must not see the click that ends a drag.
    const swallow = (event: MouseEvent) => this.swallowClick(event);
    this.host.addEventListener('click', swallow, true);
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.timer);
      this.host.removeEventListener('click', swallow, true);
    });
  }

  protected down(event: PointerEvent): void {
    if (event.pointerType === 'mouse' || (!this.start() && !this.end())) return;
    this.gesture = { id: event.pointerId, x0: event.clientX, y0: event.clientY, t0: performance.now(), axis: null };
    this.settling.set(false);
  }

  protected move(event: PointerEvent): void {
    const gesture = this.gesture;
    if (!gesture || gesture.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x0;
    const dy = event.clientY - gesture.y0;
    if (!gesture.axis) {
      if (Math.hypot(dx, dy) < 8) return;
      gesture.axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y';
      if (gesture.axis === 'y') {
        this.gesture = null;
        return;
      }
      try {
        this.host.setPointerCapture(event.pointerId);
      } catch {
        // The pointer is already gone (or synthetic): the drag still tracks while it stays over the row.
      }
    }
    const width = this.host.offsetWidth || 1;
    const side: SwipeSide = dx > 0 ? 'start' : 'end';
    // No action on that side: the row resists, so the gesture still feels physical.
    const reach = (side === 'start' ? this.start() : this.end()) ? dx : dx * 0.15;
    this.offset.set(reach);
    const armed = Math.abs(reach) > width * ARM ? side : null;
    if (armed !== this.armed()) {
      this.armed.set(armed);
      if (armed) navigator.vibrate?.(8);
    }
  }

  protected up(event: PointerEvent): void {
    const gesture = this.gesture;
    this.gesture = null;
    if (!gesture || gesture.id !== event.pointerId || gesture.axis !== 'x') return;
    this.justDragged = true;
    setTimeout(() => (this.justDragged = false), 400);
    const dx = this.offset();
    const velocity = Math.abs(dx) / Math.max(1, performance.now() - gesture.t0);
    const side: SwipeSide = dx > 0 ? 'start' : 'end';
    const action = side === 'start' ? this.start() : this.end();
    const width = this.host.offsetWidth || 1;
    if (action && (this.armed() === side || (velocity > FLICK && Math.abs(dx) > 48))) {
      this.armed.set(side);
      this.settling.set(true);
      this.offset.set(Math.sign(dx) * width);
      // Let the row leave the screen, then act; a row that stays in the list comes back.
      this.timer = setTimeout(() => {
        this.swiped.emit(side);
        this.timer = setTimeout(() => this.reset(), 60);
      }, this.reduce ? 0 : 240);
      return;
    }
    this.reset();
  }

  protected cancel(): void {
    if (this.gesture?.axis === 'x') this.reset();
    this.gesture = null;
  }

  /** A drag ends with a click on the row underneath: that click must not open the row. */
  private swallowClick(event: MouseEvent): void {
    if (!this.justDragged) return;
    this.justDragged = false;
    event.preventDefault();
    event.stopPropagation();
  }

  private reset(): void {
    this.settling.set(true);
    this.offset.set(0);
    this.armed.set(null);
  }
}
