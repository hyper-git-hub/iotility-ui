import { IconName } from '../../../shared/ui/icons';
import {
  AlertKind,
  AlertSeverity,
  AtRole,
  Connectivity,
  DisposalMethod,
  DisposalStatus,
  FacilityKind,
  Lifecycle,
  NotifyChannel,
  MotionState,
  SafetyNotify,
  SafetyRule,
  TrackingTech,
} from './at.model';
import { HOSPITAL_CATEGORIES, HOSPITAL_RECIPIENTS } from '../hospital/hospital.pack';
import { WAREHOUSE_CATEGORIES, WAREHOUSE_RECIPIENTS } from '../warehouse/warehouse.pack';
import { CategoryMeta } from './at.pack';

export { ago, clock, count, grouped, stamp } from '../../buildings/workspace/sb.format';

export type ChipTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral' | 'critical';

export type { CategoryMeta } from './at.pack';

/** Asset categories per industry; the registry form offers the facility's own list. */
export const CATEGORIES: Readonly<Record<FacilityKind, Readonly<Record<string, CategoryMeta>>>> = {
  hospital: HOSPITAL_CATEGORIES,
  warehouse: WAREHOUSE_CATEGORIES,
};

const OTHER_CATEGORY: CategoryMeta = { label: 'Other', icon: 'chip' };

export function categoryMeta(kind: FacilityKind, category: string): CategoryMeta {
  return CATEGORIES[kind][category] ?? OTHER_CATEGORY;
}

/** Only assets on their way out carry a lifecycle chip; an active asset shows its connectivity instead. */
export const LIFECYCLE: Readonly<Record<Lifecycle, { label: string; tone: ChipTone }>> = {
  active: { label: 'Active', tone: 'success' },
  'pending_disposal': { label: 'Pending disposal', tone: 'warning' },
  retired: { label: 'Retired', tone: 'neutral' },
};

/** Categories drawn and filtered as vehicles (the map's Vehicles layer); their tags report motion. */
export const VEHICLE_CATEGORIES: ReadonlySet<string> = new Set(['forklift']);

export const isVehicle = (asset: { readonly category: string }) => VEHICLE_CATEGORIES.has(asset.category);

/** Whether an asset is on the move, the only state indoor tracking reports besides where it is. */
export const MOTION: Readonly<Record<MotionState, { label: string; tone: ChipTone }>> = {
  moving: { label: 'Moving', tone: 'success' },
  stationary: { label: 'Stationary', tone: 'neutral' },
};

