import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { floorDeviceType } from './floor-map.devices';

/** Draws a device type's icon. An attribute on `<svg>`, so it works in HTML and inside another SVG. */
@Component({
  selector: 'svg[tsFloorDeviceIcon]',
  template: `
    @for (shape of type().icon.shapes; track $index) {
      <svg:path
        fill-rule="evenodd"
        stroke-linecap="round"
        stroke-linejoin="round"
        [attr.d]="shape.d"
        [style.fill]="shape.filled ? (shape.color ?? type().color) : 'none'"
        [style.stroke]="shape.filled ? 'none' : (shape.color ?? type().color)"
        [style.stroke-width]="type().icon.strokeWidth"
      />
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[attr.viewBox]': 'type().icon.box' },
})
export class TsFloorDeviceIcon {
  readonly tsFloorDeviceIcon = input.required<string>();
  protected readonly type = computed(() => floorDeviceType(this.tsFloorDeviceIcon()));
}
