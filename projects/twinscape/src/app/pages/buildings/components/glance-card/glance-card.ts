import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { BuildingGlanceRow } from '../../buildings.data';
import { TsIcon } from '../../../../shared/ui/icon';

/** Key/value facts about the building; `floorPlan` reports intent for the floor-plan screen. */
@Component({
  selector: 'app-glance-card',
  imports: [TsIcon],
  host: { class: 'block min-w-0' },
  templateUrl: './glance-card.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GlanceCard {
  readonly rows = input.required<readonly BuildingGlanceRow[]>();
  readonly title = input('Building at a glance');
  readonly linkLabel = input('Floor plan');
  readonly floorPlan = output<void>();
}
