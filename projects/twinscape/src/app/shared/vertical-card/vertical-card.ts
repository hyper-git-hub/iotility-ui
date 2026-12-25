import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { SpotlightBorder, StatusBadge } from '@iotility/shared-ui';
import { Vertical, canOpenVertical } from '../verticals/vertical.model';
import { TsIcon } from '../ui/icon';

/**
 * One vertical in the Twinscape chooser. Presentational: it renders a Vertical and reports the
 * user's open action, so the container owns navigation and the availability decision.
 */
@Component({
  selector: 'app-vertical-card',
  imports: [TsIcon, SpotlightBorder, StatusBadge],
  templateUrl: './vertical-card.html',
  styleUrl: './vertical-card.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VerticalCard {
  readonly vertical = input.required<Vertical>();
  readonly open = output<Vertical>();

  protected readonly openable = computed(() => canOpenVertical(this.vertical()));
  protected readonly statusLabel = computed(() => (this.openable() ? 'Live' : 'Phase 2'));
}
