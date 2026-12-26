import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TsIcon } from '../../../shared/ui/icon';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { ago, grouped } from '../workspace/at.format';
import { BuildingAlarm, BuildingGlanceRow, StatTile } from '../../buildings/buildings.data';
import { StatTileComponent } from '../../buildings/components/stat-tile/stat-tile';
import { AlarmsCard } from '../../buildings/components/alarms-card/alarms-card';
import { GlanceCard } from '../../buildings/components/glance-card/glance-card';

const KIND_LABEL = { hospital: 'Hospital', warehouse: 'Warehouse' } as const;
/** Alerts listed on the summary; the rest are on the Alerts page. */
const SHOWN_ALERTS = 4;

/**
 * The Facility Overview, where opening a facility from the portfolio lands: the same tiles, alerts and
 * at-a-glance facts as the Building Summary, from the facility's live tracking state.
 */
@Component({
  selector: 'at-summary-page',
  imports: [AtPageHeader, TsIcon, StatTileComponent, AlarmsCard, GlanceCard],
  template: `
    <at-page-header title="Facility Overview" [subtitle]="subtitle()">
      <button header-actions type="button" class="ui-btn ui-btn-primary" (click)="links.go('map')"><ts-icon name="map" />Open Live Map</button>
    </at-page-header>
    <div class="flex flex-col gap-5 p-4 sm:p-6">
      <div class="ui-stagger grid grid-cols-2 gap-4 xl:grid-cols-4">
        @for (tile of tiles(); track tile.label) {
          <app-stat-tile [style.--i]="$index" [tile]="tile" />
        }
      </div>
      <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <app-alarms-card [alarms]="alarms()" (viewAll)="links.go('alerts', { status: 'open' })" />
        <app-glance-card title="Facility at a glance" linkLabel="Live map" [rows]="glance()" (floorPlan)="links.go('map')" />
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtSummaryPage {
  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);

  private readonly row = computed(() => this.store.portfolio().find((entry) => entry.facility.id === this.store.facilityId()));
  protected readonly subtitle = computed(() => `${KIND_LABEL[this.store.kind()]} · ${this.store.facility().address}`);

  protected readonly tiles = computed<StatTile[]>(() => {
    const summary = this.store.summary();
    const row = this.row();
    const online = summary.total - summary.missing;
    return [
      { label: 'Assets tracked', value: grouped(summary.total), sub: `${row?.critical ?? 0} critical`, tone: 'purple', icon: 'cube' },
      { label: 'In use', value: grouped(summary.inUse), sub: `${grouped(summary.available)} available`, tone: 'blue', icon: 'people' },
      { label: 'Tags online', value: grouped(online), sub: summary.missing ? `${grouped(summary.missing)} offline` : 'All reporting', tone: 'emerald', icon: 'sensor' },
      { label: 'Open alerts', value: grouped(summary.alerts), sub: summary.critical ? `${grouped(summary.critical)} critical` : 'None critical', tone: 'red', icon: 'warning' },
    ];
  });

  protected readonly alarms = computed<BuildingAlarm[]>(() =>
    this.store
      .openAlerts()
      .slice(0, SHOWN_ALERTS)
      .map((alert) => ({
        title: alert.title,
        sub: `${alert.detail} · ${ago(alert.createdAt, this.store.now())}`,
        tone: alert.severity === 'critical' || alert.severity === 'high' ? 'red' : 'orange',
        severity: alert.severity,
      })),
  );

  protected readonly glance = computed<BuildingGlanceRow[]>(() => {
    const row = this.row();
    const facility = this.store.facility();
    const summary = this.store.summary();
    const vehicles = this.store.vehicles();
    return [
      { label: 'Type', value: KIND_LABEL[facility.kind] },
      { label: 'Floors', value: String(row?.floors ?? 0) },
      { label: 'Zones', value: String(row?.zones ?? 0) },
      { label: 'Readers online', value: `${row?.readersOnline ?? 0} of ${row?.readers ?? 0}` },
      { label: 'People tracked', value: String(row?.people ?? 0) },
      ...(vehicles.total ? [{ label: 'Forklifts switched on', value: `${vehicles.on} of ${vehicles.total}` }] : []),
      { label: 'In maintenance', value: String(summary.maintenance) },
      { label: 'Service due soon', value: String(row?.serviceDue ?? 0) },
    ];
  });
}
