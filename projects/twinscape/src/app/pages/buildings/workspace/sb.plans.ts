import { DeviceType, RoomCorner, RoomKind, RoomShape } from './sb.model';

/**
 * What the floor plan editor edits: the rooms and devices of one floor, without any live state.
 * Everything here is pure, so a plan can be drafted, compared, copied and published as plain JSON.
 */

/** Plans are drawn in this box, whatever the building's real size. */
export const PLAN_W = 1000;
export const PLAN_H = 560;
export const MIN_ROOM_W = 40;
export const MIN_ROOM_H = 30;
const GRID = 4;

/** Colour-changing lights are lights to the building, but are picked separately in the editor. */
export type PlanDeviceType = DeviceType | 'color-light';

export interface PlannedRoom {
  readonly id: string;
  readonly name: string;
  readonly kind: RoomKind;
  readonly capacity: number;
  readonly shape: RoomShape;
  /** Corner points in order, from the shape's top left. A room without them is a plain rectangle. */
  readonly corners?: readonly PlanPoint[];
}

export interface PlannedDevice {
  /** The device's own ID, as printed on it or given by its gateway. */
  readonly id: string;
  readonly name: string;
  readonly type: PlanDeviceType;
  readonly roomId: string | null;
  /** Where it hangs. Without one, the map finds it a place in its room. */
  readonly position?: PlanPoint;
}

export interface FloorPlan {
  readonly rooms: readonly PlannedRoom[];
  readonly devices: readonly PlannedDevice[];
}

export interface PlanPoint {
  readonly x: number;
  readonly y: number;
}

export const EMPTY_PLAN: FloorPlan = { rooms: [], devices: [] };

/** Meters serve a whole floor, so they don't need a room. */
export const isMeter = (type: string) => type.endsWith('-meter');
export const isUnplaced = (device: PlannedDevice) => !device.roomId && !device.position && !isMeter(device.type);
export const samePlan = (a: FloorPlan, b: FloorPlan) => JSON.stringify(a) === JSON.stringify(b);

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

// ── Shapes ────────────────────────────────────────────────────────────────────────────────────────

type Outlined = Pick<PlannedRoom, 'shape' | 'corners'>;

/** Corner points in order, for drawing and for the floor map. */
export function roomOutline({ shape: { x, y, w, h }, corners }: Outlined): PlanPoint[] {
  if (corners) return corners.map((corner) => ({ x: x + corner.x, y: y + corner.y }));
  return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
}

/** The room's floor as upright rectangles: one, or more when it has extra corners. */
export function roomRects(room: Outlined): RoomShape[] {
  if (!room.corners) return [room.shape];
  const points = roomOutline(room);
  const sides = points.map((from, at) => ({ from, to: points[(at + 1) % points.length] })).filter(({ from, to }) => from.x === to.x);
  const levels = [...new Set(points.map((point) => point.y))].sort((a, b) => a - b);
  return levels.slice(1).flatMap((bottom, index) => {
    const y = levels[index];
    const edges = sides.filter(({ from, to }) => Math.min(from.y, to.y) <= y && Math.max(from.y, to.y) >= bottom).map(({ from }) => from.x).sort((a, b) => a - b);
    return edges.flatMap((x, at) => (at % 2 ? [] : [{ x, y, w: edges[at + 1] - x, h: bottom - y }]));
  });
}

/** A room from its corner points; points along a straight wall are left out. */
export function fromOutline(points: readonly PlanPoint[]): Outlined {
  const near = (at: number) => points[(at + points.length) % points.length];
  const turns = points.filter(({ x, y }, at) => !((near(at - 1).x === x && near(at + 1).x === x) || (near(at - 1).y === y && near(at + 1).y === y)));
  const x = Math.min(...turns.map((point) => point.x));
  const y = Math.min(...turns.map((point) => point.y));
  const shape = { x, y, w: Math.max(...turns.map((point) => point.x)) - x, h: Math.max(...turns.map((point) => point.y)) - y };
  return turns.length > 4 ? { shape, corners: turns.map((point) => ({ x: point.x - x, y: point.y - y })) } : { shape, corners: undefined };
}

/** Stretches a room, with all its corners, into another box. */
export function stretchRoom({ shape, corners }: Outlined, next: RoomShape): Outlined {
  return { shape: next, corners: corners?.map(({ x, y }) => ({ x: Math.round((x * next.w) / shape.w), y: Math.round((y * next.h) / shape.h) })) };
}

