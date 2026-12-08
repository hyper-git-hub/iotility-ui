import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { BuildingAlarm } from '../../buildings.data';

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

const ALARM_ICONS: Record<BuildingAlarm['tone'], string> = {
  orange: 'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1zM12 8v4M12 16h.01',
  red: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4M12 17h.01',
};

/** Recent alarms list; `viewAll` reports intent for the full alarms screen. */
@Component({
  selector: 'app-alarms-card',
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
  protected iconPath(tone: BuildingAlarm['tone']): string {
    return ALARM_ICONS[tone];
  }
}
