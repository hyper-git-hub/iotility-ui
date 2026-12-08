import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { BuildingGlanceRow } from '../../buildings.data';

/** Key/value facts about the building; `floorPlan` reports intent for the floor-plan screen. */
@Component({
  selector: 'app-glance-card',
  host: { class: 'block min-w-0' },
  templateUrl: './glance-card.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GlanceCard {
  readonly rows = input.required<readonly BuildingGlanceRow[]>();
  readonly floorPlan = output<void>();
}
