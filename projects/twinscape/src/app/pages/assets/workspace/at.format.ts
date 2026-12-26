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
  PowerState,
  SafetyNotify,
  TrackingTech,
  WorkOrderKind,
  WorkOrderStatus,
} from './at.model';

export { ago, clock, count, grouped, stamp } from '../../buildings/workspace/sb.format';

export type ChipTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral' | 'critical';

export interface CategoryMeta {
  readonly label: string;
  readonly icon: IconName;
}

/** Asset categories per industry; the registry form offers the facility's own list. */
export const CATEGORIES: Readonly<Record<FacilityKind, Readonly<Record<string, CategoryMeta>>>> = {
  hospital: {
    bed: { label: 'Bed', icon: 'bed' },
    'infusion-pump': { label: 'Infusion pump', icon: 'infusion' },
    ventilator: { label: 'Ventilator', icon: 'lungs' },
    defibrillator: { label: 'Defibrillator', icon: 'heartPulse' },
    monitor: { label: 'Patient monitor', icon: 'monitor' },
    ultrasound: { label: 'Ultrasound', icon: 'ultrasound' },
    wheelchair: { label: 'Wheelchair', icon: 'wheelchair' },
    stretcher: { label: 'Stretcher', icon: 'stretcher' },
  },
  warehouse: {
    pallet: { label: 'Pallet', icon: 'pallet' },
    cage: { label: 'Roll cage', icon: 'rollCage' },
    container: { label: 'Container', icon: 'container' },
    forklift: { label: 'Forklift', icon: 'forklift' },
    scanner: { label: 'Handheld scanner', icon: 'scanner' },
    tool: { label: 'Tool kit', icon: 'wrench' },
  },
};

const OTHER_CATEGORY: CategoryMeta = { label: 'Other', icon: 'chip' };

export function categoryMeta(kind: FacilityKind, category: string): CategoryMeta {
  return CATEGORIES[kind][category] ?? OTHER_CATEGORY;
}

export const LIFECYCLE: Readonly<Record<Lifecycle, { label: string; tone: ChipTone }>> = {
  available: { label: 'Available', tone: 'success' },
  'in_use': { label: 'In use', tone: 'info' },
  maintenance: { label: 'Maintenance', tone: 'warning' },
  'pending_disposal': { label: 'Pending disposal', tone: 'neutral' },
  retired: { label: 'Retired', tone: 'neutral' },
};

/** Categories that report ignition, so they show on/off; the rest are unpowered or untracked. */
export const POWERED_CATEGORIES: ReadonlySet<string> = new Set(['forklift']);

/** `label` stands alone (chips, map); `short` sits under an "Ignition" heading. */
export const POWER: Readonly<Record<PowerState, { label: string; short: string; tone: ChipTone }>> = {
  moving: { label: 'Ignition on · moving', short: 'On · moving', tone: 'success' },
  idle: { label: 'Ignition on · idle', short: 'On · idle', tone: 'warning' },
  off: { label: 'Ignition off', short: 'Off', tone: 'neutral' },
};

/** "3 h 20 min" from a duration. */
export function hoursLabel(ms: number): string {
  const minutes = Math.floor(ms / MIN);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const NOTIFY_CHANNEL: Readonly<Record<NotifyChannel, string>> = { app: 'In-app pop-up', email: 'Email', sms: 'SMS' };

/** Roles a safety rule can notify, per facility kind. */
export const NOTIFY_RECIPIENTS: Readonly<Record<FacilityKind, readonly string[]>> = {
  hospital: ['Security desk', 'Charge nurse', 'Biomedical team', 'Facility manager'],
  warehouse: ['Security desk', 'Shift supervisor', 'Safety officer', 'Facility manager'],
};

/** "Security desk, Shift supervisor · In-app pop-up, SMS" */
export function notifyLabel(notify: SafetyNotify): string {
  return `${notify.recipients.join(', ')} · ${notify.channels.map((channel) => NOTIFY_CHANNEL[channel]).join(', ')}`;
}

export const CONNECTIVITY: Readonly<Record<Connectivity, { label: string; tone: ChipTone }>> = {
  online: { label: 'Seen', tone: 'success' },
  uncertain: { label: 'Uncertain', tone: 'warning' },
  missing: { label: 'Offline', tone: 'danger' },
};

export const TECH: Readonly<Record<TrackingTech, { label: string; accuracy: string; live: boolean }>> = {
  uwb: { label: 'UWB', accuracy: '10–30 cm', live: true },
  ble: { label: 'BLE', accuracy: 'Room level', live: true },
  rfid: { label: 'RFID', accuracy: 'Read at gates', live: false },
  barcode: { label: 'Barcode / QR', accuracy: 'Last scan', live: false },
};

export const ALERT_KIND: Readonly<Record<AlertKind, { label: string; icon: IconName }>> = {
  geofence: { label: 'Zone breach', icon: 'shield' },
  wander: { label: 'Patient left safe zone', icon: 'user' },
  missing: { label: 'Offline asset', icon: 'search' },
  battery: { label: 'Low battery', icon: 'power' },
  overdue: { label: 'Overdue return', icon: 'clock' },
  service: { label: 'Service due', icon: 'sliders' },
  warranty: { label: 'Warranty ending', icon: 'calendar' },
  wms: { label: 'WMS location conflict', icon: 'copy' },
  reader: { label: 'Reader offline', icon: 'wifiOff' },
};

export const SEVERITY: Readonly<Record<AlertSeverity, string>> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };

export const WORK_KIND: Readonly<Record<WorkOrderKind, string>> = { preventive: 'Preventive', corrective: 'Repair', calibration: 'Calibration' };

export const WORK_STATUS: Readonly<Record<WorkOrderStatus, { label: string; tone: ChipTone }>> = {
  scheduled: { label: 'Scheduled', tone: 'info' },
  'in-progress': { label: 'In progress', tone: 'warning' },
  done: { label: 'Done', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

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
  manager: { label: 'Asset manager', description: 'Register, check out, maintain and request disposal' },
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
