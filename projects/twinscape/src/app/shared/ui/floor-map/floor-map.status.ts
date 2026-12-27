import { FloorDeviceState, FloorMapDevice } from './floor-map.model';

/** The mark a state adds to its pin, so no state is told apart by colour alone. */
export type FloorPinBadge = 'alert' | 'pause' | 'unknown' | null;

export interface FloorDeviceStateMeta {
  readonly label: string;
  /** Higher is worse: a count shows its worst member's state. */
  readonly rank: number;
  readonly badge: FloorPinBadge;
}

/**
 * The status palette's states. Normal pins stay quiet; each other state differs in colour and in
 * shape: idle has a pause mark, an uncertain position a dashed outline and "?", a tag not seen is a
 * hollow pin, and an alert is red with a ring and "!".
 */
export const FLOOR_DEVICE_STATES: Readonly<Record<FloorDeviceState, FloorDeviceStateMeta>> = {
  normal: { label: 'Normal', rank: 0, badge: null },
  idle: { label: 'Idle', rank: 1, badge: 'pause' },
  stale: { label: 'Position uncertain', rank: 2, badge: 'unknown' },
  offline: { label: 'Not seen', rank: 3, badge: null },
  alarm: { label: 'Alert', rank: 4, badge: 'alert' },
};

/** A device's state: its own when given, else alarm, then not seen, else normal. Off isn't an exception. */
export function deviceState(device: Pick<FloorMapDevice, 'state' | 'alarm' | 'online'>): FloorDeviceState {
  if (device.state) return device.state;
  if (device.alarm) return 'alarm';
  if (!device.online) return 'offline';
  return 'normal';
}

/** The worst of several states, for a count of devices. */
export function worstState(states: Iterable<FloorDeviceState>): FloorDeviceState {
  let worst: FloorDeviceState = 'normal';
  for (const state of states) if (FLOOR_DEVICE_STATES[state].rank > FLOOR_DEVICE_STATES[worst].rank) worst = state;
  return worst;
}

/** Devices alarmed now that weren't before; nothing on the first look (a page load isn't news). */
export function newlyAlarmed(before: ReadonlySet<string> | null, now: ReadonlySet<string>): string[] {
  if (!before) return [];
  return [...now].filter((id) => !before.has(id));
}
