import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { AssetStore } from '../assets/workspace/at-store';
import { count, grouped } from '../buildings/workspace/sb.format';
import { PulseFigure, PulseFigures } from './pulse-figures';

/**
 * The Indoor Asset Tracker card's live figures, from the same store as the Facilities Portfolio.
 * Loaded by the chooser's @defer block, like the Buildings figures.
 */
@Component({
  selector: 'app-assets-pulse',
  imports: [PulseFigures],
  template: `<app-pulse-figures [figures]="figures()" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AssetsPulse {
  private readonly store = inject(AssetStore);

  protected readonly figures = computed<PulseFigure[]>(() => {
    const rows = this.store.portfolio();
    const sum = (pick: (row: (typeof rows)[number]) => number) =>
      rows.reduce((total, row) => total + pick(row), 0);
    const assets = sum((row) => row.assets);
    const offline = sum((row) => row.offline);
    const alerts = sum((row) => row.alerts);
    const urgent = sum((row) => row.urgent);
    return [
      {
        label: 'Assets tracked',
        value: grouped(assets),
        note: `across ${count(rows.length, 'facility', 'facilities')}`,
      },
      {
        label: 'Tags online',
        value: grouped(assets - offline),
        note: offline ? `of ${grouped(assets)} · ${grouped(offline)} offline` : `of ${grouped(assets)}, all reporting`,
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
