import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { IconName } from '../icons';
import { TsFloorDeviceIcon } from './floor-device-icon';
import { CHIP } from './floor-map.layout';
import { FloorDeviceState } from './floor-map.model';
import { FLOOR_DEVICE_STATES } from './floor-map.status';

/**
 * One pin in the status palette, drawn round (0, 0): a calm white disc for a normal device, or the
 * state's own colour, outline and badge. A count of devices passes `count` instead of an icon.
 * Shared by the map and its legend, so the two can't drift apart.
 */
@Component({
  selector: 'g[tsFloorPin]',
  imports: [TsFloorDeviceIcon],
  template: `
    @if (count() !== null) {
      <svg:circle class="fp-halo" [attr.r]="radius + 6" />
    }
    @if (state() === 'alarm') {
      <svg:circle class="fp-ring" [attr.r]="radius + 4.5" />
    }
    <svg:circle class="fp-chip" [attr.r]="radius" />
    @if (count() !== null) {
      <svg:text class="fp-count" text-anchor="middle" y="4.5">{{ count() }}</svg:text>
    } @else {
      <svg:svg class="fp-glyph" x="-7.5" y="-7.5" width="15" height="15" [tsFloorDeviceIcon]="type()" [glyph]="icon()" [mono]="true" />
    }
    @if (badge(); as mark) {
      <svg:g class="fp-badge" [attr.data-badge]="mark" [attr.transform]="count() !== null ? 'translate(12 -12)' : 'translate(10 10)'">
        <svg:circle r="5.5" />
        @switch (mark) {
          @case ('alert') {
            <svg:path d="M0 -3V0.6M0 2.6V2.7" />
          }
          @case ('pause') {
            <svg:path d="M-1.4 -2.2V2.2M1.4 -2.2V2.2" />
          }
          @case ('unknown') {
            <svg:path d="M-1.6 -1.4A1.7 1.7 0 1 1 0.4 0.2C0 0.4 0 0.8 0 1.2M0 3V3.1" />
          }
          @case ('ghost') {
            <svg:path d="M0 -2.6V0L1.8 1.2" />
          }
        }
      </svg:g>
    }
  `,
  styles: `
    :host {
      --fp-fill: var(--pin-normal, #fff);
      --fp-edge: var(--pin-mark, #0f172a);
      --fp-mark: var(--pin-mark, #0f172a);
    }
    :host([data-state='idle']) { --fp-fill: var(--pin-idle); }
    :host([data-state='offline']) { --fp-fill: var(--floor, var(--paper)); --fp-edge: var(--pin-muted); --fp-mark: var(--pin-muted); }
    :host([data-state='alarm']) { --fp-fill: var(--pin-alarm); --fp-edge: #fff; --fp-mark: #fff; }
    :host(.ghost) { opacity: 0.55; }
    .fp-chip { fill: var(--fp-fill); stroke: var(--fp-edge); stroke-width: 1.5; filter: drop-shadow(0 1px 2px rgb(0 0 0 / 0.3)); transition: fill 200ms ease, stroke 200ms ease; }
    :host([data-state='offline']) .fp-chip { stroke-width: 2; filter: none; }
    :host([data-state='stale']) .fp-chip { stroke-dasharray: 3.5 2.5; filter: none; }
    .fp-halo { fill: var(--fp-fill); opacity: 0.3; }
    :host([data-state='normal']) .fp-halo, :host([data-state='offline']) .fp-halo { fill: var(--pin-mark); opacity: 0.14; }
    .fp-ring { fill: none; stroke: var(--pin-alarm); stroke-width: 2; opacity: 0.8; }
    .fp-glyph { color: var(--fp-mark); }
    .fp-count { fill: var(--fp-mark); font-family: var(--font-sans); font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; }
    .fp-badge circle { stroke: #fff; stroke-width: 1.25; }
    .fp-badge path { fill: none; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
    .fp-badge[data-badge='alert'] circle { fill: var(--pin-alarm); }
    .fp-badge[data-badge='alert'] path { stroke: #fff; }
    .fp-badge[data-badge='pause'] circle { fill: var(--pin-idle); }
    .fp-badge[data-badge='pause'] path { stroke: var(--pin-mark); }
    .fp-badge[data-badge='unknown'] circle, .fp-badge[data-badge='ghost'] circle { fill: var(--pin-muted); }
    .fp-badge[data-badge='unknown'] path, .fp-badge[data-badge='ghost'] path { stroke: #fff; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-state]': 'state()', '[class.ghost]': 'ghost()' },
})
export class TsFloorPin {
  readonly state = input.required<FloorDeviceState>();
  readonly type = input('');
  readonly icon = input<IconName | undefined>(undefined);
  /** Draws a count of devices instead of one device's icon. */
  readonly count = input<number | null>(null);
  /** A tag only read at gates or scans: faded, with a clock mark. */
  readonly ghost = input(false);

  protected readonly radius = CHIP / 2;
  protected readonly badge = computed(() => FLOOR_DEVICE_STATES[this.state()].badge ?? (this.ghost() ? 'ghost' : null));
}
