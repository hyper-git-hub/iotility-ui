import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { AlertDrawer } from '../alerts/alert-drawer';
import { RouterLink } from '@angular/router';
import { BarChart, ChartCard, ChartSeries, LineChart, Segmented, StatCard, Tooltip } from '@iotility/shared-ui';
import { TsPageHeader } from '../../../shared/ui/page-header/page-header';
import { TsIcon } from '../../../shared/ui/icon';
import { ListFoot } from '../../../shared/ui/list-foot/list-foot';
import { SmartBuildingStore } from '../workspace/sb-store';
import { WorkspaceLinks } from '../workspace/sb-links';
import { Room } from '../workspace/sb.model';
import { PERIODS } from '../workspace/sb.utilities';
import { dayCurve, localHour, seeded } from '../workspace/sb.seed';
import { SEVERITY_LABEL, ago, count, grouped } from '../workspace/sb.format';

type Level = 'floors' | 'rooms';
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOURS = Array.from({ length: 14 }, (_, index) => index + 7); // 07:00–20:00
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Occupancy: live counts from people-counting sensors and camera analytics, aggregated by floor by
 * default (room detail on request), with the latest count, when it was taken, capacity, peak periods
 * and history. Counts over capacity are flagged and raise alerts.
 */
@Component({
  selector: 'app-occupancy-page',
  imports: [RouterLink, Tooltip, ChartCard, LineChart, BarChart, TsPageHeader, Segmented, StatCard, TsIcon, ListFoot, AlertDrawer],
  templateUrl: './occupancy-page.html',
  styleUrl: './occupancy-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OccupancyPage {
  protected readonly store = inject(SmartBuildingStore);
  protected readonly links = inject(WorkspaceLinks);
  protected readonly ago = ago;
  protected readonly count = count;
  protected readonly grouped = grouped;
  protected readonly floorLimit = signal(15);
  protected readonly severityLabel = SEVERITY_LABEL;
  protected readonly days = DAYS;
  protected readonly Math = Math;
  protected readonly hours = HOURS;

  protected readonly level = signal<Level>('floors');
  protected readonly levelOptions = [
    { id: 'floors', label: 'By floor' },
    { id: 'rooms', label: 'By room' },
  ];
  protected readonly roomFloor = signal<string | null>(null);
  /** A breach opens its alert right here instead of leaving for Alerts. */
  protected readonly alertId = signal<string | null>(null);

  private readonly minute = computed(() => Math.floor(this.store.now() / 60_000));
  private readonly counted = computed(() => this.store.rooms().filter((room) => room.source !== 'none'));

  protected readonly live = computed(() => {
    const rooms = this.counted();
    const reporting = rooms.filter((room) => room.countStatus !== 'unavailable');
    const people = reporting.reduce((total, room) => total + (room.people ?? 0), 0);
    const capacity = reporting.reduce((total, room) => total + room.capacity, 0);
    return {
      people,
      capacity,
      share: capacity ? people / capacity : 0,
      over: reporting.filter((room) => (room.people ?? 0) > room.capacity).length,
      unavailable: rooms.length - reporting.length,
      stale: rooms.filter((room) => room.countStatus === 'stale').length,
      cameras: rooms.filter((room) => room.source === 'camera').length,
      sensors: rooms.filter((room) => room.source === 'sensor').length,
    };
  });

  /** Aggregate counts per floor: the default, privacy-preserving view. */
  protected readonly floors = computed(() => {
    const byFloor = new Map<string, Room[]>();
    for (const room of this.counted()) byFloor.set(room.floorId, [...(byFloor.get(room.floorId) ?? []), room]);
    return this.store
      .siteFloors()
      .slice()
      .reverse()
      .map((floor) => {
        const rooms = byFloor.get(floor.id) ?? [];
        const reporting = rooms.filter((room) => room.countStatus !== 'unavailable');
        const people = reporting.reduce((total, room) => total + (room.people ?? 0), 0);
        const capacity = reporting.reduce((total, room) => total + room.capacity, 0);
        return {
          floor,
          people,
          capacity,
          share: capacity ? Math.min(1.2, people / capacity) : 0,
          over: reporting.filter((room) => (room.people ?? 0) > room.capacity).length,
          missing: rooms.length - reporting.length,
          updated: Math.max(0, ...reporting.map((room) => room.countUpdatedAt)),
        };
      });
  });

  protected readonly rooms = computed(() => {
    const floor = this.roomFloor() ?? this.store.floorId();
    return this.counted()
      .filter((room) => room.floorId === floor)
      .slice()
      .sort((a, b) => (b.people ?? -1) / Math.max(1, b.capacity) - (a.people ?? -1) / Math.max(1, a.capacity));
  });
  protected readonly roomFloorLabel = computed(() => this.store.floorLabel(this.roomFloor() ?? this.store.floorId()));

  protected readonly periodLong = computed(() => PERIODS.find((period) => period.id === this.store.period())?.long ?? '');

  /** History: hourly today, daily peaks over days, monthly average peak over the year. */
  protected readonly history = computed(() => {
    const site = this.store.site();
    const capacity = this.live().capacity || 1;
    const period = this.store.period();
    const rand = seeded(`occ:${site.slug}:${period}`);
    this.minute();
    if (period === 'today') {
      const hourNow = Math.floor(localHour(site.timeZone));
      const labels = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`);
      const typical = labels.map((_, hour) => Math.round(capacity * dayCurve(hour) * 0.62));
      const today = labels.map((_, hour) => (hour > hourNow ? null : hour === hourNow ? this.live().people : Math.round(capacity * dayCurve(hour) * (0.56 + rand() * 0.14))));
      return { labels, series: [
        { name: 'Today', data: today, color: '#7c3aed' },
        { name: 'Typical weekday', data: typical, color: '#94a3b8' },
      ] as ChartSeries[] };
    }
    if (period === '12m') {
      const month = new Date().getMonth();
      const labels = Array.from({ length: 12 }, (_, i) => MONTHS[(month - 11 + i + 12) % 12]);
      const peaks = labels.map((_, i) => Math.round(capacity * (0.66 + 0.1 * Math.sin(i / 2) + rand() * 0.06)));
      return { labels, series: [{ name: 'Average daily peak', data: peaks, color: '#7c3aed' }] as ChartSeries[] };
    }
    const count = period === '7d' ? 7 : 30;
    const labels: string[] = [];
    const peaks: (number | null)[] = [];
    for (let i = count - 1; i >= 0; i--) {
      const date = new Date(Date.now() - i * 86_400_000);
      const weekend = date.getDay() === 5 || date.getDay() === 6;
      labels.push(`${date.getDate()} ${MONTHS[date.getMonth()]}`);
      peaks.push(Math.round(capacity * (weekend ? 0.18 + rand() * 0.08 : 0.68 + rand() * 0.14)));
    }
    return { labels, series: [{ name: 'Daily peak', data: peaks, color: '#7c3aed' }] as ChartSeries[] };
  });
  protected readonly historyBars = computed(() => this.store.period() === '7d' || this.store.period() === '12m');

  /** Peak periods: typical utilisation by weekday and hour over the last four weeks. */
  protected readonly heat = computed(() => {
    const rand = seeded(`heat:${this.store.site().slug}`);
    // Gulf working week: Friday and Saturday are the weekend.
    return DAYS.map((day, index) => {
      const weekend = index === 4 || index === 5;
      return { day, cells: HOURS.map((hour) => Math.min(1, dayCurve(hour) * (weekend ? 0.22 : 0.86 + rand() * 0.16))) };
    });
  });
  protected readonly peakSlot = computed(() => {
    let best = { day: '', hour: 0, value: 0 };
    for (const row of this.heat()) row.cells.forEach((value, index) => value > best.value && (best = { day: row.day, hour: HOURS[index], value }));
    return best;
  });

  protected readonly breaches = computed(() => this.store.alerts().filter((alert) => alert.category === 'occupancy').slice(0, 6));

  protected setLevel(id: string): void {
    this.level.set(id as Level);
  }

  protected openFloor(id: string): void {
    this.roomFloor.set(id);
    this.level.set('rooms');
  }

  protected pct(value: number): string {
    return `${Math.round(value * 100)}%`;
  }

  protected heatLabel(day: string, hour: number, value: number): string {
    return `${day} ${String(hour).padStart(2, '0')}:00 · typically ${Math.round(value * 100)}% full`;
  }
}
