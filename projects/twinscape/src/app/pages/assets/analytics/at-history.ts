import { AssetStore } from '../workspace/at-store';
import { isVehicle } from '../workspace/at.format';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** The windows Analytics offers; `custom` takes a from–to date range. */
export type AnalyticsRange = 'today' | '7d' | '30d' | 'custom';
/** The safety events Analytics charts: the alerts that are about where things and people are. */
export type SafetyKind = 'geofence' | 'proximity' | 'wander';
export const SAFETY_KINDS: readonly SafetyKind[] = ['geofence', 'proximity', 'wander'];

export interface HistoryBucket {
  readonly start: number;
  readonly end: number;
  readonly label: string;
  /** Tracked assets that were online and offline over the bucket (the latest bucket is live). */
  readonly online: number;
  readonly offline: number;
  /** Share of reader time online in the bucket, 0–100. */
  readonly readerUptime: number;
  /** Zone moves by assets, and doorway reads of people. */
  readonly moves: number;
  readonly reads: number;
  readonly events: Readonly<Record<SafetyKind, number>>;
}

export interface HistoryWindow {
  readonly from: number;
  readonly to: number;
  readonly grain: 'hour' | 'day';
}

/** The longest custom range, in days. */
export const MAX_RANGE_DAYS = 90;

/** The window a range covers: the last 24 hours by the hour, or whole days up to today. */
export function windowOf(range: AnalyticsRange, now: number, custom: { from: string; to: string } | null): HistoryWindow {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  if (range === 'today') {
    const end = Math.ceil(now / HOUR) * HOUR;
    return { from: end - 24 * HOUR, to: end, grain: 'hour' };
  }
  if (range === 'custom' && custom) {
    const from = new Date(`${custom.from}T00:00:00`).getTime();
    const to = new Date(`${custom.to}T00:00:00`).getTime() + DAY;
    return { from, to: Math.min(to, midnight + DAY), grain: 'day' };
  }
  const days = range === '7d' ? 7 : 30;
  return { from: midnight - (days - 1) * DAY, to: midnight + DAY, grain: 'day' };
}

/** Deterministic noise per facility and bucket, so the history reads the same on every visit. */
function noise(seed: string): () => number {
  let state = 2166136261;
  for (let i = 0; i < seed.length; i++) state = Math.imul(state ^ seed.charCodeAt(i), 16777619);
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507);
    state = Math.imul(state ^ (state >>> 13), 3266489909);
    return ((state ^= state >>> 16) >>> 0) / 4294967296;
  };
}

/** Busier on weekdays and in working hours, as a warehouse floor is. */
function activity(at: number, grain: 'hour' | 'day'): number {
  const date = new Date(at);
  const weekend = date.getDay() === 0 || date.getDay() === 6;
  if (grain === 'day') return weekend ? 0.45 : 1;
  const hour = date.getHours();
  const shift = hour >= 7 && hour < 19 ? 1 : hour >= 19 && hour < 23 ? 0.55 : 0.18;
  return shift * (weekend ? 0.5 : 1);
}

/**
 * The open facility's tracking history, bucket by bucket. What the tracker recorded is used as it is:
 * zone moves, doorway reads and alerts raised in the window, reader outages since their last
 * heartbeat, and the live state for the latest bucket. Older stretches the demo has no recordings for
 * are filled in deterministically around today's figures, so the charts look the same on every visit
 * and the newest bucket always agrees with the rest of the app.
 */
export function buildHistory(store: AssetStore, window: HistoryWindow): HistoryBucket[] {
  const now = store.now();
  const facility = store.facility();
  const assets = store.activeAssets();
  const readers = store.readers();
  const people = store.people();
  const summary = store.summary();
  const step = window.grain === 'hour' ? HOUR : DAY;
  const hours = step / HOUR;

  // What the tracker actually holds, and how far back it goes.
  const moves = store.movements();
  const ids = new Set(people.map((person) => person.id));
  const visits = store.allVisits().filter((visit) => ids.has(visit.personId));
  const recordedFrom = Math.min(now - DAY, ...moves.map((move) => move.at), ...visits.map((visit) => visit.enteredAt));
  const alerts = store.alerts().filter((alert): alert is typeof alert & { kind: SafetyKind } => (SAFETY_KINDS as readonly string[]).includes(alert.kind));

  // Typical rates, from the last day of recordings.
  const movesPerHour = Math.max(0.6, moves.filter((move) => move.at > now - DAY).length / 24);
  const readsPerHour = Math.max(0.4, visits.filter((visit) => visit.enteredAt > now - DAY).length / 24);
  const offlineShare = summary.total ? summary.offline / summary.total : 0;
  const canBreach = store.safetyZones().some((rule) => rule.active);
  const hasVehicles = assets.some(isVehicle);
  const hasPatients = people.some((person) => person.allowedZoneIds?.length);
  const limit = store.thresholds().readerOfflineAfterMin * 60_000;

  const buckets: HistoryBucket[] = [];
  const format = new Intl.DateTimeFormat('en-GB', window.grain === 'hour' ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' });
  for (let start = window.from; start < window.to; start += step) {
    const end = Math.min(start + step, window.to);
    const random = noise(`${facility.id}:${window.grain}:${start}`);
    const live = end > now;
    const recorded = start >= recordedFrom;
    const pace = activity(start, window.grain);

    // Reader uptime: real outages (silent since their last heartbeat) wherever they reach back; the
    // odd historical dip, an outage since fixed, on older days.
    const realUptime = readers.length
      ? (readers.reduce((sum, reader) => {
          const down = reader.lastHeartbeatAt + limit;
          const span = Math.min(end, now) - start;
          if (span <= 0) return sum + 1;
          const offlineFor = Math.max(0, Math.min(end, now) - Math.max(start, down));
          return sum + (store.readerStatus(reader) === 'offline' ? 1 - offlineFor / span : 1);
        }, 0) /
          readers.length) *
        100
      : 100;
    const outage = !recorded && random() < 0.11;
    const uptime = recorded || live ? realUptime : Math.max(82, 100 - (outage ? 6 + random() * 9 : random() * 1.2));

    // Online and offline: live in the newest bucket; around today's share before, worse when readers were down.
    const total = assets.length;
    const offline = live ? summary.offline : Math.min(total, Math.round(total * Math.max(0, offlineShare * (0.6 + random() * 0.8) + (100 - uptime) / 140)));

    // Activity and safety events: what was recorded, else the typical rate for the time of day or week.
    const synth = (rate: number) => Math.round(rate * hours * pace * (0.75 + random() * 0.5));
    const moveCount = recorded ? moves.filter((move) => move.at >= start && move.at < end).length : synth(movesPerHour);
    const readCount = recorded ? visits.filter((visit) => visit.enteredAt >= start && visit.enteredAt < end).length : synth(readsPerHour);
    const events = {} as Record<SafetyKind, number>;
    for (const kind of SAFETY_KINDS) {
      const possible = kind === 'geofence' ? canBreach : kind === 'proximity' ? hasVehicles && people.length > 0 : hasPatients;
      if (recorded) events[kind] = alerts.filter((alert) => alert.kind === kind && alert.createdAt >= start && alert.createdAt < end).length;
      else events[kind] = possible ? Math.floor(random() * (kind === 'proximity' ? 4 : 3) * pace * Math.min(1, hours / 24 + 0.2)) : 0;
    }

    buckets.push({ start, end, label: format.format(start), online: total - offline, offline, readerUptime: Math.round(uptime * 10) / 10, moves: moveCount, reads: readCount, events });
  }
  return buckets;
}