/** Moves one corner with the two walls that meet there; null when the walls would cross or the room gets too small. */
export function moveCorner(room: Outlined, index: number, to: PlanPoint): Outlined | null {
  const points = roomOutline(room);
  const from = points[index];
  const before = (index + points.length - 1) % points.length;
  const after = (index + 1) % points.length;
  const moved = points.map((point, at) => {
    if (at === index) return to;
    if (at !== before && at !== after) return point;
    return point.x === from.x ? { ...point, x: to.x } : { ...point, y: to.y };
  });
  const next = fromOutline(moved);
  return next.shape.w >= MIN_ROOM_W && next.shape.h >= MIN_ROOM_H && !crosses(moved) ? next : null;
}

/** Do walls that are not neighbours touch? */
function crosses(points: readonly PlanPoint[]): boolean {
  const walls = points.map((from, at) => {
    const to = points[(at + 1) % points.length];
    return { x0: Math.min(from.x, to.x), x1: Math.max(from.x, to.x), y0: Math.min(from.y, to.y), y1: Math.max(from.y, to.y) };
  });
  return walls.some((a, at) => walls.some((b, other) => other > at + 1 && !(at === 0 && other === walls.length - 1) && a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1));
}

/** An L-shape: the box with a part of one corner left out. */
export function lShape({ w, h }: RoomShape, corner: RoomCorner, out = { w: w * 0.4, h: h * 0.4 }): PlanPoint[] {
  const [west, north] = [corner[1] === 'w', corner[0] === 'n'];
  const inner = { x: Math.round(west ? out.w : w - out.w), y: Math.round(north ? out.h : h - out.h) };
  const end = { x: west ? 0 : w, y: north ? 0 : h };
  const box = { nw: { x: 0, y: 0 }, ne: { x: w, y: 0 }, se: { x: w, y: h }, sw: { x: 0, y: h } };
  const step = [{ x: end.x, y: inner.y }, inner, { x: inner.x, y: end.y }];
  return (['nw', 'ne', 'se', 'sw'] as const).flatMap((id) => (id !== corner ? [box[id]] : corner === 'nw' || corner === 'se' ? step : step.reverse()));
}

/** The corner an L-shaped room misses. */
export function missingCorner({ shape: { w, h }, corners }: Outlined): RoomCorner | null {
  if (corners?.length !== 6) return null;
  const has = (x: number, y: number) => corners.some((corner) => corner.x === x && corner.y === y);
  return !has(0, 0) ? 'nw' : !has(w, 0) ? 'ne' : !has(0, h) ? 'sw' : !has(w, h) ? 'se' : null;
}

const touches = (a: RoomShape, b: RoomShape) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const holds = (rect: RoomShape, { x, y }: PlanPoint) => x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;

export function roomsOverlap(a: PlannedRoom, b: PlannedRoom): boolean {
  return roomRects(a).some((one) => roomRects(b).some((other) => touches(one, other)));
}

/** The room at a point; the last drawn wins where rooms overlap. */
export function roomAt(plan: FloorPlan, point: PlanPoint): PlannedRoom | undefined {
  return [...plan.rooms].reverse().find((room) => roomRects(room).some((rect) => holds(rect, point)));
}

// ── Snapping ──────────────────────────────────────────────────────────────────────────────────────

export interface SnapLines {
  readonly x: readonly number[];
  readonly y: readonly number[];
}

/** Every wall on the floor, and the edges of the sheet. */
export function snapLines(plan: FloorPlan, exceptId?: string): SnapLines {
  const points = plan.rooms.filter((room) => room.id !== exceptId).flatMap(roomOutline);
  return { x: [...new Set([0, PLAN_W, ...points.map((point) => point.x)])], y: [...new Set([0, PLAN_H, ...points.map((point) => point.y)])] };
}

function nearest(value: number, lines: readonly number[], reach: number): number | null {
  const line = lines.reduce((best, at) => (Math.abs(at - value) < Math.abs(best - value) ? at : best), Infinity);
  return Math.abs(line - value) <= reach ? line : null;
}

/** Puts one edge on the closest wall within reach, otherwise on the grid. */
export function snapEdge(value: number, lines: readonly number[], reach: number): number {
  return nearest(value, lines, reach) ?? Math.round(value / GRID) * GRID;
}

