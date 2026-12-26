import { boundsOf, clampBend, contains, flatten, rightOf, selfCrosses, sharedArea, signedArea, wallMiddle } from '../../../shared/ui/floor-map/floor-map.outline';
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
  readonly corners?: readonly RoomPoint[];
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

/** A room corner; `bend` curves the wall from it to the next corner (see OutlinePoint). */
export interface RoomPoint extends PlanPoint {
  readonly bend?: number;
}

export const EMPTY_PLAN: FloorPlan = { rooms: [], devices: [] };

/** Meters serve a whole floor, so they don't need a room. */
export const isMeter = (type: string) => type.endsWith('-meter');
export const isUnplaced = (device: PlannedDevice) => !device.roomId && !device.position && !isMeter(device.type);
export const samePlan = (a: FloorPlan, b: FloorPlan) => JSON.stringify(a) === JSON.stringify(b);

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

// ── Shapes ────────────────────────────────────────────────────────────────────────────────────────

type Outlined = Pick<PlannedRoom, 'shape' | 'corners'>;

/** Below this floor area a shape is a sliver, not a room. */
const MIN_AREA = MIN_ROOM_W * MIN_ROOM_H * 0.5;
/** Two rooms may share this much floor before they count as overlapping: what drawing by hand leaves along a shared slanted wall. */
const OVERLAP_SLACK = 0.015;
/** A wall bent less than this is straight. */
const MIN_BEND = 3;
/** How far a quarter circle bulges out, as a share of its straight length. */
const QUARTER = (1 - Math.SQRT1_2) / Math.SQRT2;

/** Corner points in order, for drawing and for the floor map. */
export function roomOutline({ shape: { x, y, w, h }, corners }: Outlined): RoomPoint[] {
  if (corners) return corners.map((corner) => ({ ...corner, x: x + corner.x, y: y + corner.y }));
  return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
}

/** The outline with its curves followed by short straight lines. */
export const roomPolygon = (room: Outlined): PlanPoint[] => flatten(roomOutline(room));

export const roomArea = (room: Outlined): number => Math.abs(signedArea(roomPolygon(room)));

/** Straight walls in line with each other are one wall. */
function withoutStraightPoints(points: readonly RoomPoint[]): RoomPoint[] {
  const kept = points.filter((point, at) => {
    const before = points[(at + points.length - 1) % points.length];
    const after = points[(at + 1) % points.length];
    if (before.bend || point.bend) return true;
    const turn = (point.x - before.x) * (after.y - point.y) - (point.y - before.y) * (after.x - point.x);
    return Math.abs(turn) > 0.5 * Math.hypot(after.x - before.x, after.y - before.y);
  });
  return withoutRepeats(kept);
}

const withoutRepeats = (points: readonly RoomPoint[]) => points.filter((point, at) => at === 0 || point.x !== points[at - 1].x || point.y !== points[at - 1].y);

const isBox = (points: readonly RoomPoint[]) =>
  points.length === 4 && points.every((point, at) => !point.bend && (point.x === points[(at + 1) % 4].x || point.y === points[(at + 1) % 4].y));

/**
 * A room from its corner points. Corners on a straight wall and the corner points of a plain rectangle
 * go, unless `keep` asks for them, so the room can be edited corner by corner.
 */
export function fromOutline(points: readonly RoomPoint[], keep = false): Outlined {
  const turns = keep ? withoutRepeats(points) : withoutStraightPoints(points);
  const bounds = boundsOf(flatten(turns));
  const shape = { x: Math.round(bounds.x), y: Math.round(bounds.y), w: Math.round(bounds.w), h: Math.round(bounds.h) };
  if (isBox(turns) && !keep) return { shape, corners: undefined };
  return { shape, corners: turns.map((point) => ({ ...point, x: point.x - shape.x, y: point.y - shape.y })) };
}

/** Stretches a room, with all its corners and curves, into another box. */
export function stretchRoom({ shape, corners }: Outlined, next: RoomShape): Outlined {
  const [sx, sy] = [next.w / (shape.w || 1), next.h / (shape.h || 1)];
  const scaled = corners?.map((corner, at) => {
    const point = { x: Math.round(corner.x * sx), y: Math.round(corner.y * sy) };
    if (!corner.bend) return point;
    const normal = rightOf(corner, corners[(at + 1) % corners.length]);
    return { ...point, bend: Math.round(corner.bend * Math.hypot(normal.x * sx, normal.y * sy)) };
  });
  return { shape: next, corners: scaled };
}

/** The same room with other corner points, unless the walls would cross or the room gets too small. */
function reshaped(points: readonly RoomPoint[]): Outlined | null {
  if (points.length < 3) return null;
  const next = fromOutline(points, true);
  const polygon = roomPolygon(next);
  const ok = next.shape.w >= MIN_ROOM_H && next.shape.h >= MIN_ROOM_H && Math.abs(signedArea(polygon)) >= MIN_AREA && !selfCrosses(polygon);
  return ok ? next : null;
}

