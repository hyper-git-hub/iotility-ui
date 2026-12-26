import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { SpotlightBorder, StatusBadge } from '@iotility/shared-ui';
import { Vertical, VerticalIcon } from '../verticals/vertical.model';
import { TsIcon } from '../ui/icon';
import { IconName } from '../ui/icons';

const ICON: Record<VerticalIcon, IconName> = { building: 'building', city: 'globe', asset: 'cube' };

/** The Twinscape icon that stands for a vertical. */
export function verticalIcon(vertical: Vertical): IconName {
  return ICON[vertical.icon];
}

/**
 * One live vertical in the Twinscape chooser. Presentational: it renders the vertical, projects its
 * live figures, and reports the open action, so the container owns navigation. The whole card is
 * the open button's hit area; the button stays the single focusable control.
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

  protected readonly icon = computed(() => verticalIcon(this.vertical()));
  protected readonly headingId = computed(() => `vertical-${this.vertical().id}`);
}
