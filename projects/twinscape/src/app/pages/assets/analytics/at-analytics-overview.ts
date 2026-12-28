import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { BarChart, ChartCard, ChartSeries, ChartSlice, ChartTheme, DonutChart, LineChart, Segmented, SegmentOption, StatCard } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { TsDepthCarousel } from '../../../shared/ui/depth-carousel/ts-depth-carousel';
import { AssetLinks } from '../workspace/at-links';
import { AssetStore } from '../workspace/at-store';
import { ALERT_KIND, TECH, TECHS, grouped } from '../workspace/at.format';
import { AnalyticsRange, MAX_RANGE_DAYS, SAFETY_KINDS, buildHistory, windowOf } from './at-history';

const RANGE_KEY = 'twinscape:ui:analytics-range';
const DAY = 86_400_000;
/** Zones listed in the distribution chart. */
const TOP_ZONES = 8;

interface SavedRange {
  readonly range: AnalyticsRange;
  readonly from: string;
  readonly to: string;
}

/** `yyyy-mm-dd` for a date input, in local time. */
function isoDay(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function readRange(now: number): SavedRange {
  const fallback: SavedRange = { range: '7d', from: isoDay(now - 13 * DAY), to: isoDay(now) };
  try {
    const saved = JSON.parse(localStorage.getItem(RANGE_KEY) ?? 'null') as Partial<SavedRange> | null;
    if (saved && (['today', '7d', '30d', 'custom'] as const).includes(saved.range as AnalyticsRange) && typeof saved.from === 'string' && typeof saved.to === 'string') return saved as SavedRange;
  } catch {
    /* blocked or corrupt storage: use the default */
  }
  return fallback;
}

const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);
const average = (values: readonly number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);

/**
 * Analytics › Overview, for the open site: is everything reporting, are the readers up, what safety
 * events happened, and how busy the floor was, over the chosen window. The newest bucket is live, so
 * every figure here agrees with the Command Center and the registry.
 */
