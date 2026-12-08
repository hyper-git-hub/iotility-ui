import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { BuildingEsg } from '../../buildings.data';

/** The ESG & Sustainability panel: provenance note plus the four live tiles. */
@Component({
  selector: 'app-esg-card',
  host: { class: 'block min-w-0' },
  templateUrl: './esg-card.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EsgCard {
  readonly esg = input.required<BuildingEsg>();

  protected scoreTone(): string {
    return this.esg().scoreTone === 'amber' ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400';
  }
}
