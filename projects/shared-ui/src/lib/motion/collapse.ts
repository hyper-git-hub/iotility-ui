import type { AnimationCallbackEvent } from '@angular/core';

const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';

function reducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * "Delete collapse" for a list item leaving on purpose (deleted, resolved, returned): it slides
 * aside and fades, then the gap closes so the rows below move up instead of jumping. Use it as
 * `(animate.leave)="collapseLeave($event)"`, and complete leaves that aren't deliberate (a filter
 * change) straight away, so a whole list doesn't fold up at once.
 *
 * Block items fold their own height. Table rows can't shrink, so the row fades out first and the
 * rows after it then glide up from where they were (FLIP).
 */
export function collapseLeave(event: AnimationCallbackEvent): void {
  const item = event.target as HTMLElement;
  if (item.tagName === 'TR') {
    collapseRow(item, () => event.animationComplete());
    return;
  }
  const reduce = reducedMotion();
  const parent = item.parentElement;
  const style = parent ? getComputedStyle(parent) : null;
  const gap = style && /flex|grid/.test(style.display) ? parseFloat(style.rowGap) || 0 : 0;
  const height = `${item.offsetHeight}px`;
  const away = reduce ? 'none' : 'translateX(-24px)';
  item.style.pointerEvents = 'none';
  item.style.overflow = 'hidden';
  item
    .animate(
      [
        { opacity: 1, transform: 'none', height, marginBottom: '0px' },
        { opacity: 0, transform: away, height, marginBottom: '0px', offset: 0.45 },
        { opacity: 0, transform: away, height: '0px', paddingTop: '0px', paddingBottom: '0px', borderWidth: '0px', marginBottom: `${-gap}px` },
      ],
      { duration: reduce ? 200 : 460, easing: EASE },
    )
    .finished.finally(() => event.animationComplete());
}

function collapseRow(row: HTMLElement, remove: () => void): void {
  const reduce = reducedMotion();
  const after: HTMLElement[] = [];
  for (let next = row.nextElementSibling; next; next = next.nextElementSibling) after.push(next as HTMLElement);
  row.style.pointerEvents = 'none';
  row
    .animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: reduce ? 'none' : 'translateX(-24px)' }], {
      duration: reduce ? 160 : 220,
      easing: EASE,
      fill: 'forwards',
    })
    .finished.finally(() => {
      const before = after.map((sibling) => sibling.getBoundingClientRect().top);
      remove();
      if (reduce) return;
      after.forEach((sibling, index) => {
        const shift = before[index] - sibling.getBoundingClientRect().top;
        if (shift) sibling.animate([{ transform: `translateY(${shift}px)` }, { transform: 'none' }], { duration: 360, easing: EASE });
      });
    });
}
