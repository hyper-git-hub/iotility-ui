import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { IconName } from '../icons';
import { floorDeviceType } from './floor-map.devices';
import { solid } from './floor-map.icons';

/** Draws a device type's icon. An attribute on `<svg>`, so it works in HTML and inside another SVG. */
@Component({
  selector: 'svg[tsFloorDeviceIcon]',
  template: `
    @for (shape of icon().shapes; track $index) {
      <svg:path
        fill-rule="evenodd"
        stroke-linecap="round"
        stroke-linejoin="round"
        [attr.d]="shape.d"
        [style.fill]="shape.filled ? paint(shape.color) : 'none'"
        [style.stroke]="shape.filled ? 'none' : paint(shape.color)"
        [style.stroke-width]="icon().strokeWidth"
      />
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[attr.viewBox]': 'icon().box' },
})
export class TsFloorDeviceIcon {
  readonly tsFloorDeviceIcon = input.required<string>();
  /** Draws this Phosphor icon instead of the type's, e.g. a wheelchair among assets; colour stays the type's. */
  readonly glyph = input<IconName | undefined>(undefined);
  /** One colour, the text colour around it (`currentColor`), instead of the type's: a pin draws its own. */
  readonly mono = input(false);
  protected readonly type = computed(() => floorDeviceType(this.tsFloorDeviceIcon()));
  protected paint(color: string | undefined): string {
    return this.mono() ? 'currentColor' : (color ?? this.type().color);
  }
  protected readonly icon = computed(() => {
    const glyph = this.glyph();
    return glyph ? solid(glyph) : this.type().icon;
  });
}