/** Moves one corner anywhere; the walls on either side follow it at whatever angle. */
export function moveCorner(room: Outlined, index: number, to: PlanPoint): Outlined | null {
  return reshaped(roomOutline(room).map((point, at) => (at === index ? { ...point, x: to.x, y: to.y } : point)));
}

/** Moves a whole wall sideways by an offset, keeping its length, angle and curve. */
export function moveWall(room: Outlined, index: number, by: PlanPoint): Outlined | null {
  const points = roomOutline(room);
  const after = (index + 1) % points.length;
  return reshaped(points.map((point, at) => (at === index || at === after ? { ...point, x: point.x + by.x, y: point.y + by.y } : point)));
}

/** Curves a wall so its middle passes through a point; close to the straight line it straightens again. */
export function bendWall(room: Outlined, index: number, through: PlanPoint): Outlined | null {
  const points = roomOutline(room);
  const [from, to] = [points[index], points[(index + 1) % points.length]];
  const normal = rightOf(from, to);
  const offset = (through.x - (from.x + to.x) / 2) * normal.x + (through.y - (from.y + to.y) / 2) * normal.y;
  const bend = Math.round(clampBend(from, to, offset));
  return reshaped(points.map((point, at) => (at === index ? withBend(point, Math.abs(bend) < MIN_BEND ? 0 : bend) : point)));
}

/** A new corner in the middle of a wall; a curved wall becomes two curves through the same middle. */
export function addCorner(room: Outlined, index: number): Outlined | null {
  const points = roomOutline(room);
  const [from, to] = [points[index], points[(index + 1) % points.length]];
  const middle = wallMiddle(from, to);
  const corner = { x: Math.round(middle.x), y: Math.round(middle.y) };
  const bend = halfBend(from, to, corner);
  return reshaped([...points.slice(0, index), withBend(from, bend), withBend(corner, bend), ...points.slice(index + 1)]);
}

/** Takes a corner out; its two walls become one straight wall. */
export function removeCorner(room: Outlined, index: number): Outlined | null {
  const points = roomOutline(room);
  if (points.length <= 3) return null;
  const before = (index + points.length - 1) % points.length;
  return reshaped(points.flatMap((point, at) => (at === index ? [] : at === before ? [withBend(point, 0)] : [point])));
}

function withBend({ bend: _, ...point }: RoomPoint, bend: number): RoomPoint {
  return bend ? { ...point, bend } : point;
}

