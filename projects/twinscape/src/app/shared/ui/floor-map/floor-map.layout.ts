import { FloorMapData, FloorMapDevice, FloorMapOpening, FloorMapRoom, FloorPoint, FloorRect } from './floor-map.model';
import { isFloorLight } from './floor-map.devices';
import { drawFitting, furnish } from './floor-map.fittings';

/** Every floor is scaled into this box, so walls, icons and text keep one size whatever the source unit. */
const FIT_W = 1000;
const FIT_H = 620;
/** Space around the floor for the dimension lines. */
export const FLOOR_MARGIN = 44;
/** Room edges closer than this are the two faces of one wall. */
const WALL_GAP = 12;
export const CHIP = 26;
const CHIP_PITCH = 32;
const PAD = 14;
const DOOR = 30;
const DOOR_ZONE = 34;
const GLYPH = 6.9;
const NAME_LINE = 14;

/** Ways through a floor: doors open onto these first. Lower is preferred. */
const CIRCULATION: Readonly<Record<string, number>> = { corridor: 0, hall: 0, lobby: 1, living: 1 };
const WINDOWLESS: ReadonlySet<string> = new Set(['core', 'server', 'restroom', 'wardrobe', 'storage']);

type Side = 'top' | 'bottom' | 'left' | 'right';

interface Edge {
  readonly roomId: string;
  readonly horizontal: boolean;
  /** The fixed coordinate (y for horizontal edges). */
  readonly at: number;
  readonly from: number;
  readonly to: number;
}

interface Span {
  readonly from: number;
  readonly to: number;
}

export interface SceneRoom {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly code: string;
  readonly path: string;
  readonly badge: FloorPoint | null;
  readonly lines: readonly { readonly text: string; readonly x: number; readonly y: number }[];
  readonly value: FloorPoint & { readonly maxChars: number };
  readonly anchor: 'start' | 'middle';
  readonly marker: FloorPoint;
}

export interface SceneDevice extends FloorPoint {
  readonly id: string;
  readonly glow: number;
}

export interface FloorScene {
  readonly width: number;
  readonly height: number;
  readonly rooms: readonly SceneRoom[];
  readonly walls: string;
  /** Breaks in the walls, painted in the floor colour. */
  readonly gaps: string;
  readonly glazing: string;
  readonly doorLeaves: string;
  readonly doorSwings: string;
  readonly furniture: readonly { readonly path: string; readonly x: number; readonly y: number; readonly dashed: boolean }[];
  readonly dimensions: string;
  readonly devices: ReadonlyMap<string, SceneDevice>;
}

const r1 = (value: number) => Math.round(value * 10) / 10;

function corners(outline: FloorMapRoom['outline']): readonly FloorPoint[] {
  if (!('w' in outline)) return outline;
  const { x, y, w, h } = outline;
  return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
}

function contains(points: readonly FloorPoint[], { x, y }: FloorPoint): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Largest upright rectangle inside a room: where its label, furniture and devices go. */
function usableArea(points: readonly FloorPoint[]): FloorRect {
  const xs = [...new Set(points.map((point) => point.x))].sort((a, b) => a - b);
  const ys = [...new Set(points.map((point) => point.y))].sort((a, b) => a - b);
  const filled = (col: number, row: number) => contains(points, { x: (xs[col] + xs[col + 1]) / 2, y: (ys[row] + ys[row + 1]) / 2 });
  let best: FloorRect = { x: xs[0], y: ys[0], w: 0, h: 0 };
  for (let left = 0; left < xs.length - 1; left++) {
    for (let top = 0; top < ys.length - 1; top++) {
      let right = xs.length - 1;
      for (let row = top; row < ys.length - 1; row++) {
        let col = left;
        while (col < right && filled(col, row)) col++;
        right = col;
        const w = xs[right] - xs[left];
        const h = ys[row + 1] - ys[top];
        if (w * h > best.w * best.h) best = { x: xs[left], y: ys[top], w, h };
      }
    }
  }
  return best;
}

