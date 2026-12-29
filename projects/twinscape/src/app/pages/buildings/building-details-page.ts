import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { BarChart, ChartCard, ChartSeries, LineChart } from '@iotility/shared-ui';
import { BuildingAlarm, StatTile, buildingBySlug } from './buildings.data';
import { ago, count, grouped } from './workspace/sb.format';

/** Alerts listed on the summary; the rest are on the Alerts page. */
const SHOWN_ALARMS = 4;
const TYPE_LABEL: Record<string, string> = { mixed: 'Mixed use', commercial: 'Commercial', residential: 'Residential', education: 'Education' };
import { StatTileComponent } from './components/stat-tile/stat-tile';
import { EsgCard } from './components/esg-card/esg-card';
import { AlarmsCard } from './components/alarms-card/alarms-card';
import { GlanceCard } from './components/glance-card/glance-card';
import { SmartBuildingStore } from './workspace/sb-store';
import { WorkspaceLinks } from './workspace/sb-links';
import { TsPageHeader } from '../../shared/ui/page-header/page-header';
import { TsIcon } from '../../shared/ui/icon';

/**
 * The Building Summary, where opening a building from the portfolio lands: the four metric tiles, ESG,
 * the occupancy and energy charts, recent alarms and the at-a-glance facts. Property facts come from the
 * portfolio record; live counts (people, alarms, devices) from the workspace, so they agree with the
 * portfolio card and the pages behind it.
 */
@Component({
  selector: 'app-building-details-page',
  imports: [TsPageHeader, TsIcon, StatTileComponent, EsgCard, AlarmsCard, GlanceCard, ChartCard, LineChart, BarChart],
  templateUrl: './building-details-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BuildingDetailsPage {
  private readonly store = inject(SmartBuildingStore);
  private readonly links = inject(WorkspaceLinks);

  protected readonly building = computed(() => buildingBySlug(this.store.buildingSlug()));
  protected readonly subtitle = computed(() => {
    const building = this.building();
    return building ? `${TYPE_LABEL[building.type] ?? building.type} · ${building.certification} · ${building.address}, ${building.location}` : '';
  });

  /** The record's tiles with the live counts laid over them, so they match the portfolio card. */
  protected readonly metrics = computed<readonly StatTile[]>(() => {
    const building = this.building();
    const metrics = (building?.metrics ?? []).map((metric) =>
      metric.label === 'Power usage' && building ? { ...metric, value: `${grouped(building.powerKw)} kW` } : metric,
    );
    const live = this.store.portfolio().find((entry) => entry.site.slug === building?.slug);
    if (!live?.devices) return metrics;
    const now: Readonly<Record<string, Pick<StatTile, 'value' | 'sub'>>> = {
      'People inside': { value: grouped(live.people), sub: live.capacity ? `of ${grouped(live.capacity)} counted capacity` : 'No people counters yet' },
      'Active alarms': { value: grouped(live.alerts), sub: `${count(live.devices - live.online, 'device')} offline` },
      'Devices online': { value: grouped(live.online), sub: `of ${grouped(live.devices)} total` },
    };
    return metrics.map((metric) => ({ ...metric, ...now[metric.label] }));
  });

  /** The building's latest open alerts, as the Alerts page lists them. */
  protected readonly alarms = computed<BuildingAlarm[]>(() =>
    this.store
      .openAlerts()
      .slice(0, SHOWN_ALARMS)
      .map((alert) => ({ title: alert.title, sub: `${alert.detail} · ${ago(alert.createdAt, this.store.now())}`, tone: alert.severity === 'critical' || alert.severity === 'high' ? 'red' : 'orange', severity: alert.severity })),
  );

  protected readonly occupancyCategories = computed(() => [...(this.building()?.occupancyChart.categories ?? [])]);
  protected readonly occupancySeries = computed<ChartSeries[]>(() => {
    const building = this.building();
    return building ? [{ name: 'People inside', data: [...building.occupancyChart.values], color: '#7c3aed' }] : [];
  });
  protected readonly energyCategories = computed(() => [...(this.building()?.energyChart.categories ?? [])]);
  protected readonly energySeries = computed<ChartSeries[]>(() => {
    const building = this.building();
    return building ? [{ name: 'Electricity', data: [...building.energyChart.values], color: '#f59e0b' }] : [];
  });

  /** Opens this building in the floor plan builder. */
  protected openFloorPlan(): void {
    this.links.go('floor-plan');
  }

  /** Opens this building's open alerts. */
  protected viewAllAlarms(): void {
    this.links.go('alerts', { status: 'open' });
  }
}
