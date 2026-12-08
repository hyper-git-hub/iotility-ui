import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';

export interface ElevationFloor {
  readonly label: string;
  readonly level: number;
  /** People against counted capacity (0–1+); null when nothing on the floor reports. */
  readonly share: number | null;
  readonly alerts: number;
}

const VIEW_H = 300;
const GROUND = VIEW_H - 16;
const TOP_ROOM = 24;
const X0 = 36;
const X1 = 98;
const LOBBY = 1.6;

/**
 * A building drawn side-on, one band per floor, shaded by how full the floor is right now; floors
 * with an open alert carry a marker. Every building in the portfolio uses the same floor height, so
 * a 10-storey tower stands visibly shorter than a 35-storey one.
 */
@Component({
  selector: 'ts-elevation',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ts-elevation' },
  template: `
    <svg [attr.viewBox]="'0 0 120 ' + viewH" preserveAspectRatio="xMidYMax meet" role="img" [attr.aria-label]="summary()" (pointerleave)="hovered.set(null)">
      <line class="el-ground" x1="0" [attr.y1]="ground" x2="120" [attr.y2]="ground" />
      @if (tall()) {
        <line class="el-mast" [attr.x1]="mid" [attr.y1]="roofY() - 4" [attr.x2]="mid" [attr.y2]="roofY() - 18" />
      }
      <rect class="el-roof" [attr.x]="x0 + 6" [attr.y]="roofY() - 4" [attr.width]="x1 - x0 - 12" height="4" rx="0.5" />
      @for (band of bands(); track band.floor.level) {
        <g class="el-floor" [class.alert]="band.floor.alerts > 0" [class.hot]="hovered()?.level === band.floor.level" [style.--i]="$index" (pointerenter)="hovered.set(band.floor)">
          <rect class="el-hit" x="0" [attr.y]="band.y" width="120" [attr.height]="band.h" />
          @if (band.floor.share === null) {
            <rect class="el-band none" [attr.x]="x0" [attr.y]="band.y" [attr.width]="x1 - x0" [attr.height]="band.h - gap()" />
          } @else {
            <rect class="el-band" [attr.x]="x0" [attr.y]="band.y" [attr.width]="x1 - x0" [attr.height]="band.h - gap()" [attr.fill-opacity]="band.opacity" />
          }
          @if (band.floor.alerts > 0) {
            <circle class="el-dot" [attr.cx]="x1 + 7" [attr.cy]="band.y + (band.h - gap()) / 2" [attr.r]="dotR()" />
          }
          @if (band.tick) {
            <text class="el-tick" [attr.x]="x0 - 5" [attr.y]="band.y + band.h / 2">{{ band.tick }}</text>
          }
        </g>
      }
      <rect class="el-door" [attr.x]="mid - 7" [attr.y]="ground - lobbyDoor()" width="14" [attr.height]="lobbyDoor()" />
    </svg>
    <p class="el-caption" aria-hidden="true">
      @if (hovered(); as floor) {
        <strong>{{ floor.label }}</strong> · {{ floorText(floor) }}
      } @else {
        {{ caption() }}
      }
    </p>
  `,
  styleUrl: './elevation.css',
})
export class TsElevation {
  /** Ground first, top floor last. */
  readonly floors = input.required<readonly ElevationFloor[]>();
  /** Floors in the tallest building of the portfolio (the shared scale). */
  readonly scaleFloors = input.required<number>();
  readonly name = input('');

  protected readonly viewH = VIEW_H;
  protected readonly ground = GROUND;
  protected readonly x0 = X0;
  protected readonly x1 = X1;
  protected readonly mid = (X0 + X1) / 2;
  protected readonly hovered = signal<ElevationFloor | null>(null);

  private readonly floorH = computed(() => (GROUND - TOP_ROOM) / (Math.max(this.scaleFloors(), this.floors().length) - 1 + LOBBY));
  protected readonly gap = computed(() => (this.floorH() > 5 ? 1 : 0.6));
  protected readonly dotR = computed(() => Math.max(1.8, Math.min(3, this.floorH() / 2.4)));
  protected readonly tall = computed(() => this.floors().length > 20);
  protected readonly lobbyDoor = computed(() => Math.min(this.floorH() * LOBBY - 2, 12));

  protected readonly bands = computed(() => {
    const h = this.floorH();
    const count = this.floors().length;
    const step = count > 24 ? 10 : 5;
    let y = GROUND;
    return this.floors().map((floor, index) => {
      const height = index === 0 ? h * LOBBY : h;
      y -= height;
      const share = floor.share ?? 0;
      return {
        floor,
        y,
        h: height,
        opacity: 0.1 + Math.min(1, share) * 0.8,
        tick: index === 0 ? 'G' : floor.level % step === 0 ? String(floor.level) : '',
      };
    });
  });
  protected readonly roofY = computed(() => this.bands().at(-1)?.y ?? GROUND);

  protected readonly busiest = computed(() =>
    this.floors()
      .filter((floor) => floor.share !== null)
      .reduce<ElevationFloor | null>((best, floor) => (!best || (floor.share ?? 0) > (best.share ?? 0) ? floor : best), null),
  );
  protected readonly caption = computed(() => {
    const busiest = this.busiest();
    return busiest && (busiest.share ?? 0) > 0 ? `Busiest now: ${busiest.label}, ${Math.round((busiest.share ?? 0) * 100)}% full` : 'No one counted inside right now';
  });
  protected readonly summary = computed(() => {
    const alerts = this.floors().filter((floor) => floor.alerts > 0).map((floor) => floor.label);
    return `${this.name()}: ${this.floors().length} floors. ${this.caption()}.${alerts.length ? ` Open alerts on ${alerts.join(', ')}.` : ''}`;
  });

  protected floorText(floor: ElevationFloor): string {
    const full = floor.share === null ? 'no count' : `${Math.round(floor.share * 100)}% full`;
    return floor.alerts ? `${full} · ${floor.alerts} open ${floor.alerts === 1 ? 'alert' : 'alerts'}` : full;
  }
}
