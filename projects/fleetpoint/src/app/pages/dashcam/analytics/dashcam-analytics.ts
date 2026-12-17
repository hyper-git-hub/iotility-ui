import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BarChart, ChartCard, ChartSeries, ChartSlice, ChartTheme, DonutChart, LineChart } from '@iotility/shared-ui';
import {
  ViolationAnalytics,
  ViolationCount,
  ViolationsApiService,
} from '../../../shared/services/violations-api.service';
import { CATEGORY_LABELS, DashcamEvent, NOT_AVAILABLE, categoryLabel, categorySlug } from '../dashcam.data';
import { DashcamStore } from '../dashcam.store';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

/** Local calendar day as the analytics trend labels it (YYYY-MM-DD). */
function dayKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

@Component({
  selector: 'app-dashcam-analytics',
  imports: [BarChart, ChartCard, DonutChart, LineChart],
  templateUrl: './dashcam-analytics.html',
  styleUrl: './dashcam-analytics.css',
})
export class DashcamAnalytics {
  private readonly store = inject(DashcamStore);
  private readonly api = inject(ViolationsApiService);
  private readonly palette = inject(ChartTheme).palette();
  private readonly categoryColors: Record<string, string> = {
    'safety-critical': this.palette.danger,
    fatigue: '#ea580c',
    distraction: this.palette.warning,
    'driving-style': '#2563eb',
    identity: this.palette.brand,
    camera: '#6b7280',
  };
  /** For categories outside the static set. */
  private readonly extraColors = ['#0d9488', '#7c3aed', '#db2777', '#65a30d', '#0891b2', '#ca8a04'];
  /** GET /violation/analytics?source=dashcam (#9); null when it fails, so each chart counts the loaded events instead. */
  private readonly server = signal<ViolationAnalytics | null>(null);
  private readonly serverSettled = signal(false);
  /** Skeletons until the analytics request settles, and, when it failed, until the events are in. */
  protected readonly loading = computed(
    () => !this.serverSettled() || (this.server() === null && !this.store.loaded()),
  );

  constructor() {
    this.api
      .getAnalytics(this.store.scope())
      .pipe(takeUntilDestroyed())
      .subscribe({
        next: (analytics) => {
          this.server.set(analytics);
          this.serverSettled.set(true);
        },
        error: () => this.serverSettled.set(true),
      });
  }

  /** The server's list when it sent one, else the client-side count. */
  private pick(key: keyof ViolationAnalytics): ViolationCount[] | null {
    const list = this.server()?.[key];
    return list?.length ? list : null;
  }

  private count<T>(events: DashcamEvent[], keyOf: (event: DashcamEvent) => T | null): Map<T, number> {
    const counts = new Map<T, number>();
    for (const event of events) {
      const key = keyOf(event);
      if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }

  protected readonly categories = computed(() => {
    const counts = new Map<string, number>();
    const server = this.pick('byCategory');
    if (server) {
      for (const item of server) {
        const slug = categorySlug(item.label);
        if (slug) counts.set(slug, (counts.get(slug) ?? 0) + item.count);
      }
    } else {
      // Static categories first, in their usual order, then any other the events carry.
      for (const id of Object.keys(CATEGORY_LABELS)) counts.set(id, 0);
      for (const [id, value] of this.count(this.store.events(), (event) => event.category)) counts.set(id, value);
    }
    let extra = 0;
    return [...counts]
      .filter(([, value]) => value)
      .map(([id, value]) => ({
        id,
        label: categoryLabel(id),
        value,
        color: this.categoryColors[id] ?? this.extraColors[extra++ % this.extraColors.length],
      }));
  });
  protected readonly slices = computed<ChartSlice[]>(() =>
    this.categories().map((item) => ({ label: item.label, value: item.value, color: item.color })),
  );
  /** Top five drivers by event count. */
  private readonly driverCounts = computed<[string, number][]>(() => {
    const server = this.pick('topDrivers');
    const counts = server
      ? server.filter((item) => item.label).map((item): [string, number] => [item.label, item.count])
      : [...this.count(this.store.events(), (event) => (event.driver === NOT_AVAILABLE ? null : event.driver))];
    return counts.sort((a, b) => b[1] - a[1]).slice(0, 5);
  });
  protected readonly drivers = computed(() => this.driverCounts().map(([name]) => name.split(/\s+/)[0]));
  protected readonly driverSeries = computed<ChartSeries[]>(() => [
    { name: 'Total Events', data: this.driverCounts().map(([, count]) => count), color: this.palette.brand },
  ]);
  /** The last seven days, oldest first, ending today. */
  private readonly week = computed(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Array.from({ length: 7 }, (_, index) => new Date(today.getTime() - (6 - index) * DAY_MS));
  });
  protected readonly days = computed(() =>
    this.week().map((day) => day.toLocaleDateString('en-GB', { weekday: 'short' })),
  );
  protected readonly trendSeries = computed<ChartSeries[]>(() => {
    const server = this.pick('trend');
    let data: number[];
    if (server) {
      const byDay = new Map<string, number>();
      for (const item of server) byDay.set(item.label.slice(0, 10), (byDay.get(item.label.slice(0, 10)) ?? 0) + item.count);
      data = this.week().map((day) => byDay.get(dayKey(day)) ?? 0);
    } else {
      const starts = this.week().map((day) => day.getTime());
      data = starts.map(
        (start) =>
          this.store.events().filter((event) => event.time !== null && event.time >= start && event.time < start + DAY_MS)
            .length,
      );
    }
    return [{ name: 'Total Events', data, color: this.palette.brand }];
  });
  protected readonly hours = HOURS.map((hour) => String(hour).padStart(2, '0'));
  protected readonly hourSeries = computed<ChartSeries[]>(() => {
    const server = this.pick('byHour');
    const counts = new Map<number, number>();
    if (server) {
      for (const item of server) {
        const hour = Number.parseInt(item.label, 10);
        if (hour >= 0 && hour < 24) counts.set(hour, (counts.get(hour) ?? 0) + item.count);
      }
    } else {
      for (const [hour, value] of this.count(this.store.events(), (event) =>
        event.time === null ? null : new Date(event.time).getHours(),
      ))
        counts.set(hour, value);
    }
    return [{ name: 'Events', data: HOURS.map((hour) => counts.get(hour) ?? 0), color: this.palette.brand }];
  });
  /** Same figure as the header card: the summary's rate, else worked out from reviewed events. */
  protected readonly falsePositiveRate = computed(() => this.store.header().falsePositiveRate);
}
