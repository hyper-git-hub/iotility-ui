import { DropdownOption } from '@iotility/shared-ui';
import {
  DASHCAM_MEDIA_URL,
  DashcamDeviceRecord,
  DashcamViolationRecord,
} from '../../shared/services/dashcam-api.service';
import { ReviewStatus, ViolationSeverity, ViolationType } from '../../shared/services/violations-api.service';
import { NOT_AVAILABLE, text } from '../maintenance/maintenance.data';

export { NOT_AVAILABLE };

/** Category slug, lower case with dashes: the static DashCam set below, or whatever the server sends. */
export type DashcamCategory = string;
/** The backend's one severity scale, shared with Violations. */
export type DashcamSeverity = ViolationSeverity;
export type DashcamReview = ReviewStatus;
export type ChipTone = 'success' | 'warning' | 'danger' | 'info' | 'critical' | 'brand';

export interface DashcamVehicle {
  id: string;
  plate: string;
  model: string;
  driver: string;
  cameras: string[];
  online: boolean;
  /** "Today · 14:38", or — when the server doesn't send last_seen. */
  lastSeen: string;
  speed: number | null;
  location: string;
}

/** One camera's clip or snapshot for an event. */
export interface DashcamFootage {
  /** Title Case camera name ("Front", "Cabin"). */
  camera: string;
  url: string;
}

export interface DashcamEvent {
  id: string;
  /** Violation id, as the review endpoint takes it. */
  recordId: number;
  timestamp: string;
  /** Event time in ms, for day and hour buckets; null when the API sends none. */
  time: number | null;
  eventType: string;
  /** The row's category, else the type's (#8), else grouped from the type name; null when unknown. */
  category: DashcamCategory | null;
  /** The row's severity, else the type's; null on servers without either. */
  severity: DashcamSeverity | null;
  /** null on servers that don't send review_status yet. */
  review: DashcamReview | null;
  reviewNote: string;
  driver: string;
  vehicle: string;
  fleet: string;
  job: string;
  route: string;
  location: string;
  speed: number | null;
  scoreImpact: number | null;
  device: string;
  cameras: string[];
  /** Evidence per camera: the row's media[], else the uploaded file_name as the front view. */
  footage: DashcamFootage[];
}

/** Camera views per device model, as hypernym-fms-fe's livestream channel picker offers them. */
const DEVICE_CAMERAS: Record<string, string[]> = {
  'Howen DC': ['Front', 'Cabin'],
  'BSJ EH3T SC': ['Front'],
  'BSJ EH3T DC': ['Front', 'Rear'],
  'BSJ EH13P DC': ['Front', 'Rear'],
  'BSJ EH3T TC': ['Front', 'Rear', 'Cabin'],
  'BSJ EH13P TC': ['Front', 'Rear', 'Cabin'],
  'BSJ Multiple Channel': ['Front', 'Rear'],
};

export function deviceCameras(deviceType: string | null | undefined): string[] {
  if (!deviceType) return [];
  if (deviceType.toLowerCase().startsWith('concox')) return ['Front', 'Rear'];
  return DEVICE_CAMERAS[deviceType] ?? ['Front'];
}

/** The device's camera channels (#11) when sent, else the cameras its model has. */
function cameraList(device: DashcamDeviceRecord | undefined): string[] {
  const channels = (device?.channels ?? []).map((channel) => channel?.name?.trim() ?? '').filter(Boolean);
  return channels.length ? channels.map(capitalise) : deviceCameras(device?.device_type);
}

const VIOLATION_CATEGORIES: Record<string, DashcamCategory> = {
  'eye closing': 'fatigue',
  yawning: 'fatigue',
  'fatigue alert': 'fatigue',
  calling: 'distraction',
  smoking: 'distraction',
  glancing: 'distraction',
  'camera covered': 'camera',
  'pedestrian collision': 'safety-critical',
  'lane departure': 'safety-critical',
  'too close to the vehicle ahead': 'safety-critical',
  'distance too close': 'safety-critical',
  'forward & backward collision': 'safety-critical',
};