function edgesOf(roomId: string, points: readonly FloorPoint[]): Edge[] {
  return points.flatMap((a, index): Edge[] => {
    const b = points[(index + 1) % points.length];
    if (a.y === b.y && a.x !== b.x) return [{ roomId, horizontal: true, at: a.y, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x) }];
    if (a.x === b.x && a.y !== b.y) return [{ roomId, horizontal: false, at: a.x, from: Math.min(a.y, b.y), to: Math.max(a.y, b.y) }];
    return [];
  });
}

/**
 * Closes the wall-thick gap between rooms: edges that face each other across one wall move onto its
 * centre line. Only facing edges move, so walls that merely line up elsewhere on the floor stay put.
 */
function joinWalls(outlines: ReadonlyMap<string, readonly FloorPoint[]>): Map<string, readonly FloorPoint[]> {
  const edges = [...outlines].flatMap(([id, points]) => edgesOf(id, points));
  const centre = new Map<Edge, number>();
  for (const first of edges) {
    if (centre.has(first)) continue;
    const wall = new Set([first]);
    for (const edge of wall) {
      for (const other of edges) {
        const facing = other.horizontal === edge.horizontal && Math.abs(other.at - edge.at) <= WALL_GAP && Math.min(edge.to, other.to) - Math.max(edge.from, other.from) > WALL_GAP;
        if (facing) wall.add(other);
      }
    }
    const at = [...wall].map((edge) => edge.at);
    const middle = (Math.min(...at) + Math.max(...at)) / 2;
    for (const edge of wall) centre.set(edge, middle);
  }
  const moved = (id: string, horizontal: boolean, at: number, along: number) => {
    const edge = edges.find((item) => item.roomId === id && item.horizontal === horizontal && item.at === at && item.from <= along && item.to >= along);
    return (edge && centre.get(edge)) ?? at;
  };
  return new Map([...outlines].map(([id, points]) => [id, points.map(({ x, y }) => ({ x: moved(id, false, x, y), y: moved(id, true, y, x) }))]));
}

function shared(a: Edge, b: Edge): Span | null {
  if (a.roomId === b.roomId || a.horizontal !== b.horizontal || a.at !== b.at) return null;
  const from = Math.max(a.from, b.from);
  const to = Math.min(a.to, b.to);
  return to - from > 1 ? { from, to } : null;
}

const onEdge = (edge: Edge, along: number): FloorPoint => (edge.horizontal ? { x: along, y: edge.at } : { x: edge.at, y: along });

interface PlacedOpening extends FloorMapOpening {
  readonly side?: Side;
}

function sideOf(edge: Edge, points: readonly FloorPoint[]): Side {
  const middle = (edge.from + edge.to) / 2;
  const after = contains(points, edge.horizontal ? { x: middle, y: edge.at + 1 } : { x: edge.at + 1, y: middle });
  if (edge.horizontal) return after ? 'top' : 'bottom';
  return after ? 'left' : 'right';
}

/** Corridors run into each other without a wall between them. */
function passages(own: readonly Edge[], others: readonly Edge[]): PlacedOpening[] {
  const inset = 4;
  return own.flatMap((edge) =>
    others.flatMap((other): PlacedOpening[] => {
      const span = shared(edge, other);
      return span ? [{ kind: 'passage', from: onEdge(edge, span.from + inset), to: onEdge(edge, span.to - inset) }] : [];
    }),
  );
}

