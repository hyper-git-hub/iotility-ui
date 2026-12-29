import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { StatCard, StatCardTone } from '@iotility/shared-ui';
import { StatTone, StatTile } from '../../buildings.data';
import { TsIcon } from '../../../../shared/ui/icon';

/**
 * Tile tones as the shared stat card's semantic tones: colour sits on the icon only, and the value
 * turns red or green only for danger or success, the same as the Live Overview's cards.
 */
const TONES: Record<StatTone, StatCardTone> = {
  purple: 'brand',
  blue: 'info',
  emerald: 'success',
  red: 'danger',
  amber: 'warning',
};

/** A summary page's headline figure, drawn by the shared `ui-stat-card`. */
@Component({
  selector: 'app-stat-tile',
  imports: [StatCard, TsIcon],
  host: { class: 'block min-w-0' },
  template: `
    <ui-stat-card [label]="tile().label" [value]="tile().value" [sub]="tile().sub" [tone]="tone()">
      <ts-icon stat-card-icon [name]="tile().icon" />
    </ui-stat-card>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatTileComponent {
  readonly tile = input.required<StatTile>();

  protected readonly tone = computed(() => TONES[this.tile().tone]);
}
