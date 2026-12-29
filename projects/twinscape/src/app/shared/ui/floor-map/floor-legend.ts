import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TsFloorDeviceIcon } from './floor-device-icon';
import { TsFloorPin } from './floor-pin';
import { floorDeviceType } from './floor-map.devices';
import { FloorLegendEntry } from './floor-map.legend';

/**
 * A map's legend, each key drawn with the map's own pin on a swatch of the plan's paper (a white pin
 * would vanish on a white card). Build the entries with `floorMapLegend`.
 */
@Component({
  selector: 'ts-floor-legend',
  imports: [TsFloorPin, TsFloorDeviceIcon],
  template: `
    <ul class="legend" aria-label="Map legend">
      @for (entry of entries(); track entry.label) {
        <li>
          <svg class="swatch" viewBox="-16 -16 32 32" aria-hidden="true">
            <rect x="-16" y="-16" width="32" height="32" rx="7" class="paper" />
            @switch (entry.kind) {
              @case ('state') {
                <g tsFloorPin [state]="entry.state" type="asset" />
              }
              @case ('ghost') {
                <g tsFloorPin state="normal" type="asset" [ghost]="true" />
              }
              @case ('halo') {
                <circle r="13" class="halo" />
                <circle r="4" class="halo-dot" />
              }
              @case ('zone') {
                <rect x="-11" y="-11" width="22" height="22" rx="3" class="zone" [attr.data-zone]="entry.zone" />
              }
              @case ('type') {
                <circle r="11" class="type-chip" [style.fill]="typeColor(entry.type)" />
                <svg x="-6.5" y="-6.5" width="13" height="13" class="type-glyph" [tsFloorDeviceIcon]="entry.type" [mono]="true" />
              }
            }
          </svg>
          <span>{{ entry.label }}</span>
        </li>
      }
    </ul>
  `,
  styles: `
    :host { display: block; }
    .legend { display: flex; flex-wrap: wrap; align-items: center; gap: 0.375rem 1rem; margin: 0; padding: 0; list-style: none; font-size: 11px; color: var(--color-muted); }
    li { display: inline-flex; align-items: center; gap: 0.4rem; }
    .swatch { width: 22px; height: 22px; flex: none; overflow: visible; }
    .paper { fill: var(--paper); }
    .halo { fill: var(--ink); fill-opacity: 0.14; stroke: var(--ink); stroke-opacity: 0.45; stroke-dasharray: 3 2; }
    .halo-dot { fill: var(--pin-normal); stroke: var(--ink); stroke-width: 1.5; }
    .zone[data-zone='alert'] { fill: var(--color-danger); fill-opacity: 0.4; }
    .zone[data-zone='restricted'] { fill: none; stroke: var(--color-danger); stroke-width: 2; stroke-dasharray: 4 3; }
    .type-chip { stroke: #fff; stroke-width: 1.5; }
    .type-glyph { color: #fff; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TsFloorLegend {
  readonly entries = input.required<readonly FloorLegendEntry[]>();
  protected typeColor(type: string): string {
    return floorDeviceType(type).color;
  }
}
