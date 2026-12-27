import { DestroyRef, Directive, ElementRef, NgZone, afterNextRender, inject, input } from '@angular/core';

/**
 * A row of cards that becomes a swipeable carousel with depth on narrow screens: the card in the
 * middle sits forward, its neighbours tilt back and dim, all following the finger. Wider than
 * `below` it does nothing and the page's own grid lays the cards out. Each card gets `--depth`
 * (-1 left … 0 centre … 1 right) and `--depth-abs`; the look lives in CSS (`.ts-depth-carousel` in
 * twinscape-globals.css). Scroll-snapping does the paging, so it works with touch, trackpad and keys.
 */
@Directive({ selector: '[tsDepthCarousel]', host: { class: 'ts-depth-carousel' } })
export class TsDepthCarousel {
  /** Width below which the row turns into a carousel. */
  readonly below = input(640);

  constructor() {
    const element: HTMLElement = inject(ElementRef).nativeElement;
    const zone = inject(NgZone);
    let frame = 0;
    const update = () => {
      frame = 0;
      if (innerWidth >= this.below()) return;
      const box = element.getBoundingClientRect();
      const centre = box.left + box.width / 2;
      for (const child of Array.from(element.children) as HTMLElement[]) {
        const card = child.getBoundingClientRect();
        const depth = Math.max(-1, Math.min(1, (card.left + card.width / 2 - centre) / card.width));
        child.style.setProperty('--depth', depth.toFixed(3));
        child.style.setProperty('--depth-abs', Math.abs(depth).toFixed(3));
      }
    };
    const schedule = () => (frame ||= requestAnimationFrame(update));
    afterNextRender(() => {
      zone.runOutsideAngular(() => {
        element.addEventListener('scroll', schedule, { passive: true });
        addEventListener('resize', schedule, { passive: true });
      });
      schedule();
    });
    // Cards can arrive after the first render (data, skeletons); measure again when they do.
    const observer = new MutationObserver(schedule);
    observer.observe(element, { childList: true });
    inject(DestroyRef).onDestroy(() => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      element.removeEventListener('scroll', schedule);
      removeEventListener('resize', schedule);
    });
  }
}