const SEVERITIES: readonly DashcamSeverity[] = ['critical', 'high', 'medium', 'low'];
const REVIEWS: readonly DashcamReview[] = ['pending', 'acknowledged', 'confirmed', 'false_positive'];

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function capitalise(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function titleCase(value: string): string {
  return value
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => capitalise(word.toLowerCase()))
    .join(' ');
}

/** "Safety_Critical" / "safety critical" → "safety-critical", so filters and labels match one key. */
export function categorySlug(value: string | null | undefined): DashcamCategory | null {
  const slug = value?.trim().toLowerCase().replace(/[\s_]+/g, '-');
  return slug || null;
}

function severityOf(value: string | null | undefined): DashcamSeverity | null {
  const severity = value?.trim().toLowerCase() as DashcamSeverity | undefined;
  return severity && SEVERITIES.includes(severity) ? severity : null;
}

function reviewOf(value: string | null | undefined): DashcamReview | null {
  const review = value?.trim().toLowerCase().replace(/\s+/g, '_') as DashcamReview | undefined;
  return review && REVIEWS.includes(review) ? review : null;
}

/** "Today · 14:38", or "28 Oct · 14:38" for an earlier day; — for a missing or unreadable time. */
function stamp(value: string | null | undefined): string {
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isNaN(time) ? NOT_AVAILABLE : eventTimestamp(new Date(time));
}

export function toDashcamVehicle(device: DashcamDeviceRecord, events: DashcamEvent[]): DashcamVehicle {
  const plate = text(device.name);
  // Last fix: a position object, or the same fields flat on the row on some builds.
  const position: NonNullable<DashcamDeviceRecord['position']> = device.position ?? {};
  const latitude = num(position.latitude ?? device.latitude);
  const longitude = num(position.longitude ?? device.longitude);
  const place = text(position.location ?? device.location);
  return {
    id: String(device.vehicle_id),
    plate,
    model: text(device.device_type),
    driver:
      device.driver_name?.trim() ||
      (events.find((event) => event.vehicle === plate && event.driver !== NOT_AVAILABLE)?.driver ?? NOT_AVAILABLE),
    cameras: cameraList(device),
    // Servers without the live fields list only the dashcams currently available for streaming.
    online: device.online ?? true,
    lastSeen: stamp(device.last_seen),
    speed: num(position.speed ?? device.speed),
    location:
      place === NOT_AVAILABLE && latitude !== null && longitude !== null
        ? `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`
        : place,
  };
}

function eventFootage(record: DashcamViolationRecord): DashcamFootage[] {
  const media = (record.media ?? []).filter((item) => item?.url);
  if (media.length) return media.map((item) => ({ camera: titleCase(item.camera || 'front'), url: item.url }));
  return record.file_name ? [{ camera: 'Front', url: DASHCAM_MEDIA_URL + record.file_name }] : [];
}

function routeName(record: DashcamViolationRecord): string | null | undefined {
  if (record.route_name) return record.route_name;
  return typeof record.route === 'string' ? record.route : record.route?.name;
}

export function toDashcamEvent(
  record: DashcamViolationRecord,
  devices: DashcamDeviceRecord[],
  types: ViolationType[] = [],
): DashcamEvent {
  const type = record.violation_name ?? record.violation_type;
  const typeKey = type?.trim().toLowerCase() ?? '';
  const catalogType = typeKey ? types.find((item) => item.name.trim().toLowerCase() === typeKey) : undefined;
  const device = devices.find((item) => item.vehicle_id === record.vehicle);
  const time = record.event_generation_time ? new Date(record.event_generation_time).getTime() : NaN;
  return {
    id: `EVT-${record.id}`,
    recordId: Number(record.id),
    timestamp: Number.isNaN(time) ? NOT_AVAILABLE : eventTimestamp(new Date(time)),
    time: Number.isNaN(time) ? null : time,
    eventType: text(type),
    category: categorySlug(record.category) ?? categorySlug(catalogType?.category) ?? VIOLATION_CATEGORIES[typeKey] ?? null,
    severity: severityOf(record.severity) ?? severityOf(catalogType?.severity),
    review: reviewOf(record.review_status),
    reviewNote: text(record.review_note),
    driver: text(record.driver_name),
    vehicle: text(record.vehicle_name),
    fleet: text(record.fleet_name),
    job: text(record.job_name),
    route: text(routeName(record)),
    location: text(record.location),
    speed: num(record.speed),
    scoreImpact: num(record.score_impact),
    device: text(record.device_id),
    cameras: cameraList(device),
    footage: eventFootage(record),
  };
}