/** Moves a span so that whichever of its two ends is closest to a wall lands on it. */
export function snapSpan(start: number, length: number, lines: readonly number[], reach: number, limit: number): number {
  const offsets = [start, start + length].flatMap((edge) => {
    const line = nearest(edge, lines, reach);
    return line === null ? [] : [line - edge];
  });
  const offset = offsets.sort((a, b) => Math.abs(a) - Math.abs(b))[0];
  return clamp(offset === undefined ? Math.round(start / GRID) * GRID : start + offset, 0, limit - length);
}

// ── Editing ───────────────────────────────────────────────────────────────────────────────────────

/** Devices follow the walls: one whose room no longer surrounds it joins the room it is now in, or goes back to the tray. */
function rehome(plan: FloorPlan): FloorPlan {
  const rooms = new Set(plan.rooms.map((room) => room.id));
  return {
    ...plan,
    devices: plan.devices.map((device) => {
      if (device.position) {
        const room = roomAt(plan, device.position);
        if (room) return room.id === device.roomId ? device : { ...device, roomId: room.id };
        return { ...device, roomId: null, position: undefined };
      }
      return device.roomId && !rooms.has(device.roomId) ? { ...device, roomId: null } : device;
    }),
  };
}

export function addRoom(plan: FloorPlan, room: PlannedRoom): FloorPlan {
  return rehome({ ...plan, rooms: [...plan.rooms, room] });
}

/** Swaps all rooms at once; devices stay where they hang when a new room surrounds them. */
export function replaceRooms(plan: FloorPlan, rooms: readonly PlannedRoom[]): FloorPlan {
  return rehome({ ...plan, rooms });
}

export function updateRoom(plan: FloorPlan, id: string, patch: Partial<Omit<PlannedRoom, 'id'>>): FloorPlan {
  return rehome({ ...plan, rooms: plan.rooms.map((room) => (room.id === id ? { ...room, ...patch } : room)) });
}

/** Moves a room and everything hanging in it. */
export function moveRoom(plan: FloorPlan, id: string, x: number, y: number): FloorPlan {
  const room = plan.rooms.find((entry) => entry.id === id);
  if (!room) return plan;
  const dx = x - room.shape.x;
  const dy = y - room.shape.y;
  return {
    rooms: plan.rooms.map((entry) => (entry === room ? { ...room, shape: { ...room.shape, x, y } } : entry)),
    devices: plan.devices.map((device) => (device.roomId === id && device.position ? { ...device, position: { x: device.position.x + dx, y: device.position.y + dy } } : device)),
  };
}

export function removeRoom(plan: FloorPlan, id: string): FloorPlan {
  return {
    rooms: plan.rooms.filter((room) => room.id !== id),
    devices: plan.devices.map((device) => (device.roomId === id ? { ...device, roomId: null, position: undefined } : device)),
  };
}

/** Hangs a device at a point; outside every room nothing changes. */
export function placeDevice(plan: FloorPlan, id: string, point: PlanPoint): FloorPlan {
  const room = roomAt(plan, point);
  if (!room) return plan;
  const position = { x: Math.round(point.x), y: Math.round(point.y) };
  return { ...plan, devices: plan.devices.map((device) => (device.id === id ? { ...device, roomId: room.id, position } : device)) };
}

export function updateDevice(plan: FloorPlan, id: string, patch: Partial<PlannedDevice>): FloorPlan {
  return { ...plan, devices: plan.devices.map((device) => (device.id === id ? { ...device, ...patch } : device)) };
}

/** "Meeting Room 2" when "Meeting Room" is taken. */
export function uniqueName(base: string, taken: readonly string[]): string {
  const names = new Set(taken.map((name) => name.toLowerCase()));
  if (!names.has(base.toLowerCase())) return base;
  let number = 2;
  while (names.has(`${base} ${number}`.toLowerCase())) number++;
  return `${base} ${number}`;
}

/** The same floor again with its own room and device IDs, e.g. for a typical office level. */
export function copyPlan(plan: FloorPlan, withDevices: boolean, roomId: () => string, deviceId: () => string): FloorPlan {
  const ids = new Map(plan.rooms.map((room) => [room.id, roomId()]));
  return {
    rooms: plan.rooms.map((room) => ({ ...room, id: ids.get(room.id) ?? room.id })),
    devices: withDevices ? plan.devices.map((device) => ({ ...device, id: deviceId(), roomId: device.roomId && (ids.get(device.roomId) ?? null) })) : [],
  };
}

// ── Stairs and lifts ──────────────────────────────────────────────────────────────────────────────

export const coresOf = (plan: FloorPlan) => plan.rooms.filter((room) => room.kind === 'core');

