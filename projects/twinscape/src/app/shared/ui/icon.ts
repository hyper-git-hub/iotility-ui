import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ICON, ICON_FILL, IconName } from './icons';

/** A segmented-control option's icon (`ui-segmented` draws it as a filled 256 × 256 path). */
export function segmentIcon(name: IconName): { icon: string; iconFilled: true } {
  return { icon: ICON[name], iconFilled: true };
}

/**
 * `<ts-icon name="bolt" />` — a Phosphor icon, sized by font-size (1em) and drawn in currentColor.
 * The fill and stroke are set on the path itself, so outline rules meant for older stroke icons
 * (e.g. `.ui-btn svg { fill: none }`) cannot blank it.
 */
@Component({
  selector: 'ts-icon',
  template: `<svg viewBox="0 0 256 256" aria-hidden="true"><path style="fill: currentColor; stroke: none" [attr.d]="path()" /></svg>`,
  styles: `
    :host { display: inline-flex; flex: none; width: 1em; height: 1em; }
    svg { width: 100%; height: 100%; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TsIcon {
  readonly name = input.required<IconName>();
  readonly weight = input<'regular' | 'fill'>('regular');
  protected readonly path = computed(() => (this.weight() === 'fill' ? ICON_FILL : ICON)[this.name()]);
}