/** Footage views every event drawer shows, plus any extra camera the event has media for. */
export function footageCameras(event: DashcamEvent, base: readonly string[] = ['Front', 'Rear', 'Cabin', 'Side']): string[] {
  const extra = event.footage
    .map((item) => item.camera)
    .filter((camera) => !base.some((name) => name.toLowerCase() === camera.toLowerCase()));
  return [...base, ...new Set(extra)];
}

export function footageUrl(event: DashcamEvent, camera: string): string {
  return event.footage.find((item) => item.camera.toLowerCase() === camera.toLowerCase())?.url ?? '';
}

/** "Today · 14:38", or "28 Oct · 14:38" for an earlier day. */
function eventTimestamp(date: Date): string {
  const clock = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const day =
    date.toDateString() === new Date().toDateString()
      ? 'Today'
      : date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  return `${day} · ${clock}`;
}

export function initials(name: string): string {
  if (name === NOT_AVAILABLE) return NOT_AVAILABLE;
  return name
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

/** Labels for the DashCam categories; any other slug the server sends is shown Title Case. */
export const CATEGORY_LABELS: Record<string, string> = {
  'safety-critical': 'Safety Critical',
  fatigue: 'Driver Fatigue',
  distraction: 'Distraction',
  'driving-style': 'Driving Style',
  identity: 'Identity',
  camera: 'Camera',
};

export function categoryLabel(category: DashcamCategory | null): string {
  return category ? (CATEGORY_LABELS[category] ?? titleCase(category)) : NOT_AVAILABLE;
}

/**
 * Category filter: the categories of the DashCam types from GET /violation/types, else the static set,
 * plus any category the loaded events carry so every event can be filtered to.
 */
export function categoryOptions(types: ViolationType[], events: DashcamEvent[]): DropdownOption[] {
  const fromTypes = types
    .filter((type) => type.source === 'dashcam')
    .map((type) => categorySlug(type.category))
    .filter((slug): slug is string => !!slug);
  const base = fromTypes.length ? fromTypes : Object.keys(CATEGORY_LABELS);
  const fromEvents = events.map((event) => event.category).filter((slug): slug is string => !!slug);
  return [
    { id: 'all', label: 'All Categories' },
    ...[...new Set([...base, ...fromEvents])].map((id) => ({ id, label: categoryLabel(id) })),
  ];
}

export const SEVERITY_LABELS: Record<DashcamSeverity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};
export const SEVERITY_TONES: Record<DashcamSeverity, ChipTone> = {
  critical: 'critical',
  high: 'danger',
  medium: 'warning',
  low: 'info',
};
export const REVIEW_LABELS: Record<DashcamReview, string> = {
  pending: 'Unreviewed',
  acknowledged: 'Acknowledged',
  confirmed: 'Confirmed Violation',
  false_positive: 'False Positive',
};
export const REVIEW_TONES: Record<DashcamReview, ChipTone> = {
  pending: 'warning',
  acknowledged: 'success',
  confirmed: 'danger',
  false_positive: 'info',
};

export function severityLabel(severity: DashcamSeverity | null): string {
  return severity ? SEVERITY_LABELS[severity] : NOT_AVAILABLE;
}

export function reviewLabel(review: DashcamReview | null): string {
  return review ? REVIEW_LABELS[review] : NOT_AVAILABLE;
}

export const SEVERITY_OPTIONS: DropdownOption[] = [
  { id: 'all', label: 'All Severities' },
  ...SEVERITIES.map((id) => ({ id, label: SEVERITY_LABELS[id] })),
];
export const REVIEW_OPTIONS: DropdownOption[] = [
  { id: 'all', label: 'All Review Statuses' },
  ...REVIEWS.map((id) => ({ id, label: REVIEW_LABELS[id] })),
];
