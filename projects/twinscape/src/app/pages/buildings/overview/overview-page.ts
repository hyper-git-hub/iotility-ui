import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BarChart, ChartCard, ChartSeries, LineChart, Segmented, StatCard } from '@iotility/shared-ui';
import { TsPageHeader } from '../../../shared/ui/page-header/page-header';
import { TsFloorMap } from '../../../shared/ui/floor-map/floor-map';
import { TsIcon, segmentIcon } from '../../../shared/ui/icon';
import { SmartBuildingStore } from '../workspace/sb-store';
import { WorkspaceLinks } from '../workspace/sb-links';
import { NoPlan } from '../workspace/no-plan';
import { toFloorMap, toFloorOverlays } from '../workspace/sb-floor-map';
import { LAYER_OPTIONS, planRooms } from '../workspace/sb-plan';
import { MapLayer, Utility } from '../workspace/sb.model';
import { PERIODS, UTILITY_META, gapCount, sumSeries, usageSeries } from '../workspace/sb.utilities';
import { RUN_LABEL, SEVERITY_LABEL, ago, count, grouped } from '../workspace/sb.format';

/**
 * Overview: the building at a glance. Live cards show the latest reading and each opens its page
 * already filtered; the floor-plan preview, consumption trend and recent alerts follow the building,
 * floor and reporting period chosen in the header.
 */
@Component({
  selector: 'app-overview-page',
  imports: [RouterLink, TsPageHeader, StatCard, TsFloorMap, Segmented, TsIcon, NoPlan, ChartCard, LineChart, BarChart],
  templateUrl: './overview-page.html',
  styleUrl: './overview-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OverviewPage {
  protected readonly store = inject(SmartBuildingStore);
  protected readonly links = inject(WorkspaceLinks);
  protected readonly layerOptions = LAYER_OPTIONS;
  protected readonly severityLabel = SEVERITY_LABEL;
  protected readonly runLabel = RUN_LABEL;
  protected readonly ago = ago;
  protected readonly count = count;
  protected readonly grouped = grouped;

  protected readonly layer = signal<MapLayer>('occupancy');
  protected readonly utility = signal<Utility>('electricity');
  protected readonly utilityOptions = (['electricity', 'water', 'gas'] as Utility[]).map((id) => ({ id, label: UTILITY_META[id].label, ...segmentIcon(UTILITY_META[id].icon) }));

  protected readonly summary = this.store.summary;

  /** Live cards read today's meters whatever period is chosen (the period is for history). */
  protected readonly today = computed(() => {
    const site = this.store.site();
    this.store.now(); // refresh with the clock so "today" keeps growing
    const total = (utility: Utility) => sumSeries(usageSeries(site, utility, 'today'));
    return { electricity: total('electricity'), water: total('water'), gas: total('gas') };
  });

  protected readonly todayLabels = computed(() => {
    const today = this.today();
    return {
      electricity: grouped(today.electricity),
      water: grouped(today.water, 1),
      gas: grouped(today.gas, 1),
    };
  });

  /** Rooms only: devices are for the Building Map. */
  protected readonly plan = computed(() => toFloorMap(this.store.floor(), this.store.floorRooms(), []));
  protected readonly overlays = computed(() => toFloorOverlays(planRooms(this.store, this.store.floorRooms(), this.layer(), this.store.alerts()), this.layer()));
  protected readonly floorStats = computed(() => {
    const rooms = this.store.floorRooms().filter((room) => room.kind !== 'corridor' && room.kind !== 'core');
    const counted = rooms.filter((room) => room.people !== null);
    const lights = rooms.map((room) => this.store.lighting(room.id));
    return {
      people: counted.reduce((total, room) => total + (room.people ?? 0), 0),
      inUse: counted.filter((room) => (room.people ?? 0) > 0).length,
      rooms: rooms.length,
      lightsOn: lights.reduce((total, light) => total + light.on, 0),
      lights: lights.reduce((total, light) => total + light.total, 0),
      co2: Math.round(rooms.reduce((total, room) => total + room.co2, 0) / Math.max(1, rooms.length)),
      unavailable: rooms.filter((room) => room.source !== 'none' && room.countStatus === 'unavailable').length,
    };
  });

  protected readonly periodLabel = computed(() => PERIODS.find((period) => period.id === this.store.period())?.long ?? '');
  protected readonly trend = computed(() => usageSeries(this.store.site(), this.utility(), this.store.period()));
  protected readonly trendCategories = computed(() => this.trend().map((point) => point.label));
  protected readonly trendSeries = computed<ChartSeries[]>(() => [
    { name: `${UTILITY_META[this.utility()].label} (${UTILITY_META[this.utility()].unit})`, data: this.trend().map((point) => point.value), color: UTILITY_META[this.utility()].color },
  ]);
  protected readonly trendGaps = computed(() => gapCount(this.trend()));
  protected readonly trendTotal = computed(() => {
    const meta = UTILITY_META[this.utility()];
    return `${grouped(sumSeries(this.trend()), this.utility() === 'electricity' ? 0 : 1)} ${meta.unit}`;
  });
  protected readonly useBars = computed(() => this.store.period() === '12m' || this.store.period() === '7d');

  protected readonly recentAlerts = computed(() => this.store.openAlerts().slice(0, 5));
  protected readonly recentRuns = computed(() => {
    const names = new Map(this.store.rules().map((rule) => [rule.id, rule.name]));
    return this.store.ruleRuns().slice(0, 5).map((run) => ({ ...run, rule: names.get(run.ruleId) ?? 'Rule' }));
  });

  protected setLayer(id: string): void {
    this.layer.set(id as MapLayer);
  }
  protected setUtility(id: string): void {
    this.utility.set(id as Utility);
  }
  protected openRoom(roomId: string): void {
    this.links.go('map', { room: roomId, layer: this.layer() });
  }
  protected openAlert(id: string): void {
    this.links.go('alerts', { alert: id });
  }
}
