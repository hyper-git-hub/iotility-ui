import { DropdownOption } from '@iotility/shared-ui';
import { RouteAllocationRecord, RouteApiRecord } from '../../shared/services/routes-api.service';
import { NOT_AVAILABLE, text } from '../maintenance/maintenance.data';

export { NOT_AVAILABLE };

export type RunStatus = 'Scheduled' | 'En Route' | 'Delayed' | 'On Time' | 'Completed' | 'Aborted' | 'Cancelled';
export interface RouteRecord {
  recordId: number;
  id: string;
  name: string;
  start: string;
  end: string;
  stops: number;
  distance: string;
  duration: string;
  fleet: string;
  template: string;
  compliance: string;
  runs: number;
  stopList: RouteStop[];
  /** Planned road path as [lat, lng] pairs. */
  path: [number, number][];
}
export interface RunRecord {
  recordId: number;
  id: string;
  routeRecordId: number | null;
  route: string;
  driver: string;
  vehicle: string;
  status: RunStatus;
  dispatch: string;
  scheduled: string;
  stops: string;
  compliance: string;
  deviations: string;
}
export interface RouteStop { name: string; address: string; dwell: string; }

export const STATUS_OPTIONS: DropdownOption[] = [
  { id: 'all', label: 'All statuses' },
  { id: 'Scheduled', label: 'Scheduled' },
  { id: 'En Route', label: 'En Route' },
  { id: 'Completed', label: 'Completed' },
  { id: 'Cancelled', label: 'Cancelled' },
];

/** Status chip → the runs list's status filter word. */
export const STATUS_QUERY: Record<string, string> = { Scheduled: 'scheduled', 'En Route': 'en-route', Completed: 'completed', Cancelled: 'cancelled' };

/** job_status → run status; 7 is cancelled by the user, 4 aborted. */
const RUN_STATUS: Record<number, RunStatus> = { 1: 'Scheduled', 2: 'En Route', 3: 'Completed', 4: 'Aborted', 5: 'Delayed', 6: 'On Time', 7: 'Cancelled' };
const DISPATCH_MODE: Record<string, string> = { manual: 'Manual', suggested: 'Suggested', auto: 'Auto' };

export const routeCode = (id: number | null | undefined) => (id == null ? NOT_AVAILABLE : `RT-${String(id).padStart(3, '0')}`);

/** Binds what GET /api/route sends; anything it doesn't is "—". */
export function toRouteRecord(route: RouteApiRecord): RouteRecord {
  const subroutes = route.subroutes ?? [];
  return {
    recordId: route.id,
    id: routeCode(route.id),
    name: text(route.name),
    start: place(route.origin_name),
    end: place(route.destination_name),
    stops: route.no_of_stops ?? route.stops?.length ?? 0,
    distance: kilometres(route.distance),
    duration: minutes(route.estimated_arrival ?? route.travel_duration),
    fleet: route.fleet_name?.trim() || 'Unassigned',
    template: route.is_template ? 'Yes' : 'No',
    compliance: percent(route.avg_compliance),
    runs: route.route_allocations?.length ?? 0,
    stopList: [
      { name: place(route.origin_name), address: 'Start point', dwell: NOT_AVAILABLE },
      ...(route.stops ?? []).map((_, index) => ({
        name: text(route.stop_names?.[index]?.stop_name) === NOT_AVAILABLE ? `Stop ${index + 1}` : place(route.stop_names?.[index]?.stop_name),
        address: `Stop ${index + 1}`,
        dwell: subroutes[index]?.stay_time != null ? `${subroutes[index].stay_time}min` : NOT_AVAILABLE,
      })),
      { name: place(route.destination_name), address: 'End point', dwell: NOT_AVAILABLE },
    ],
    path: route.polyline ? decodePolyline(route.polyline) : [],
  };
}

export function runStatus(run: RouteAllocationRecord): RunStatus {
  return RUN_STATUS[run.job_status ?? -1] ?? 'Scheduled';
}

export function toRunRecord(run: RouteAllocationRecord): RunRecord {
  const stops = run.no_of_stops != null ? String(run.no_of_stops) : NOT_AVAILABLE;
  return {
    recordId: run.id,
    id: `RUN-${run.id}`,
    routeRecordId: run.route ?? null,
    route: text(run.route_name),
    driver: text(run.driver_name),
    vehicle: text(run.vehicle_name),
    status: runStatus(run),
    dispatch: dispatchLabel(run.dispatch_mode),
    scheduled: formatDateTime(run.start_date),
    stops: run.stops_completed != null ? `${run.stops_completed}/${stops}` : stops,
    compliance: percent(run.compliance_score),
    deviations: run.deviation_count != null ? String(run.deviation_count) : NOT_AVAILABLE,
  };
}

