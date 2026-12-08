import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ICON, IconName } from './icons';

/** `<ts-icon name="bolt" />` — a stroke icon from the workspace set, sized by font-size (1em). */
@Component({
  selector: 'ts-icon',
  template: `<svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="path()" /></svg>`,
  styles: `
    :host { display: inline-flex; flex: none; width: 1em; height: 1em; }
    svg { width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: var(--icon-stroke, 2); stroke-linecap: round; stroke-linejoin: round; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TsIcon {
  readonly name = input.required<IconName>();
  protected readonly path = computed(() => ICON[this.name()]);
}