/** One door per room, onto a corridor where there is one, otherwise the neighbour sharing most wall. */
function deriveDoors(rooms: readonly FloorMapRoom[], outlines: ReadonlyMap<string, readonly FloorPoint[]>, edges: readonly Edge[]): PlacedOpening[] {
  const kinds = new Map(rooms.map((room) => [room.id, room.kind]));
  const rank = (id: string) => CIRCULATION[kinds.get(id) ?? ''] ?? 2;
  const joined = new Set<string>();
  const doors: PlacedOpening[] = [];
  for (const room of rooms) {
    const own = edges.filter((edge) => edge.roomId === room.id);
    if (rank(room.id) === 0) {
      doors.push(...passages(own, edges.filter((edge) => edge.roomId > room.id && rank(edge.roomId) === 0)));
      continue;
    }
    const walls = own
      .flatMap((edge) => edges.flatMap((other) => {
        const span = shared(edge, other);
        return span && span.to - span.from > DOOR + 12 ? [{ edge, span, other: other.roomId }] : [];
      }))
      .sort((a, b) => rank(a.other) - rank(b.other) || b.span.to - b.span.from - (a.span.to - a.span.from));
    const wall = walls[0];
    if (!wall) continue;
    const pair = [room.id, wall.other].sort().join('|');
    if (joined.has(pair)) continue;
    joined.add(pair);
    const length = wall.span.to - wall.span.from;
    const wide = length > 180;
    const start = wide ? wall.span.from + length / 2 - DOOR : wall.span.from + Math.min(16, (length - DOOR) / 2);
    doors.push({
      kind: wide ? 'double-door' : 'door',
      from: onEdge(wall.edge, start),
      to: onEdge(wall.edge, start + (wide ? DOOR * 2 : DOOR)),
      roomId: room.id,
      side: sideOf(wall.edge, outlines.get(room.id) ?? []),
    });
  }
  return doors;
}

/** Windows sit in the stretches of wall that no other room touches. */
function deriveWindows(rooms: readonly FloorMapRoom[], edges: readonly Edge[]): PlacedOpening[] {
  const kinds = new Map(rooms.map((room) => [room.id, room.kind]));
  return edges.flatMap((edge) => {
    if (WINDOWLESS.has(kinds.get(edge.roomId) ?? '')) return [];
    const taken = edges.flatMap((other) => shared(edge, other) ?? []).sort((a, b) => a.from - b.from);
    const free: Span[] = [];
    let cursor = edge.from;
    for (const span of taken) {
      if (span.from > cursor) free.push({ from: cursor, to: span.from });
      cursor = Math.max(cursor, span.to);
    }
    if (edge.to > cursor) free.push({ from: cursor, to: edge.to });
    return free.flatMap((span) => {
      const length = span.to - span.from;
      if (length < 70) return [];
      const panes = length > 240 ? 2 : 1;
      const pane = Math.min(96, (length / panes) * 0.5);
      return Array.from({ length: panes }, (_, index): PlacedOpening => {
        const middle = span.from + (length / panes) * (index + 0.5);
        return { kind: 'window', from: onEdge(edge, middle - pane / 2), to: onEdge(edge, middle + pane / 2) };
      });
    });
  });
}

/** A door leaf standing 60° open, and the arc it sweeps. */
function swing(hinge: FloorPoint, latch: FloorPoint, inward: FloorPoint): { leaf: string; arc: string } {
  const along = { x: latch.x - hinge.x, y: latch.y - hinge.y };
  const length = Math.hypot(along.x, along.y);
  const tip = { x: hinge.x + along.x * 0.5 + inward.x * length * 0.866, y: hinge.y + along.y * 0.5 + inward.y * length * 0.866 };
  const clockwise = (tip.x - hinge.x) * along.y - (tip.y - hinge.y) * along.x > 0 ? 1 : 0;
  return {
    leaf: `M${r1(hinge.x)} ${r1(hinge.y)}L${r1(tip.x)} ${r1(tip.y)}`,
    arc: `M${r1(tip.x)} ${r1(tip.y)}A${r1(length)} ${r1(length)} 0 0 ${clockwise} ${r1(latch.x)} ${r1(latch.y)}`,
  };
}

/** Unit vector from an opening into the room it belongs to. */
function inwardOf(opening: FloorMapOpening, outline: readonly FloorPoint[] | undefined): FloorPoint {
  const dx = opening.to.x - opening.from.x;
  const dy = opening.to.y - opening.from.y;
  const length = Math.hypot(dx, dy) || 1;
  const normal = { x: -dy / length, y: dx / length };
  const probe = { x: (opening.from.x + opening.to.x) / 2 + normal.x * 2, y: (opening.from.y + opening.to.y) / 2 + normal.y * 2 };
  return outline && !contains(outline, probe) ? { x: -normal.x, y: -normal.y } : normal;
}

