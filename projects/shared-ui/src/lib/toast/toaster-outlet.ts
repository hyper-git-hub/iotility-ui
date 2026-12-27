import {
  Component,
  DestroyRef,
  Directive,
  ElementRef,
  computed,
  inject,
  output,
  signal,
} from '@angular/core';
import { Toast, Toaster } from './toaster';

/** Space between toasts when the stack is open. */
const GAP = 10;
/** How far each toast behind the front one peeks out, and how much smaller it is. */
const PEEK = 14;
/** Toasts drawn behind the front one; the rest wait out of sight. */
const BEHIND = 2;
/** A drag this far (or a flick) dismisses a toast. */
const SWIPE_DISMISS = 72;

/** Reports a toast's natural height, so the stack can be laid out before it opens. */
@Directive({ selector: '[uiToastMeasure]' })
export class ToastMeasure {
  readonly measured = output<number>();

  constructor() {
    const element: HTMLElement = inject(ElementRef).nativeElement;
    const observer = new ResizeObserver(() => this.measured.emit(element.offsetHeight));
    observer.observe(element);
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }
}

/**
 * Renders the toast stack (bottom-right; bottom-centre on phones). Toasts pile up like cards: the
 * newest in front, two more peeking behind it. Hovering or focusing the stack fans them out into a
 * list and pauses every timer; on touch a tap does the same. A toast can be swiped away sideways.
 * Each toast's countdown is a CSS animation on its progress line, and it leaves when that runs out.
 */
@Component({
  selector: 'ui-toaster',
  imports: [ToastMeasure],
  templateUrl: './toaster-outlet.html',
  styleUrl: './toaster-outlet.css',
})
export class ToasterOutlet {
  protected readonly toaster = inject(Toaster);
  protected readonly expanded = signal(false);
  private readonly heights = signal<ReadonlyMap<number, number>>(new Map());

  /** Where each toast sits: its place in the pile, and how far up it goes when the stack opens. */
  protected readonly layout = computed(() => {
    const toasts = this.toaster.toasts();
    const heights = this.heights();
    const front = heights.get(toasts[0]?.id ?? -1) ?? 64;
    let offset = 0;
    const places = new Map<number, { index: number; offset: number }>();
    toasts.forEach((toast, index) => {
      places.set(toast.id, { index, offset });
      offset += (heights.get(toast.id) ?? front) + GAP;
    });
    const open = this.expanded() && toasts.length > 1;
    return { front, places, open, height: open ? Math.max(0, offset - GAP) : front + Math.min(toasts.length - 1, BEHIND) * PEEK };
  });

  protected readonly peek = PEEK;
  protected readonly behind = BEHIND;

  private drag: { id: number; x0: number; t0: number; pointer: number; dx: number; moved: boolean } | null = null;

  protected place(toast: Toast): { index: number; offset: number } {
    return this.layout().places.get(toast.id) ?? { index: 0, offset: 0 };
  }

  protected measure(toast: Toast, inner: number): void {
    // The toast's 1px border sits outside the measured content.
    const height = inner + 2;
    if (this.heights().get(toast.id) === height) return;
    this.heights.update((map) => new Map(map).set(toast.id, height));
  }

  protected expire(toast: Toast, event: AnimationEvent): void {
    if (event.animationName.includes('toast-countdown')) this.dismiss(toast);
  }

  protected dismiss(toast: Toast): void {
    this.toaster.dismiss(toast.id);
    this.heights.update((map) => {
      const next = new Map(map);
      next.delete(toast.id);
      return next;
    });
    if (this.toaster.toasts().length < 2) this.expanded.set(false);
  }

  // ── Swipe to dismiss ───────────────────────────────────────────────────────────────────────────

  protected dragStart(toast: Toast, event: PointerEvent): void {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    this.drag = { id: toast.id, x0: event.clientX, t0: performance.now(), pointer: event.pointerId, dx: 0, moved: false };
  }

  protected dragMove(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || drag.pointer !== event.pointerId) return;
    drag.dx = event.clientX - drag.x0;
    const element = event.currentTarget as HTMLElement;
    if (!drag.moved && Math.abs(drag.dx) > 6) {
      drag.moved = true;
      try {
        element.setPointerCapture(event.pointerId);
      } catch {
        // The pointer is already gone: the drag still tracks while it stays over the toast.
      }
      element.classList.add('dragging');
    }
    if (!drag.moved) return;
    element.style.translate = `${drag.dx}px 0`;
    element.style.opacity = String(Math.max(0.2, 1 - Math.abs(drag.dx) / 260));
  }

  protected dragEnd(toast: Toast, event: PointerEvent): void {
    const drag = this.drag;
    this.drag = null;
    if (!drag || drag.id !== toast.id) return;
    const element = event.currentTarget as HTMLElement;
    element.classList.remove('dragging');
    if (!drag.moved) {
      // A tap on touch opens the pile, the way hover does with a mouse.
      if (event.pointerType !== 'mouse' && this.toaster.toasts().length > 1) this.expanded.update((open) => !open);
      return;
    }
    const velocity = Math.abs(drag.dx) / Math.max(1, performance.now() - drag.t0);
    if (Math.abs(drag.dx) > SWIPE_DISMISS || velocity > 0.6) {
      const away = Math.sign(drag.dx) * (element.offsetWidth + 40);
      element.dataset['swiped'] = '';
      element
        .animate([{ translate: `${drag.dx}px 0`, opacity: element.style.opacity }, { translate: `${away}px 0`, opacity: 0 }], {
          duration: 200,
          easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
          fill: 'forwards',
        })
        .finished.finally(() => this.dismiss(toast));
      return;
    }
    element.style.translate = '';
    element.style.opacity = '';
  }
}