/** Stairs and lifts run straight up, so every floor should have them in the same place. */
export function coresAlign(a: FloorPlan, b: FloorPlan): boolean {
  const footprint = (plan: FloorPlan) => JSON.stringify(coresOf(plan).map((core) => roomOutline(core).map(({ x, y }) => [x, y])).sort());
  return footprint(a) === footprint(b);
}

/** Replaces this floor's stairs and lifts with the ones on another floor, keeping existing IDs and their devices. */
export function matchCores(plan: FloorPlan, reference: FloorPlan, roomId: () => string): FloorPlan {
  const cores = [...coresOf(reference)];
  const rooms = plan.rooms.flatMap((room) => {
    if (room.kind !== 'core') return [room];
    const core = cores.shift();
    return core ? [{ ...room, shape: core.shape, corners: core.corners }] : [];
  });
  return rehome({ ...plan, rooms: [...rooms, ...cores.map((core) => ({ ...core, id: roomId() }))] });
}

// ── Checks ────────────────────────────────────────────────────────────────────────────────────────

export interface PlanIssue {
  /** Errors stop a plan from being published; warnings don't. */
  readonly level: 'error' | 'warning';
  readonly text: string;
  readonly roomIds?: readonly string[];
}

/** `usedElsewhere` says where a device ID is already in use, or nothing when it is free. */
export function checkPlan(plan: FloorPlan, usedElsewhere: (deviceId: string) => string | undefined = () => undefined): PlanIssue[] {
  const issues: PlanIssue[] = [];
  if (!plan.rooms.length) issues.push({ level: 'error', text: 'Draw at least one room' });
  plan.rooms.forEach((room, index) => {
    for (const other of plan.rooms.slice(index + 1)) {
      if (roomsOverlap(room, other)) issues.push({ level: 'error', text: `${room.name} and ${other.name} overlap`, roomIds: [room.id, other.id] });
    }
  });
  const seen = new Set<string>();
  for (const { id } of plan.devices) {
    const where = seen.has(id) ? 'twice on this floor' : usedElsewhere(id);
    if (where) issues.push({ level: 'error', text: `Device ID ${id} is used ${where}` });
    seen.add(id);
  }
  const unplaced = plan.devices.filter(isUnplaced).length;
  if (unplaced) issues.push({ level: 'warning', text: `${unplaced} ${unplaced === 1 ? 'device is' : 'devices are'} not on the plan yet` });
  return issues;
}

// ── Device lists ──────────────────────────────────────────────────────────────────────────────────

/** Splits one CSV line; quoted cells may contain commas. */
function cells(line: string): string[] {
  return [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(([, quoted, plain]) => (quoted?.replaceAll('""', '"') ?? plain ?? '').trim());
}

export interface DeviceImport {
  readonly devices: readonly PlannedDevice[];
  readonly skipped: readonly string[];
}

/**
 * Reads an installer's device list: `name`, `type` and optionally `room` and `id` columns. A device
 * whose room is on the plan goes straight into it; the rest wait to be placed.
 */
export function parseDeviceList(csv: string, plan: FloorPlan, types: Readonly<Record<string, PlanDeviceType>>, newId: () => string): DeviceImport {
  const [head, ...lines] = csv.replace(/^﻿/, '').split(/\r?\n/).filter((line) => line.trim());
  const columns = cells(head ?? '').map((name) => name.toLowerCase());
  const at = { name: columns.indexOf('name'), type: columns.indexOf('type'), room: columns.indexOf('room'), id: columns.indexOf('id') };
  if (at.name < 0 || at.type < 0) return { devices: [], skipped: ['The first line must name the columns, with at least “name” and “type”'] };
  const rooms = new Map(plan.rooms.map((room) => [room.name.toLowerCase(), room.id]));
  const taken = new Set(plan.devices.map((device) => device.id));
  const devices: PlannedDevice[] = [];
  const skipped: string[] = [];
  lines.forEach((line, index) => {
    const row = cells(line);
    const label = `Line ${index + 2}`;
    const type = types[(row[at.type] ?? '').toLowerCase()];
    const id = row[at.id] || newId();
    if (!row[at.name]) skipped.push(`${label}: no name`);
    else if (!type) skipped.push(`${label}: unknown type “${row[at.type] ?? ''}”`);
    else if (taken.has(id)) skipped.push(`${label}: ID ${id} is already on this floor`);
    else {
      taken.add(id);
      devices.push({ id, name: row[at.name], type, roomId: rooms.get((row[at.room] ?? '').toLowerCase()) ?? null });
    }
  });
  return { devices, skipped };
}