export function dispatchLabel(mode: string | null | undefined): string {
  return DISPATCH_MODE[mode ?? ''] ?? NOT_AVAILABLE;
}

export function percent(value: number | null | undefined): string {
  return value == null ? NOT_AVAILABLE : `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`;
}

/** ISO 8601 UTC → "10 Dec 06:00" in the viewer's time zone. */
export function formatDateTime(value: string | null | undefined): string {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return NOT_AVAILABLE;
  return `${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

/** The API keeps full addresses; the UI shows the first part, like hypernym-fms-fe. */
function place(value: string | null | undefined): string {
  return text(value?.split(',')[0]);
}

function kilometres(metres: number | null): string {
  return metres == null ? NOT_AVAILABLE : `${(metres / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} km`;
}

function minutes(value: number | null): string {
  if (value == null) return NOT_AVAILABLE;
  const total = Math.round(value);
  return total >= 60 ? `${Math.floor(total / 60)}h ${total % 60}m` : `${total}m`;
}

/** Google encoded polyline (precision 5) → [lat, lng] pairs. */
export function decodePolyline(encoded: string): [number, number][] {
  const points: [number, number][] = [];
  let index = 0, lat = 0, lng = 0;
  const next = () => {
    let shift = 0, result = 0, byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += next();
    lng += next();
    points.push([lat / 1e5, lng / 1e5]);
  }
  return points;
}

/** [lat, lng] pairs → Google encoded polyline (precision 5). */
export function encodePolyline(path: [number, number][]): string {
  let output = '', previousLat = 0, previousLng = 0;
  const encode = (value: number) => {
    let current = value < 0 ? ~(value << 1) : value << 1;
    let chunk = '';
    while (current >= 0x20) {
      chunk += String.fromCharCode((0x20 | (current & 0x1f)) + 63);
      current >>= 5;
    }
    return chunk + String.fromCharCode(current + 63);
  };
  for (const [latitude, longitude] of path) {
    const lat = Math.round(latitude * 1e5), lng = Math.round(longitude * 1e5);
    output += encode(lat - previousLat) + encode(lng - previousLng);
    previousLat = lat;
    previousLng = lng;
  }
  return output;
}

/**
 * Stretches of the driven path farther than `tolerance` metres from the planned one, the same corridor the API
 * scores compliance with. Each stretch keeps its neighbouring on-route points so it joins the actual line.
 */
export function offRouteSegments(actual: [number, number][], planned: [number, number][], tolerance: number): [number, number][][] {
  if (actual.length < 2 || planned.length < 2) return [];
  // Flat metres around the route are accurate enough at corridor scale.
  const [lat0] = planned[0];
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110540;
  const xy = ([lat, lng]: [number, number]) => [lng * kx, lat * ky];
  const plan = planned.map(xy);
  const offRoute = (point: [number, number]) => {
    const [px, py] = xy(point);
    for (let index = 1; index < plan.length; index++) {
      const [ax, ay] = plan[index - 1], [bx, by] = plan[index];
      const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
      const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
      if (Math.hypot(px - (ax + t * dx), py - (ay + t * dy)) <= tolerance) return false;
    }
    return true;
  };
  const segments: [number, number][][] = [];
  let current: [number, number][] | null = null;
  for (let index = 0; index < actual.length; index++) {
    const point = actual[index];
    if (offRoute(point)) {
      current ??= index > 0 ? [actual[index - 1]] : [];
      current.push(point);
    } else if (current) {
      current.push(point);
      segments.push(current);
      current = null;
    }
  }
  if (current) segments.push(current);
  return segments.filter((segment) => segment.length > 1);
}

/** Local "YYYY-MM-DDTHH:mm" (date picker value) → UTC "yyyy-MM-dd HH:mm:ss"; the API reads dates without a zone as UTC. */
export function toUtcDateTime(value: string | Date): string {
  return new Date(value).toISOString().slice(0, 19).replace('T', ' ');
}

/** ISO 8601 UTC → local "YYYY-MM-DDTHH:mm" (date picker value). */
export function toPickerValue(value: string | Date): string {
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${localDate(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** The viewer's calendar date as "YYYY-MM-DD" (sent with time_zone). */
export function localDate(date = new Date()): string {
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
