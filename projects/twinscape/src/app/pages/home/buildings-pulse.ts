import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { SmartBuildingStore } from '../buildings/workspace/sb-store';
import { campusGroups } from '../buildings/workspace/sb.campus';
import { count, grouped } from '../buildings/workspace/sb.format';
import { PulseFigure, PulseFigures } from './pulse-figures';

/**
 * The Buildings card's live figures, from the same store as the Buildings Portfolio. Loaded by the
 * chooser's @defer block, so the store (and its seed) stays out of the chooser's first paint.
 */
@Component({
  selector: 'app-buildings-pulse',
  imports: [PulseFigures],
  template: `<app-pulse-figures [figures]="figures()" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BuildingsPulse {
  private readonly store = inject(SmartBuildingStore);

  protected readonly figures = computed<PulseFigure[]>(() => {
    const rows = this.store.portfolio();
    const sum = (pick: (row: (typeof rows)[number]) => number) =>
      rows.reduce((total, row) => total + pick(row), 0);
    const sites = campusGroups(this.store.sites()).length;
    const devices = sum((row) => row.devices);
    const offline = devices - sum((row) => row.online);
    const alerts = sum((row) => row.alerts);
    const urgent = sum((row) => row.urgent);
    return [
      { label: 'Buildings', value: grouped(rows.length), note: `across ${count(sites, 'site')}` },
      {
        label: 'Devices online',
        value: grouped(devices - offline),
        note: offline ? `of ${grouped(devices)} · ${grouped(offline)} offline` : `of ${grouped(devices)}, all reporting`,
        tone: offline ? 'warn' : undefined,
      },
      {
        label: 'Open alerts',
        value: grouped(alerts),
        note: urgent ? `${grouped(urgent)} high or critical` : alerts ? 'None urgent' : 'All clear',
        tone: urgent ? 'danger' : undefined,
      },
    ];
  });
}
