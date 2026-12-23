import { AlertSeverity, CommandOutcome, Device, Role, RoomKind, RunOutcome } from './sb.model';

const MIN = 60_000;

/** "just now", "4 min ago", "3 h ago", "2 d ago". */
export function ago(at: number, now = Date.now()): string {
  const diff = Math.max(0, now - at);
  if (diff < 45_000) return 'just now';
  if (diff < 60 * MIN) return `${Math.round(diff / MIN)} min ago`;
  if (diff < 24 * 60 * MIN) return `${Math.round(diff / (60 * MIN))} h ago`;
  return `${Math.round(diff / (24 * 60 * MIN))} d ago`;
}

/** "in 1 h 35 min", "in 12 min". */
export function until(at: number, now = Date.now()): string {
  const diff = Math.max(0, at - now);
  const minutes = Math.round(diff / MIN);
  if (minutes < 1) return 'in under a minute';
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `in ${hours} h ${rest} min` : `in ${hours} h`;
}

/** Clock time in the building's own zone, e.g. "14:05". */
export function clock(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(at);
}

/** "7 Dec, 14:05" in the building's zone. */
export function stamp(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(at);
}

/** "7 Dec 2026" in the building's zone. */
export function day(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(at);
}

export function mmss(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

export function grouped(value: number, decimals = 0): string {
  return value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Vacancy delays read the way people say them: "90 s", "5 min", "1 h", "1 h 30 min". */
export function duration(seconds: number): string {
  if (seconds < 120) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** "1 room", "1,284 rooms": a grouped count with the right plural. */
export function count(value: number, one: string, many = `${one}s`): string {
  return `${grouped(value)} ${value === 1 ? one : many}`;
}

export const SEVERITY_LABEL: Record<AlertSeverity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

export const ROOM_KIND_LABEL: Record<RoomKind, string> = {
  living: 'Living room',
  dining: 'Dining room',
  kitchen: 'Kitchen',
  bedroom: 'Bedroom',
  bathroom: 'Bathroom',
  wardrobe: 'Walk-in closet',
  laundry: 'Laundry',
  storage: 'Storage',
  balcony: 'Balcony or terrace',
  garage: 'Garage',
  office: 'Office',
  meeting: 'Meeting room',
  'open-plan': 'Open plan',
  boardroom: 'Boardroom',
  focus: 'Focus room',
  lobby: 'Lobby',
  pantry: 'Pantry',
  restroom: 'Restroom',
  server: 'Server room',
  core: 'Stairs & lifts',
  corridor: 'Corridor',
  site: 'Site boundary',
  building: 'Building footprint',
  gate: 'Gate',
  road: 'Road',
  path: 'Footpath',
  plaza: 'Plaza',
  lawn: 'Lawn',
  water: 'Water',
  trees: 'Trees',
  parking: 'Parking',
  sports: 'Sports ground',
};

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Administrator',
  operator: 'Facility operator',
  viewer: 'Viewer',
};

export const OUTCOME_LABEL: Record<CommandOutcome, string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  failed: 'Failed',
  unconfirmed: 'Unconfirmed',
};

export const RUN_LABEL: Record<RunOutcome, string> = {
  success: 'Succeeded',
  partial: 'Partly applied',
  skipped: 'Skipped',
  failed: 'Failed',
};

/** The one-line "current state" a device shows in lists. */
export function deviceStateText(device: Device): string {
  const state = device.state;
  switch (device.type) {
    case 'light':
      return state.on ? `On · ${state.level ?? 100}%` : 'Off';
    case 'switch':
    case 'socket':
      return state.on ? 'On' : 'Off';
    case 'thermostat':
      return `Set ${state.setpoint ?? '—'}°C`;
    case 'fire-detector':
      return state.alarm ? 'In alarm' : 'Normal';
    case 'occupancy-camera':
    case 'occupancy-sensor':
      return state.reading === undefined ? 'No count' : 'Counting';
    default:
      return device.connectivity === 'online' ? 'Reporting' : 'Silent';
  }
}

/** Latest reading with its unit, or an em dash when the device reports none. */
export function deviceReadingText(device: Device): string {
  const state = device.state;
  if (device.type === 'thermostat') return state.temperature === undefined ? '—' : `${state.temperature.toFixed(1)}°C`;
  if (device.type === 'light') return state.on ? `${state.level ?? 100}% output` : '0% output';
  if (state.reading === undefined) return '—';
  if (state.unit === 'people') return `${state.reading} ${state.reading === 1 ? 'person' : 'people'}`;
  if (state.unit === 'kWh' || state.unit === 'm³') return `${grouped(state.reading)} ${state.unit} today`;
  return `${grouped(state.reading)} ${state.unit ?? ''}`.trim();
}

/** Air-quality band from CO₂, used by the map layer and the room panel. */
export function airBand(co2: number): { label: string; tone: 'good' | 'fair' | 'poor' } {
  if (co2 < 800) return { label: 'Good', tone: 'good' };
  if (co2 < 1100) return { label: 'Fair', tone: 'fair' };
  return { label: 'Poor', tone: 'poor' };
}