function wrapName(name: string, maxChars: number): string[] {
  const lines: string[] = [];
  for (const word of name.split(/\s+/)) {
    const last = lines[lines.length - 1];
    if (last !== undefined && last.length + 1 + word.length <= maxChars) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  const shown = lines.slice(0, 2);
  if (lines.length > 2) shown[1] = `${shown[1]}…`;
  return shown.map((line) => (line.length > maxChars ? `${line.slice(0, Math.max(1, maxChars - 1)).replace(/…$/, '')}…` : line));
}

/** A, B … Z, AA, AB … */
function letter(index: number): string {
  return (index >= 26 ? letter(Math.floor(index / 26) - 1) : '') + String.fromCharCode(65 + (index % 26));
}

const isLight = (device: FloorMapDevice) => isFloorLight(device.type);

function centredRow(box: FloorRect, count: number, y: number): FloorPoint[] {
  const pitch = Math.min(box.w / count, 150);
  const start = box.x + (box.w - pitch * count) / 2;
  return Array.from({ length: count }, (_, index) => ({ x: start + pitch * (index + 0.5), y }));
}

interface RoomLayout {
  readonly badge: FloorPoint | null;
  readonly lines: SceneRoom['lines'];
  readonly value: SceneRoom['value'];
  readonly anchor: SceneRoom['anchor'];
  readonly places: readonly FloorPoint[];
  /** Free floor between the label and the devices. */
  readonly free: FloorRect;
}

/** Shallow rooms (corridors): label, then devices, in one line. */
function layoutStrip(room: FloorMapRoom, area: FloorRect, devices: readonly FloorMapDevice[]): RoomLayout {
  const middle = area.y + area.h / 2;
  const maxChars = Math.max(4, Math.floor((area.w - PAD * 2) / GLYPH));
  const name = wrapName(room.name, maxChars)[0];
  const textW = Math.max(name.length * GLYPH, 80);
  const rest: FloorRect = { x: area.x + PAD + textW + PAD, y: area.y, w: Math.max(CHIP, area.w - textW - PAD * 3), h: area.h };
  return {
    badge: null,
    lines: [{ text: name, x: area.x + PAD, y: middle - 2 }],
    value: { x: area.x + PAD, y: middle + 13, maxChars },
    anchor: 'start',
    places: centredRow(rest, Math.max(1, devices.length), middle),
    free: { ...area, w: 0, h: 0 },
  };
}

/** Devices line the wall opposite the door, the label sits next to them, furniture takes the rest. */
function layoutRoom(room: FloorMapRoom, area: FloorRect, devices: readonly FloorMapDevice[], doorSide: Side | undefined): RoomLayout {
  if (area.h < 100) return layoutStrip(room, area, devices);
  const doorX = doorSide === 'left' || doorSide === 'right' ? DOOR_ZONE - PAD : 0;
  const inner: FloorRect = { x: area.x + PAD + (doorSide === 'left' ? doorX : 0), y: area.y + PAD, w: area.w - PAD * 2 - doorX, h: area.h - PAD * 2 };
  const mounted = devices.filter((device) => !isLight(device));
  const cols = Math.max(1, Math.floor((inner.w + CHIP_PITCH - CHIP) / CHIP_PITCH));
  const rows = Math.ceil(mounted.length / cols);
  const stripH = rows * CHIP_PITCH;
  const stripAtBottom = doorSide === 'top';
  const top = inner.y + (doorSide === 'top' ? DOOR_ZONE - PAD : 0);
  const bottom = inner.y + inner.h - (doorSide === 'bottom' ? DOOR_ZONE - PAD : 0);
  const stripY = stripAtBottom ? bottom - stripH : top;

  const narrow = inner.w < 92;
  const maxChars = Math.max(3, Math.floor((narrow ? inner.w + 8 : inner.w - 30) / GLYPH));
  const names = wrapName(room.name, maxChars);
  const labelY = stripAtBottom ? top : top + stripH + (rows ? 4 : 0);
  const textX = narrow ? inner.x + inner.w / 2 : inner.x + 32;
  const firstLine = labelY + (narrow ? 38 : 11);
  const valueY = firstLine + names.length * NAME_LINE;
  const labelEnd = Math.max(valueY + 6, labelY + 26);

  const free: FloorRect = {
    x: inner.x,
    y: labelEnd,
    w: inner.w,
    h: Math.max(0, (stripAtBottom ? stripY - 6 : bottom) - labelEnd),
  };
  const lights = centredRow(free, Math.max(1, devices.length - mounted.length), free.y + Math.max(CHIP / 2, free.h / 2));
  const slot = (index: number): FloorPoint => {
    const row = Math.floor(index / cols);
    const count = Math.min(cols, mounted.length - row * cols);
    const start = narrow ? inner.x + inner.w / 2 - ((count - 1) * CHIP_PITCH) / 2 : inner.x + CHIP / 2;
    return { x: start + (index % cols) * CHIP_PITCH, y: stripY + row * CHIP_PITCH + CHIP / 2 };
  };
  // Too shallow for a light of its own: it joins the end of the row.
  const inRow = free.h < CHIP && devices.length <= cols * rows;
  let light = 0;
  let mount = 0;
  return {
    badge: { x: narrow ? textX : inner.x + 12, y: labelY + 12 },
    lines: names.map((text, index) => ({ text, x: textX, y: firstLine + index * NAME_LINE })),
    value: { x: textX, y: valueY, maxChars },
    anchor: narrow ? 'middle' : 'start',
    places: devices.map((device) => (isLight(device) ? (inRow ? slot(mounted.length + light++) : lights[light++]) : slot(mount++))),
    free,
  };
}

/** Ticked, arrowed measure lines along each side, broken where walls meet the outside. */
function dimensionLines(points: readonly FloorPoint[]): string {
  const gap = 22;
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const stops = (along: 'x' | 'y', at: 'x' | 'y', edge: number) => [...new Set(points.filter((point) => point[at] === edge).map((point) => point[along]))].sort((a, b) => a - b);
  const horizontal = (marks: number[], y: number) =>
    marks.map((x) => `M${r1(x)} ${r1(y - 6)}v12`).join('') +
    marks.slice(1).map((x, i) => `M${r1(marks[i])} ${r1(y)}H${r1(x)}M${r1(marks[i] + 6)} ${r1(y - 2.5)}l-6 2.5l6 2.5M${r1(x - 6)} ${r1(y - 2.5)}l6 2.5l-6 2.5`).join('');
  const vertical = (marks: number[], x: number) =>
    marks.map((y) => `M${r1(x - 6)} ${r1(y)}h12`).join('') +
    marks.slice(1).map((y, i) => `M${r1(x)} ${r1(marks[i])}V${r1(y)}M${r1(x - 2.5)} ${r1(marks[i] + 6)}l2.5 -6l2.5 6M${r1(x - 2.5)} ${r1(y - 6)}l2.5 6l2.5 -6`).join('');
  return (
    horizontal(stops('x', 'y', top), top - gap) +
    horizontal(stops('x', 'y', bottom), bottom + gap) +
    vertical(stops('y', 'x', left), left - gap) +
    vertical(stops('y', 'x', right), right + gap)
  );
}

/** Turns floor data into everything the map draws. Pure: the same data always gives the same floor. */
export function buildFloorScene(data: FloorMapData): FloorScene {
  const all = [...data.rooms.map((room) => room.outline), ...(data.rooms.length && data.extent ? [data.extent] : [])].flatMap(corners);
  if (!all.length) {
    return { width: FIT_W, height: FIT_H / 2, rooms: [], walls: '', gaps: '', glazing: '', doorLeaves: '', doorSwings: '', furniture: [], dimensions: '', devices: new Map() };
  }
  const minX = Math.min(...all.map((point) => point.x));
  const minY = Math.min(...all.map((point) => point.y));
  const spanX = Math.max(...all.map((point) => point.x)) - minX || 1;
  const spanY = Math.max(...all.map((point) => point.y)) - minY || 1;
  const scale = Math.min(FIT_W / spanX, FIT_H / spanY);
  const fit = (point: FloorPoint): FloorPoint => ({ x: r1((point.x - minX) * scale), y: r1((point.y - minY) * scale) });
  const width = r1(spanX * scale);
  const height = r1(spanY * scale);

  const outlines = joinWalls(new Map(data.rooms.map((room) => [room.id, corners(room.outline).map(fit)])));
  const edges = data.rooms.flatMap((room) => edgesOf(room.id, outlines.get(room.id) ?? []));

  const openings: PlacedOpening[] = data.openings
    ? data.openings.map((opening) => ({ ...opening, from: fit(opening.from), to: fit(opening.to) }))
    : [...deriveDoors(data.rooms, outlines, edges), ...deriveWindows(data.rooms, edges)];
  const doorSides = new Map(openings.filter((opening) => opening.roomId && opening.side).map((opening) => [opening.roomId, opening.side]));

  const byRoom = new Map<string, FloorMapDevice[]>();
  // Devices without a room (meters, gateways) go in the corridor, or the first room if there is none.
  const common = (data.rooms.find((room) => CIRCULATION[room.kind] === 0) ?? data.rooms[0]).id;
  for (const device of data.devices ?? []) {
    const home = device.roomId && outlines.has(device.roomId) ? device.roomId : common;
    byRoom.set(home, [...(byRoom.get(home) ?? []), device]);
  }

  const devices = new Map<string, SceneDevice>();
  const furniture: { path: string; x: number; y: number; dashed: boolean }[] = [];
  let coded = 0;
  const rooms = data.rooms.map((room): SceneRoom => {
    const outline = outlines.get(room.id) ?? [];
    const area = usableArea(outline);
    const placed = byRoom.get(room.id) ?? [];
    const layout = layoutRoom(room, area, placed.filter((device) => !device.position), doorSides.get(room.id));
    let next = 0;
    for (const device of placed) {
      const at = device.position ? fit(device.position) : layout.places[next++];
      devices.set(device.id, { id: device.id, x: r1(at.x), y: r1(at.y), glow: r1(Math.max(44, Math.min(area.w, area.h) * 0.55)) });
    }
    if (!data.fittings) {
      for (const piece of furnish(room.kind, layout.free)) furniture.push({ path: drawFitting(piece), x: r1(piece.x), y: r1(piece.y), dashed: piece.kind === 'rug' });
    }
    return {
      id: room.id,
      name: room.name,
      kind: room.kind,
      code: room.code ?? (layout.badge ? letter(coded++) : ''),
      path: `M${outline.map((point) => `${r1(point.x)} ${r1(point.y)}`).join('L')}z`,
      badge: layout.badge,
      lines: layout.lines,
      value: layout.value,
      anchor: layout.anchor,
      marker: { x: r1(area.x + area.w - 15), y: r1(area.y + 15) },
    };
  });
  for (const piece of data.fittings ?? []) {
    const at = fit(piece);
    furniture.push({ path: drawFitting({ ...piece, ...at, w: piece.w * scale, h: piece.h * scale }), ...at, dashed: piece.kind === 'rug' });
  }

  const line = (opening: PlacedOpening) => `M${r1(opening.from.x)} ${r1(opening.from.y)}L${r1(opening.to.x)} ${r1(opening.to.y)}`;
  const swings = openings
    .filter((opening) => opening.kind === 'door' || opening.kind === 'double-door')
    .flatMap((opening) => {
      const inward = inwardOf(opening, outlines.get(opening.roomId ?? ''));
      if (opening.kind === 'door') return [swing(opening.from, opening.to, inward)];
      const middle = { x: (opening.from.x + opening.to.x) / 2, y: (opening.from.y + opening.to.y) / 2 };
      return [swing(opening.from, middle, inward), swing(opening.to, middle, inward)];
    });

  return {
    width,
    height,
    rooms,
    walls: rooms.map((room) => room.path).join(''),
    gaps: openings.map(line).join(''),
    glazing: openings.filter((opening) => opening.kind === 'window').map(line).join(''),
    doorLeaves: swings.map((item) => item.leaf).join(''),
    doorSwings: swings.map((item) => item.arc).join(''),
    furniture,
    dimensions: dimensionLines([...outlines.values()].flat()),
    devices,
  };
}