/** Each half of a curved wall split at its middle bends the same way, on the same circle. */
function halfBend(from: RoomPoint, to: PlanPoint, middle: PlanPoint): number {
  const bend = clampBend(from, to, from.bend ?? 0);
  if (!bend) return 0;
  const radius = (bend * bend + (Math.hypot(to.x - from.x, to.y - from.y) / 2) ** 2) / (2 * Math.abs(bend));
  const half = Math.hypot(middle.x - from.x, middle.y - from.y) / 2;
  return Math.round(Math.sign(bend) * (radius - Math.sqrt(Math.max(0, radius * radius - half * half))));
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

export type RoomShapeKind = 'free' | 'triangle' | 'round' | 'arch';
/** The side of a room's box a rounded end bulges out of. */
export type RoomSide = 'n' | 'e' | 's' | 'w';

/** Starting points for rooms that are not boxes; each is then shaped corner by corner. */
export function shapePreset({ w, h }: RoomShape, kind: RoomShapeKind, side: RoomSide = 'n'): RoomPoint[] {
  if (kind === 'arch') return archPreset(w, h, side);
  if (kind === 'free') return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  if (kind === 'triangle') return [{ x: Math.round(w / 2), y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  // A circle in a square box; in a longer one, straight sides with a half circle at each end.
  // Running clockwise, outwards is to the left, so the bend is negative.
  if (Math.abs(w - h) < 2) {
    const r = Math.round(w / 2);
    const ends = [{ x: r, y: 0 }, { x: w, y: r }, { x: r, y: h }, { x: 0, y: r }];
    return ends.map((point) => ({ ...point, bend: -Math.round(Math.hypot(r, r) * QUARTER) }));
  }
  if (w > h) {
    const [r, end] = [Math.round(h / 2), Math.round(w - h / 2)];
    return [{ x: r, y: 0 }, { x: end, y: 0, bend: -r }, { x: end, y: h }, { x: r, y: h, bend: -r }];
  }
  const [r, end] = [Math.round(w / 2), Math.round(h - w / 2)];
  return [{ x: w, y: r, bend: -r }, { x: w, y: end }, { x: 0, y: end, bend: -r }, { x: 0, y: r }];
}

/** A box with a half circle at one end, flatter when the box is too shallow for a whole one. Clockwise, so bends are negative. */
function archPreset(w: number, h: number, side: RoomSide): RoomPoint[] {
  const across = side === 'n' || side === 's' ? w : h;
  const deep = Math.round(Math.min(across / 2, (across === w ? h : w) * 0.6));
  const curve = { bend: -deep };
  if (side === 'n') return [{ x: 0, y: deep, ...curve }, { x: w, y: deep }, { x: w, y: h }, { x: 0, y: h }];
  if (side === 's') return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h - deep, ...curve }, { x: 0, y: h - deep }];
  if (side === 'e') return [{ x: 0, y: 0 }, { x: w - deep, y: 0, ...curve }, { x: w - deep, y: h }, { x: 0, y: h }];
  return [{ x: deep, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: deep, y: h, ...curve }];
}

/** The side a room with one curved wall and three straight ones bulges out of, if it has that shape. */
export function archSide(room: Outlined): RoomSide | null {
  const points = roomOutline(room);
  const curved = points.findIndex((point) => point.bend);
  if (points.length !== 4 || curved < 0 || points.some((point, at) => at !== curved && point.bend)) return null;
  const apex = wallMiddle(points[curved], points[(curved + 1) % 4]);
  const { x, y, w, h } = room.shape;
  const gaps: [RoomSide, number][] = [['n', apex.y - y], ['s', y + h - apex.y], ['e', x + w - apex.x], ['w', apex.x - x]];
  return gaps.reduce((best, entry) => (entry[1] < best[1] ? entry : best))[0];
}

/** What a room looks like, for the shape buttons. */
export function shapeKindOf(room: Outlined): RoomShapeKind | RoomCorner | 'box' {
  const { corners } = room;
  if (!corners) return 'box';
  const corner = missingCorner(room);
  if (corner) return corner;
  if (corners.length === 3 && !corners.some((point) => point.bend)) return 'triangle';
  if (isRound(corners)) return 'round';
  if (archSide(room)) return 'arch';
  return 'free';
}

/** Four quarter circles, or two half circles joined by straight walls. */
function isRound(corners: readonly RoomPoint[]): boolean {
  const half = (at: number) => {
    const [from, to] = [corners[at], corners[(at + 1) % corners.length]];
    return !!from.bend && Math.abs(Math.abs(from.bend) - Math.hypot(to.x - from.x, to.y - from.y) / 2) <= 1;
  };
  if (corners.length === 4 && corners.every((point) => point.bend)) return true;
  return corners.length === 4 && ((half(0) && half(2) && !corners[1].bend && !corners[3].bend) || (half(1) && half(3) && !corners[0].bend && !corners[2].bend));
}

/** The corner an L-shaped room misses. */
export function missingCorner({ shape: { w, h }, corners }: Outlined): RoomCorner | null {
  if (corners?.length !== 6 || corners.some((corner) => corner.bend)) return null;
  const has = (x: number, y: number) => corners.some((corner) => corner.x === x && corner.y === y);
  const square = corners.every((corner, at) => {
    const next = corners[(at + 1) % corners.length];
    return corner.x === next.x || corner.y === next.y;
  });
  if (!square) return null;
  return !has(0, 0) ? 'nw' : !has(w, 0) ? 'ne' : !has(0, h) ? 'sw' : !has(w, h) ? 'se' : null;
}

const boxesTouch = (a: RoomShape, b: RoomShape) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Rooms overlap when they share real floor, not just a wall. */
export function roomsOverlap(a: PlannedRoom, b: PlannedRoom): boolean {
  if (!boxesTouch(a.shape, b.shape)) return false;
  const [one, other] = [roomPolygon(a), roomPolygon(b)];
  const smaller = Math.min(Math.abs(signedArea(one)), Math.abs(signedArea(other)));
  return sharedArea(one, other) > Math.max(64, smaller * OVERLAP_SLACK);
}

/** The room at a point; the last drawn wins where rooms overlap. */
export function roomAt(plan: FloorPlan, point: PlanPoint): PlannedRoom | undefined {
  const near = ({ shape: { x, y, w, h } }: PlannedRoom) => point.x >= x - 1 && point.x <= x + w + 1 && point.y >= y - 1 && point.y <= y + h + 1;
  return [...plan.rooms].reverse().find((room) => near(room) && (contains(roomPolygon(room), point) || onOutline(roomPolygon(room), point)));
}

/** A point on a wall itself, such as a device hung on it. */
function onOutline(points: readonly PlanPoint[], point: PlanPoint): boolean {
  return points.some((from, at) => {
    const to = points[(at + 1) % points.length];
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const along = ((point.x - from.x) * (to.x - from.x) + (point.y - from.y) * (to.y - from.y)) / (length * length || 1);
    if (along < 0 || along > 1) return false;
    return Math.hypot(from.x + along * (to.x - from.x) - point.x, from.y + along * (to.y - from.y) - point.y) <= 0.5;
  });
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
  const footprint = (plan: FloorPlan) => JSON.stringify(coresOf(plan).map((core) => roomOutline(core).map(({ x, y, bend }) => [x, y, bend ?? 0])).sort());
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
export function checkPlan(plan: FloorPlan, usedElsewhere: (deviceId: string) => string | undefined = () => undefined, overlaps = true): PlanIssue[] {
  const issues: PlanIssue[] = [];
  if (!plan.rooms.length) issues.push({ level: 'error', text: 'Draw at least one room' });
  if (overlaps) plan.rooms.forEach((room, index) => {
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
