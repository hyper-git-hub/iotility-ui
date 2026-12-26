import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { BuildingAlarm } from '../../buildings.data';
import { TsIcon } from '../../../../shared/ui/icon';

type Severity = NonNullable<BuildingAlarm['severity']>;

const LABEL: Record<Severity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };
const CHIP: Record<Severity, string> = { critical: 'critical', high: 'danger', medium: 'warning', low: 'info' };

/**
 * Recent alarms on a summary page, drawn like the Live Overview's alert list: a severity rail, the
 * title and place, a severity chip. A row, like "View all", opens the full alerts screen.
 */
@Component({
  selector: 'app-alarms-card',
  imports: [TsIcon],
  host: { class: 'block min-w-0' },
  templateUrl: './alarms-card.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlarmsCard {
  readonly alarms = input.required<readonly BuildingAlarm[]>();
  readonly viewAll = output<void>();

  protected severity(alarm: BuildingAlarm): Severity {
    return alarm.severity ?? (alarm.tone === 'red' ? 'high' : 'medium');
  }
  protected label(alarm: BuildingAlarm): string {
    return LABEL[this.severity(alarm)];
  }
  protected chip(alarm: BuildingAlarm): string {
    return CHIP[this.severity(alarm)];
  }
}