@Component({
  selector: 'at-analytics-overview',
  imports: [StatCard, TsIcon, TsDepthCarousel, Segmented, ChartCard, BarChart, DonutChart, LineChart],
  templateUrl: './at-analytics-overview.html',
  styleUrl: './at-analytics-overview.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtAnalyticsOverview {
  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);
  private readonly theme = inject(ChartTheme);

  // ── Window ─────────────────────────────────────────────────────────────────────────────────────

  private readonly saved = readRange(Date.now());
  protected readonly range = signal<AnalyticsRange>(this.saved.range);
  protected readonly from = signal(this.saved.from);
  protected readonly to = signal(this.saved.to);
  protected readonly rangeOptions: readonly SegmentOption<AnalyticsRange>[] = [
    { id: 'today', label: '24 h' },
    { id: '7d', label: '7 days' },
    { id: '30d', label: '30 days' },
    { id: 'custom', label: 'Custom' },
  ];
  protected readonly today = computed(() => isoDay(this.store.now()));
  protected readonly earliest = computed(() => isoDay(this.store.now() - (MAX_RANGE_DAYS - 1) * DAY));
  protected readonly rangeError = computed(() => {
    if (this.range() !== 'custom') return '';
    const from = this.from();
    const to = this.to();
    if (!from || !to) return 'Choose both dates.';
    if (from > to) return 'The start date must be on or before the end date.';
    if (from < this.earliest()) return `Analytics keeps ${MAX_RANGE_DAYS} days of history.`;
    if (to > this.today()) return 'The end date can’t be in the future.';
    return '';
  });

  private readonly window = computed(() => {
    const custom = this.range() === 'custom' && !this.rangeError() ? { from: this.from(), to: this.to() } : null;
    return windowOf(this.range() === 'custom' && !custom ? '7d' : this.range(), this.store.now(), custom);
  });
  protected readonly history = computed(() => buildHistory(this.store, this.window()));
  protected readonly windowLabel = computed(() => {
    const range = this.range();
    if (range === 'today') return 'Last 24 hours';
    if (range === '7d') return 'Last 7 days';
    if (range === '30d') return 'Last 30 days';
    const days = this.history().length;
    return `${this.from()} to ${this.to()} · ${days} ${days === 1 ? 'day' : 'days'}`;
  });
  private readonly perBucket = computed(() => (this.window().grain === 'hour' ? 'hour' : 'day'));

  constructor() {
    effect(() => {
      const saved: SavedRange = { range: this.range(), from: this.from(), to: this.to() };
      try {
        localStorage.setItem(RANGE_KEY, JSON.stringify(saved));
      } catch {
        /* storage blocked: the choice lasts for this visit */
      }
    });
  }

  protected setRange(id: string): void {
    if (id === 'today' || id === '7d' || id === '30d' || id === 'custom') this.range.set(id);
  }

  // ── Figures ────────────────────────────────────────────────────────────────────────────────────

  protected readonly kpis = computed(() => {
    const summary = this.store.summary();
    const history = this.history();
    const assets = this.store.activeAssets();
    const events = history.reduce((sum, bucket) => sum + SAFETY_KINDS.reduce((total, kind) => total + bucket.events[kind], 0), 0);
    const openSafety = this.store.openAlerts().filter((alert) => (SAFETY_KINDS as readonly string[]).includes(alert.kind)).length;
    const moves = history.reduce((sum, bucket) => sum + bucket.moves, 0);
    const uptime = average(history.map((bucket) => bucket.readerUptime));
    const onlineAvg = average(history.map((bucket) => percent(bucket.online, bucket.online + bucket.offline)));
    return {
      total: grouped(summary.total),
      totalNote: TECHS.map((tech) => `${grouped(assets.filter((asset) => asset.tech === tech).length)} ${TECH[tech].label}`).join(' · '),
      online: String(percent(summary.online, summary.total)),
      onlineNote: `${grouped(summary.offline)} offline now · ${Math.round(onlineAvg)}% average`,
      uptime: uptime.toFixed(1),
      uptimeNote: `${summary.readersOnline} of ${summary.readers} readers online now`,
      events: grouped(events),
      eventsNote: openSafety ? `${openSafety} still open` : 'None open',
      moves: grouped(moves),
      movesNote: `${grouped(Math.round(moves / Math.max(1, history.length)))} per ${this.perBucket()} on average`,
    };
  });

  // ── Charts ─────────────────────────────────────────────────────────────────────────────────────

  protected readonly categories = computed(() => this.history().map((bucket) => bucket.label));

  /** Online and offline assets over time: a drop shows a coverage problem or tags going quiet. */
  protected readonly connectivity = computed<ChartSeries[]>(() => {
    const palette = this.theme.palette();
    return [
      { name: 'Online', data: this.history().map((bucket) => bucket.online), color: palette.success },
      { name: 'Offline', data: this.history().map((bucket) => bucket.offline), color: palette.danger },
    ];
  });

  /** Reader availability over time: dips line up with assets going offline above. */
  protected readonly uptime = computed<ChartSeries[]>(() => [{ name: 'Readers online %', data: this.history().map((bucket) => bucket.readerUptime), color: this.theme.palette().info }]);
  protected readonly uptimeFormat = (value: number) => `${value}%`;
  /** Counts of things: the axis steps in whole numbers, never "1.5 events". */
  protected readonly wholeNumbers = { yAxis: { minInterval: 1 } };

  /** Safety events by type: rising "vehicle near people" means traffic and people share space too often. */
  protected readonly safety = computed<ChartSeries[]>(() => {
    const palette = this.theme.palette();
    const colour = { geofence: palette.danger, proximity: palette.warning, wander: palette.brand } as const;
    return SAFETY_KINDS.filter((kind) => this.history().some((bucket) => bucket.events[kind] > 0) || kind === 'geofence').map((kind) => ({
      name: ALERT_KIND[kind].label,
      data: this.history().map((bucket) => bucket.events[kind]),
      color: colour[kind],
    }));
  });
  protected readonly noSafety = computed(() => this.history().every((bucket) => SAFETY_KINDS.every((kind) => bucket.events[kind] === 0)));

  /** How busy the floor was: assets changing zone, and people read at doorways. */
  protected readonly activity = computed<ChartSeries[]>(() => {
    const palette = this.theme.palette();
    const series: ChartSeries[] = [{ name: 'Asset zone moves', data: this.history().map((bucket) => bucket.moves), color: palette.brand }];
    if (this.store.people().length) series.push({ name: 'People doorway reads', data: this.history().map((bucket) => bucket.reads), color: palette.info });
    return series;
  });

  /** Assets by tracking technology, now. */
  protected readonly techSlices = computed<ChartSlice[]>(() => {
    const palette = this.theme.palette();
    const colour = { ble: palette.brand, rfid: palette.info } as const;
    return TECHS.map((tech) => ({ label: `${TECH[tech].label} · ${TECH[tech].accuracy.toLowerCase()}`, value: this.store.activeAssets().filter((asset) => asset.tech === tech).length, color: colour[tech] })).filter((slice) => slice.value > 0);
  });

  /** Where assets are now, busiest zones first, split online and offline so dead spots stand out. */
  protected readonly zones = computed(() => {
    const rows = this.store
      .zones()
      .map((zone) => {
        const items = this.store.activeAssets().filter((asset) => asset.zoneId === zone.id);
        const offline = items.filter((asset) => this.store.connectivity(asset) === 'offline').length;
        return { name: zone.name, online: items.length - offline, offline, total: items.length };
      })
      .filter((row) => row.total > 0)
      .sort((a, b) => b.total - a.total)
      .slice(0, TOP_ZONES);
    const palette = this.theme.palette();
    return {
      categories: rows.map((row) => row.name),
      series: [
        { name: 'Online', data: rows.map((row) => row.online), color: palette.success },
        { name: 'Offline', data: rows.map((row) => row.offline), color: palette.danger },
      ] satisfies ChartSeries[],
    };
  });
}
