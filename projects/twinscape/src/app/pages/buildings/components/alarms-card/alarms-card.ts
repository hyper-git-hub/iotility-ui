import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { BuildingAlarm } from '../../buildings.data';
import { TsIcon } from '../../../../shared/ui/icon';
import { IconName } from '../../../../shared/ui/icons';

const ALARM_STYLES: Record<BuildingAlarm['tone'], { readonly row: string; readonly title: string; readonly icon: string }> = {
  orange: {
    row: 'border-orange-200 bg-orange-50 dark:border-orange-800 dark:bg-orange-900/20',
    title: 'text-orange-700 dark:text-orange-300',
    icon: 'text-orange-500',
  },
  red: {
    row: 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-900/20',
    title: 'text-red-700 dark:text-red-300',
    icon: 'text-red-500',
  },
};

const ALARM_ICONS: Record<BuildingAlarm['tone'], IconName> = { orange: 'shield', red: 'warning' };

/** Recent alarms list; `viewAll` reports intent for the full alarms screen. */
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

  protected rowClass(tone: BuildingAlarm['tone']): string {
    return `flex items-center gap-2 rounded-xl border p-2.5 ${ALARM_STYLES[tone].row}`;
  }
  protected titleClass(tone: BuildingAlarm['tone']): string {
    return `text-xs font-medium ${ALARM_STYLES[tone].title}`;
  }
  protected iconClass(tone: BuildingAlarm['tone']): string {
    return `size-[13px] shrink-0 ${ALARM_STYLES[tone].icon}`;
  }
  protected iconPath(tone: BuildingAlarm['tone']): IconName {
    return ALARM_ICONS[tone];
  }
}
