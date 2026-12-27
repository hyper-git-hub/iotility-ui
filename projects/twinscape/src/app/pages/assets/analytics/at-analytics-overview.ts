import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  BarChart,
  ChartCard,
  ChartSeries,
  ChartSlice,
  ChartTheme,
  DonutChart,
  Segmented,
  SegmentOption,
  StatCard,
} from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { TsDepthCarousel } from '../../../shared/ui/depth-carousel/ts-depth-carousel';
import { AssetLinks, AssetPage } from '../workspace/at-links';
import { AssetStore } from '../workspace/at-store';
import { AlertKind } from '../workspace/at.model';
import { ALERT_KIND, DAY, LIFECYCLE, categoryMeta } from '../workspace/at.format';
import { clock, count, grouped } from '../../buildings/workspace/sb.format';

const ALL = 'all';
const HOUR = 3_600_000;
/** Zones shown in the busiest-zones chart. */
const TOP_ZONES = 6;

const isUrgent = (severity: string) => severity === 'critical' || severity === 'high';
const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);

/**
 * Analytics › Overview: stock, tag health, alerts and movement across every facility, or one of
 * them. Every figure comes from the asset store; nothing here is a projection.
 */
@Component({
  selector: 'at-analytics-overview',
  imports: [RouterLink, StatCard, TsIcon, TsDepthCarousel, Segmented, ChartCard, BarChart, DonutChart],
  templateUrl: './at-analytics-overview.html',
  styleUrl: './at-analytics-overview.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtAnalyticsOverview {
  protected readonly store = inject(AssetStore);
  private readonly links = inject(AssetLinks);
  private readonly theme = inject(ChartTheme);

  /** 'all', or one facility's id. */
  protected readonly scope = signal(ALL);
  protected readonly scopeOptions = computed<SegmentOption[]>(() => [
    { id: ALL, label: 'All facilities' },
    ...this.store.facilities().map((facility) => ({ id: facility.id, label: facility.short })),
  ]);

  private readonly rows = computed(() => {
    const scope = this.scope();
    const estate = this.store.estate();
    return scope === ALL ? estate : estate.filter((row) => row.facility.id === scope);
  });
  private readonly assets = computed(() => this.rows().flatMap((row) => row.assets));
  private readonly alerts = computed(() => this.rows().flatMap((row) => row.alerts));
  /** The clock the hourly chart is read in: the facility's, or the first one's across all. */
  private readonly timeZone = computed(() => (this.rows()[0] ?? this.store.estate()[0])?.facility.timeZone ?? 'UTC');
  /** Zone names, with the facility added when several facilities are on screen. */
  private readonly zoneLabels = computed(() => {
    const many = this.rows().length > 1;
    return new Map(
      this.rows().flatMap((row) => [...row.zones.values()].map((zone) => [zone.id, many ? `${zone.name} · ${row.facility.short}` : zone.name] as const)),
    );
  });
  /** Moves in the last 24 hours by the assets in scope. */
  private readonly moves = computed(() => {
    const ids = new Set(this.assets().map((asset) => asset.id));
    const since = this.store.now() - DAY;
    return this.store.allMovements().filter((move) => ids.has(move.assetId) && move.at > since);
  });

  protected readonly hasMoves = computed(() => this.moves().length > 0);

  protected readonly kpis = computed(() => {
    const assets = this.assets();
    const total = assets.length;
    const inUse = assets.filter((asset) => asset.lifecycle === 'in_use').length;
    const offline = assets.filter((asset) => this.store.connectivity(asset) === 'missing').length;
    const alerts = this.alerts();
    const urgent = alerts.filter((alert) => isUrgent(alert.severity)).length;
    const moves = this.moves();
    return {
      total: grouped(total),
      critical: `${grouped(assets.filter((asset) => asset.critical).length)} critical`,
      utilisation: String(percent(inUse, total)),
      inUse: `${grouped(inUse)} of ${grouped(total)} in use`,
      online: grouped(total - offline),
      onlineNote: offline ? `${grouped(offline)} offline` : 'All reporting',
      alerts: grouped(alerts.length),
      alertsNote: urgent ? `${grouped(urgent)} high or critical` : alerts.length ? 'None urgent' : 'All clear',
      moves: grouped(moves.length),
      movesNote: count(new Set(moves.map((move) => move.assetId)).size, 'asset') + ' moved',
    };
  });

  /** Lifecycle of the stock in scope, coloured by what the state means. */
  protected readonly statusSlices = computed<ChartSlice[]>(() => {
    const palette = this.theme.palette();
    const colour = { available: palette.success, in_use: palette.info, maintenance: palette.warning } as const;
    return (['in_use', 'available', 'maintenance'] as const)
      .map((state) => ({ label: LIFECYCLE[state].label, value: this.assets().filter((asset) => asset.lifecycle === state).length, color: colour[state] }))
      .filter((slice) => slice.value > 0);
  });

  /** Share of each category in use: low means idle stock, near 100 % means a shortage. Busiest first. */
  protected readonly utilisation = computed(() => {
    const groups = new Map<string, { label: string; total: number; inUse: number }>();
    for (const row of this.rows()) {
      for (const asset of row.assets) {
        const label = categoryMeta(row.facility.kind, asset.category).label;
        const group = groups.get(label) ?? { label, total: 0, inUse: 0 };
        group.total++;
        if (asset.lifecycle === 'in_use') group.inUse++;
        groups.set(label, group);
      }
    }
    const sorted = [...groups.values()].map((group) => ({ label: group.label, value: percent(group.inUse, group.total) })).sort((a, b) => b.value - a.value);
    return {
      categories: sorted.map((group) => group.label),
      series: [{ name: 'In use %', data: sorted.map((group) => group.value), color: this.theme.palette().info }] satisfies ChartSeries[],
    };
  });

  /** Open alerts by kind, most first. */
  protected readonly alertKinds = computed(() => {
    const counts = new Map<AlertKind, number>();
    for (const alert of this.alerts()) counts.set(alert.kind, (counts.get(alert.kind) ?? 0) + 1);
    const sorted = [...counts].sort((a, b) => b[1] - a[1]);
    return {
      categories: sorted.map(([kind]) => ALERT_KIND[kind].label),
      series: [{ name: 'Open alerts', data: sorted.map(([, value]) => value), color: this.theme.palette().danger }] satisfies ChartSeries[],
    };
  });

  /** Zone moves per hour over the last 24 hours, oldest hour first. */
  protected readonly hourly = computed(() => {
    const now = this.store.now();
    const end = Math.ceil(now / HOUR) * HOUR;
    const buckets = Array.from({ length: 24 }, () => 0);
    for (const move of this.moves()) {
      const slot = 23 - Math.floor((end - move.at) / HOUR);
      if (slot >= 0 && slot < 24) buckets[slot]++;
    }
    const zone = this.timeZone();
    return {
      categories: buckets.map((_, slot) => clock(end - (24 - slot) * HOUR, zone)),
      series: [{ name: 'Zone moves', data: buckets, color: this.theme.palette().brand }] satisfies ChartSeries[],
    };
  });

  /** Where assets arrived most in the last 24 hours. */
  protected readonly busiestZones = computed(() => {
    const arrivals = new Map<string, number>();
    for (const move of this.moves()) arrivals.set(move.toZoneId, (arrivals.get(move.toZoneId) ?? 0) + 1);
    const labels = this.zoneLabels();
    const top = [...arrivals].sort((a, b) => b[1] - a[1]).slice(0, TOP_ZONES);
    return {
      categories: top.map(([zoneId]) => labels.get(zoneId) ?? zoneId),
      series: [{ name: 'Arrivals', data: top.map(([, value]) => value), color: this.theme.palette().info }] satisfies ChartSeries[],
    };
  });

  /** Each facility side by side; shown when the dashboard covers more than one. */
  protected readonly facilities = computed(() =>
    this.rows().length < 2
      ? []
      : this.rows().map((row) => {
          const total = row.assets.length;
          const offline = row.assets.filter((asset) => this.store.connectivity(asset) === 'missing').length;
          const urgent = row.alerts.filter((alert) => isUrgent(alert.severity)).length;
          return {
            id: row.facility.id,
            name: row.facility.name,
            kind: row.facility.kind === 'warehouse' ? 'Warehouse' : 'Hospital',
            assets: grouped(total),
            utilisation: `${percent(row.assets.filter((asset) => asset.lifecycle === 'in_use').length, total)}%`,
            online: `${grouped(total - offline)} / ${grouped(total)}`,
            offline,
            readers: `${row.readers.filter((reader) => reader.online).length} / ${row.readers.length}`,
            alerts: row.alerts.length,
            urgent,
          };
        }),
  );

  /** A card links to its page only when one facility is in scope: with all of them there's no single page. */
  protected cardLink(page: AssetPage): string | null {
    return this.scope() === ALL ? null : this.links.at(this.scope(), page);
  }

  protected facilityLink(id: string): string {
    return this.links.at(id, '');
  }
}
