import { Rule } from '../workspace/sb.model';
import { clock, duration } from '../workspace/sb.format';

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Weekday and minutes-since-midnight in the building's zone. */
function localNow(at: number, timeZone: string): { day: number; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(at);
  const day = WEEKDAYS.indexOf(parts.find((part) => part.type === 'weekday')?.value ?? 'Sun');
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0) % 24;
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? 0);
  return { day, minutes: hour * 60 + minute };
}

/** "Today 14:00", "Tomorrow 07:15", "Sun 21:30", or the event a rule waits for. */
export function nextRunLabel(rule: Rule, at: number, timeZone: string): string {
  if (!rule.enabled) return 'Disabled';
  const trigger = rule.trigger;
  if (trigger.kind === 'occupancy') {
    return trigger.event === 'arrival' ? 'On arrival' : `On vacancy · ${duration(trigger.delaySec)}`;
  }
  if (!trigger.days.length) return 'No days chosen';
  const [hour, minute] = trigger.time.split(':').map(Number);
  const target = hour * 60 + minute;
  const now = localNow(at, timeZone);
  for (let offset = 0; offset <= 7; offset++) {
    const day = (now.day + offset) % 7;
    if (!trigger.days.includes(day)) continue;
    if (offset === 0 && target <= now.minutes) continue;
    const when = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : WEEKDAYS[day];
    return `${when} ${trigger.time}`;
  }
  return trigger.time;
}

/** Plain-language description of when the rule fires. */
export function triggerText(rule: Rule): string {
  const trigger = rule.trigger;
  if (trigger.kind === 'occupancy') {
    return trigger.event === 'arrival' ? 'When someone arrives (count goes from 0 to 1 or more)' : `When a room stays empty for ${duration(trigger.delaySec)}`;
  }
  const days = trigger.days.length === 7 ? 'every day' : sameDays(trigger.days, [0, 1, 2, 3, 4]) ? 'Sun–Thu' : trigger.days.map((day) => WEEKDAYS[day]).join(', ');
  return `At ${trigger.time}, ${days}`;
}

export function actionText(rule: Rule): string {
  switch (rule.action.kind) {
    case 'lights-off':
      return 'Switch lights off';
    case 'lights-on':
      return 'Switch lights on';
    default:
      return `Set thermostats to ${rule.action.value ?? 22}°C`;
  }
}

function sameDays(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && b.every((day) => a.includes(day));
}

export { clock };