/** "3 h 20 min" from a duration. */
export function hoursLabel(ms: number): string {
  const minutes = Math.floor(ms / MIN);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const NOTIFY_CHANNEL: Readonly<Record<NotifyChannel, string>> = { app: 'In-app pop-up', email: 'Email' };

/** What each kind of safety rule watches for. */
export const RULE: Readonly<Record<SafetyRule, { label: string; hint: string; icon: IconName }>> = {
  enter: { label: 'Enter', hint: 'Alert when something enters these zones', icon: 'shield' },
  exit: { label: 'Exit', hint: 'Alert when something leaves these zones', icon: 'door' },
};

/** Roles a safety rule can notify, per facility kind. */
export const NOTIFY_RECIPIENTS: Readonly<Record<FacilityKind, readonly string[]>> = {
  hospital: HOSPITAL_RECIPIENTS,
  warehouse: WAREHOUSE_RECIPIENTS,
};

/** "Security desk, Shift supervisor · In-app pop-up, Email" */
export function notifyLabel(notify: SafetyNotify): string {
  return `${notify.recipients.join(', ')} · ${notify.channels.map((channel) => NOTIFY_CHANNEL[channel]).join(', ')}`;
}

/** One vocabulary for assets, people and readers: online while reporting, offline after the threshold. */
export const CONNECTIVITY: Readonly<Record<Connectivity, { label: string; tone: ChipTone; hint: string }>> = {
  online: { label: 'Online', tone: 'success', hint: 'Reporting within the threshold set in Settings' },
  offline: { label: 'Offline', tone: 'danger', hint: 'No report within the threshold set in Settings' },
};

/** How each tracking technology locates a tag; `radius` (metres) is drawn as its accuracy halo on the map. */
export const TECH: Readonly<Record<TrackingTech, { label: string; accuracy: string; live: boolean; radius: number | null; reader: string }>> = {
  ble: { label: 'BLE', accuracy: 'Zone level', live: true, radius: 4, reader: 'BLE gateway' },
  rfid: { label: 'RFID', accuracy: 'Read at gates', live: false, radius: null, reader: 'RFID gate' },
};

export const TECHS: readonly TrackingTech[] = ['ble', 'rfid'];

export const ALERT_KIND: Readonly<Record<AlertKind, { label: string; icon: IconName; hint: string }>> = {
  geofence: { label: 'Zone breach', icon: 'shield', hint: 'An asset or person entered or left the zones of a safety rule' },
  proximity: { label: 'Vehicle near people', icon: 'forklift', hint: 'A moving vehicle shares a work zone with people on foot' },
  wander: { label: 'Left safe area', icon: 'user', hint: 'A tagged person left the zones they must stay in' },
  offline: { label: 'Asset offline', icon: 'wifiOff', hint: 'An asset stopped reporting for longer than the offline threshold' },
  warranty: { label: 'Warranty ending', icon: 'calendar', hint: 'An asset\'s warranty ends within the reminder window' },
  reader: { label: 'Reader offline', icon: 'sensor', hint: 'A reader stopped sending heartbeats, so tags near it can\'t be located' },
};

export const ALERT_KINDS = Object.keys(ALERT_KIND) as readonly AlertKind[];

export const SEVERITY: Readonly<Record<AlertSeverity, string>> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };

export const DISPOSAL_METHOD: Readonly<Record<DisposalMethod, string>> = {
  recycle: 'Recycle',
  sell: 'Sell',
  donate: 'Donate',
  scrap: 'Scrap',
  return: 'Return to vendor',
};

export const DISPOSAL_STATUS: Readonly<Record<DisposalStatus, { label: string; tone: ChipTone }>> = {
  requested: { label: 'Awaiting approval', tone: 'warning' },
  approved: { label: 'Approved', tone: 'info' },
  rejected: { label: 'Rejected', tone: 'neutral' },
  completed: { label: 'Disposed', tone: 'success' },
};

export const ROLE: Readonly<Record<AtRole, { label: string; description: string }>> = {
  admin: { label: 'Administrator', description: 'Everything, including disposals and settings' },
  manager: { label: 'Asset manager', description: 'Register and edit assets, manage rules and request disposal' },
  viewer: { label: 'Viewer', description: 'Find assets and read history' },
};

export const DAY = 86_400_000;
const MIN = 60_000;

/** Whole days from `now` to `at`; negative when it has passed. */
export function daysUntil(at: number, now: number): number {
  return Math.ceil((at - now) / DAY);
}

export function dueLabel(at: number, now: number): string {
  const days = daysUntil(at, now);
  if (days === 0) return 'Due today';
  return days > 0 ? `In ${days} ${days === 1 ? 'day' : 'days'}` : `${-days} ${days === -1 ? 'day' : 'days'} overdue`;
}

export function money(value: number, currency: string): string {
  return `${currency} ${Math.round(value).toLocaleString()}`;
}

export function shortDate(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone }).format(at);
}

/** Minimal CSV writer (quotes every cell) shared by the registry export and reports. */
export function toCsv(rows: readonly (readonly (string | number)[])[]): string {
  return rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
}

export function downloadText(name: string, text: string, type = 'text/csv'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** Parses a CSV with a header row into records keyed by lower-case header. Handles quoted cells. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  const [head, ...body] = rows;
  if (!head) return [];
  const keys = head.map((key) => key.trim().toLowerCase());
  return body.map((values) => Object.fromEntries(keys.map((key, index) => [key, (values[index] ?? '').trim()])));
}
