import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { BarChart, ChartCard, ChartSeries, LineChart } from '@iotility/shared-ui';
import { Building, StatTile, buildingBySlug } from './buildings.data';
import { count, grouped } from './workspace/sb.format';
import { StatTileComponent } from './components/stat-tile/stat-tile';
import { EsgCard } from './components/esg-card/esg-card';
import { AlarmsCard } from './components/alarms-card/alarms-card';
import { GlanceCard } from './components/glance-card/glance-card';
import { SmartBuildingStore } from './workspace/sb-store';
import { WorkspaceLinks } from './workspace/sb-links';

/**
 * One building's overview: identity bar, the four metric tiles, ESG, the occupancy and
 * energy charts, recent alarms and the at-a-glance facts. Everything is mock data until
 * the buildings API lands.
 */
@Component({
  selector: 'app-building-details-page',
  imports: [StatTileComponent, EsgCard, AlarmsCard, GlanceCard, ChartCard, LineChart, BarChart],
  templateUrl: './building-details-page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BuildingDetailsPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly store = inject(SmartBuildingStore);
  private readonly links = inject(WorkspaceLinks);
  private readonly slug = toSignal(this.route.paramMap.pipe(map((params) => params.get('slug'))), {
    initialValue: '',
  });

  protected readonly building = computed(() => buildingBySlug(this.slug() ?? ''));

  /** The demo records carry their own figures; a building added here shows what its floors report. */
  protected readonly metrics = computed<readonly StatTile[]>(() => {
    const metrics = this.building()?.metrics ?? [];
    const live = this.store.portfolio().find((entry) => entry.site.slug === this.slug());
    if (!live?.site.commissioning || !live.devices) return metrics;
    const now: Readonly<Record<string, Pick<StatTile, 'value' | 'sub'>>> = {
      'People inside': { value: grouped(live.people), sub: live.capacity ? `of ${grouped(live.capacity)} capacity` : 'No people counters yet' },
      'Active alarms': { value: grouped(live.alerts), sub: `${count(live.devices - live.online, 'device')} offline` },
      'Devices online': { value: grouped(live.online), sub: `of ${grouped(live.devices)} total` },
    };
    return metrics.map((metric) => ({ ...metric, ...now[metric.label] }));
  });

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
    this.focusBuilding();
    this.links.go('floor-plan');
  }

  /** Opens this building's open alerts. */
  protected viewAllAlarms(): void {
    this.focusBuilding();
    this.links.go('alerts', { status: 'open' });
  }

  private focusBuilding(): void {
    const slug = this.slug();
    if (slug) this.store.setBuilding(slug);
  }

  protected goBack(): void {
    void this.router.navigate(['..'], { relativeTo: this.route });
  }
}
