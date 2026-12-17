import { RoomCut, RoomShape } from './sb.model';
import { MIN_ROOM_H, MIN_ROOM_W, fitCut, roomRects } from './sb.plans';

/**
 * Finds the rooms on a plan image. Walls are the thick strokes; furniture, text and dimension lines
 * are thin, so they are dropped. Doors and windows are closed, and each enclosed space becomes a room.
 * How thick walls are and how wide doors are differs per drawing, so several settings are tried and
 * the one that explains the drawing best wins.
 */

export interface GrayImage {
  readonly w: number;
  readonly h: number;
  /** Brightness per pixel, 0–255. */
  readonly data: Uint8ClampedArray;
}

export interface FoundRoom {
  readonly shape: RoomShape;
  readonly cut?: RoomCut;
}

interface Box {
  readonly x0: number;
  readonly y0: number;
  /** Exclusive. */
  readonly x1: number;
  readonly y1: number;
}

/** One connected area of a mask. */
interface Blob extends Box {
  readonly id: number;
  readonly area: number;
}

interface Piece extends Box {
  readonly cut?: { readonly corner: RoomCut['corner']; readonly x: number; readonly y: number };
  /** Share of the box that the drawing agrees with. */
  readonly fit: number;
}

interface Attempt {
  readonly score: number;
  readonly pieces: readonly Piece[];
  readonly wall: number;
}

/** How deep a gap has to be, along the wall's thickness, to be an opening in it. */
interface Depth {
  readonly least: number;
  readonly most: number;
}

type Mask = Uint8Array;

/** Sizes below are for a drawing this large; others are scaled. */
const BASE = 1000;
/** Lines of one or two pixels are more often furniture than walls, so those settings have to do clearly better. */
const WALLS = [1, 2, 3, 4, 5, 6, 8];
const WIDE_DOOR = 65;
const NARROW_DOOR = 35;
const MAX_WINDOW = 0.35;
const MIN_CONTRAST = 24;
const CORNERS: readonly RoomCut['corner'][] = ['nw', 'ne', 'sw', 'se'];

/** Rooms in the image's own pixels, in reading order. */
export function findRooms(image: GrayImage): FoundRoom[] {
  const ink = inkOf(image);
  const { w, h } = image;
  const scale = Math.max(w, h) / BASE;
  const thick = thickness(ink, w, h);
  let best: Attempt = { score: 0, pieces: [], wall: 1 };
  const attempt = (wall: number, door: number): void => {
    const walls = withoutSpecks(Uint8Array.from(thick, (size) => (size >= wall ? 1 : 0)), w, h, 18 * scale);
    const depth = { least: usualThickness(walls, thick) * 0.44, most: Math.max(wall * 3, 12 * scale) };
    const closed = closeOpenings(walls, ink, w, h, door * scale, depth);
    const pieces = piecesOf(withoutSpecks(closed, w, h, 45 * scale), w, h, scale);
    const trust = wall >= 3 * scale ? 1 : wall >= 2 * scale ? 0.85 : 0.7;
    const score = scoreOf(pieces, w * h) * trust;
    if (score > best.score) best = { score, pieces, wall };
  };
  for (const wall of new Set(WALLS.map((size) => Math.max(1, Math.round(size * scale))))) attempt(wall, WIDE_DOOR);
  attempt(best.wall, NARROW_DOOR);
  return toRooms(best.pieces, (best.wall * 2 + 8) * scale);
}

/** Prefers rooms that cover the building and look like rooms over shapes forced onto the drawing. */
function scoreOf(pieces: readonly Piece[], total: number): number {
  const covered = pieces.reduce((sum, piece) => sum + boxArea(piece) * piece.fit ** 3, 0) / total;
  return covered * (1 + 0.08 * Math.min(pieces.length, 12));
}

// ── Pixels ────────────────────────────────────────────────────────────────────────────────────────

/** What is drawn, whether dark on light paper or light on a blueprint, even where the paper is shaded. */
function inkOf({ w, h, data }: GrayImage): Mask {
  const sums = integral(data, w, h);
  const reach = Math.round(Math.max(w, h) / 14);
  const contrast = new Float32Array(w * h);
  let lean = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const box = { x0: Math.max(0, x - reach), y0: Math.max(0, y - reach), x1: Math.min(w, x + reach + 1), y1: Math.min(h, y + reach + 1) };
      const value = data[y * w + x] - sumIn(sums, w, box) / boxArea(box);
      contrast[y * w + x] = value;
      lean += value ** 3;
    }
  }
  const sign = lean < 0 ? -1 : 1;
  const levels = new Uint32Array(256);
  for (const value of contrast) levels[Math.max(0, Math.min(255, Math.round(value * sign)))]++;
  const limit = Math.max(MIN_CONTRAST, split(levels));
  return Uint8Array.from(contrast, (value) => (value * sign > limit ? 1 : 0));
}

/** Otsu's threshold: the level that separates paper from ink best. */
function split(levels: Uint32Array): number {
  const total = levels.reduce((sum, count) => sum + count, 0);
  const weighted = levels.reduce((sum, count, level) => sum + count * level, 0);
  let below = 0;
  let belowSum = 0;
  let best = { level: 0, spread: 0 };
  levels.forEach((count, level) => {
    below += count;
    belowSum += count * level;
    if (!below || below === total) return;
    const spread = below * (total - below) * (belowSum / below - (weighted - belowSum) / (total - below)) ** 2;
    if (spread > best.spread) best = { level, spread };
  });
  return best.level;
}

/** Sum of everything above and left of each pixel, so any box can be added up at once. */
function integral(data: ArrayLike<number>, w: number, h: number): Float64Array {
  const sums = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += data[y * w + x];
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
    }
  }
  return sums;
}

const sumIn = (sums: Float64Array, w: number, { x0, y0, x1, y1 }: Box) => sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0];
const boxArea = ({ x0, y0, x1, y1 }: Box) => (x1 - x0) * (y1 - y0);

/** Length of the run of ink through each pixel, along a row. */
function runs(ink: Mask, w: number, h: number): Uint16Array {
  const lengths = new Uint16Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; ) {
      const start = x;
      while (x < w && ink[y * w + x]) x++;
      if (x > start) lengths.fill(x - start, y * w + start, y * w + x);
      else x++;
    }
  }
  return lengths;
}

function thickness(ink: Mask, w: number, h: number): Uint16Array {
  const across = runs(ink, w, h);
  const down = transpose(runs(transpose(ink, w, h), h, w), h, w);
  return across.map((length, index) => Math.min(length, down[index]));
}

/** The median over all wall pixels. */
function usualThickness(walls: Mask, thick: Uint16Array): number {
  const sizes = thick.filter((_, at) => walls[at] === 1).sort();
  return sizes[sizes.length >> 1] ?? 1;
}

function transpose<T extends Uint8Array | Uint16Array>(data: T, w: number, h: number): T {
  const turned = data.slice() as T;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) turned[x * h + y] = data[y * w + x];
  return turned;
}

/** Connected areas of `value`, with each pixel's area in `labels`. */
function blobsOf(mask: Mask, value: 0 | 1, w: number, h: number): { readonly labels: Int32Array; readonly blobs: Blob[] } {
  const labels = new Int32Array(w * h).fill(-1);
  const blobs: Blob[] = [];
  const queue = new Int32Array(w * h);
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== value || labels[start] >= 0) continue;
    const id = blobs.length;
    let [x0, y0, x1, y1] = [w, h, 0, 0];
    let size = 1;
    queue[0] = start;
    labels[start] = id;
    for (let read = 0; read < size; read++) {
      const at = queue[read];
      const x = at % w;
      const y = (at - x) / w;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x >= x1) x1 = x + 1;
      if (y >= y1) y1 = y + 1;
      for (let side = 0; side < 4; side++) {
        const next = side === 0 ? (x > 0 ? at - 1 : -1) : side === 1 ? (x < w - 1 ? at + 1 : -1) : side === 2 ? at - w : at + w;
        if (next < 0 || next >= mask.length || mask[next] !== value || labels[next] >= 0) continue;
        labels[next] = id;
        queue[size++] = next;
      }
    }
    blobs.push({ id, area: size, x0, y0, x1, y1 });
  }
  return { labels, blobs };
}

/** Drops letters, symbols and loose furniture. */
function withoutSpecks(mask: Mask, w: number, h: number, span: number): Mask {
  const { labels, blobs } = blobsOf(mask, 1, w, h);
  return mask.map((value, at) => {
    if (!value) return 0;
    const { x0, y0, x1, y1 } = blobs[labels[at]];
    return Math.max(x1 - x0, y1 - y0) >= span ? 1 : 0;
  });
}

// ── Openings ──────────────────────────────────────────────────────────────────────────────────────

function closeOpenings(walls: Mask, ink: Mask, w: number, h: number, door: number, depth: Depth): Mask {
  const closed = walls.slice();
  for (const { x0, y0, x1, y1 } of openings(walls, ink, w, h, door, depth)) {
    for (let y = y0; y < y1; y++) closed.fill(1, y * w + x0, y * w + x1);
  }
  for (const { x0, y0, x1, y1 } of openings(transpose(walls, w, h), transpose(ink, w, h), h, w, door, depth)) {
    for (let y = x0; y < x1; y++) closed.fill(1, y * w + y0, y * w + y1);
  }
  return closed;
}

/**
 * Gaps in a wall that runs along a row. A gap as deep as the wall is a door or a window; a deeper one
 * is the space between two walls, a shallower one belongs to a door leaf or furniture. Only a drawn window or threshold may be wider than a door.
 */
function openings(walls: Mask, ink: Mask, w: number, h: number, door: number, depth: Depth): Box[] {
  const widest = w * MAX_WINDOW;
  const done: Box[] = [];
  let open: { x0: number; x1: number; y0: number; y1: number }[] = [];
  for (let y = 0; y <= h; y++) {
    const next: typeof open = [];
    let last = -1;
    for (let x = 0; y < h && x < w; x++) {
      if (!walls[y * w + x]) continue;
      if (last >= 0 && x - last > 1 && x - last <= widest) {
        const gap = open.find((entry) => Math.abs(entry.x0 - last - 1) <= 2 && Math.abs(entry.x1 - x) <= 2);
        if (gap) {
          open.splice(open.indexOf(gap), 1);
          gap.y1 = y + 1;
          next.push(gap);
        } else {
          next.push({ x0: last + 1, x1: x, y0: y, y1: y + 1 });
        }
      }
      last = x;
    }
    done.push(...open.filter((gap) => gap.y1 - gap.y0 >= depth.least && gap.y1 - gap.y0 <= depth.most && (gap.x1 - gap.x0 <= door || isDrawn(gap, ink, w))));
    open = next;
  }
  return done;
}

/** Something thin is drawn along most of the gap. */
function isDrawn({ x0, y0, x1, y1 }: Box, ink: Mask, w: number): boolean {
  let drawn = 0;
  for (let x = x0; x < x1; x++) {
    for (let y = y0; y < y1; y++) {
      if (!ink[y * w + x]) continue;
      drawn++;
      break;
    }
  }
  return drawn >= (x1 - x0) * 0.45;
}

// ── Rooms ─────────────────────────────────────────────────────────────────────────────────────────

function piecesOf(walls: Mask, w: number, h: number, scale: number): Piece[] {
  const { labels, blobs } = blobsOf(walls, 0, w, h);
  const least = { w: MIN_ROOM_W * scale * 0.75, h: MIN_ROOM_H * scale * 0.75 };
  const spaces = blobs.filter((blob) => blob.x0 > 0 && blob.y0 > 0 && blob.x1 < w && blob.y1 < h && blob.x1 - blob.x0 >= least.w && blob.y1 - blob.y0 >= least.h && blob.area >= least.w * least.h);
  const inside = spaces.filter((blob) => !surrounds(blob, spaces));
  return largestGroup(inside.flatMap((blob) => fitSpace(blob, labels, w, least)), 16 * scale);
}

/** The paper between a sheet's border and the building. */
function surrounds(blob: Blob, others: readonly Blob[]): boolean {
  if (blob.area > boxArea(blob) * 0.6) return false;
  const held = others.filter((other) => other !== blob && other.x0 >= blob.x0 && other.y0 >= blob.y0 && other.x1 <= blob.x1 && other.y1 <= blob.y1);
  return held.length > 0 && held.length >= (others.length - 1) / 2;
}

/** A space as a rectangle, an L, or, when it is neither, as several rectangles. */
function fitSpace(blob: Blob, labels: Int32Array, w: number, least: { readonly w: number; readonly h: number }): Piece[] {
  const bw = blob.x1 - blob.x0;
  const bh = blob.y1 - blob.y0;
  const space = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (labels[(y + blob.y0) * w + x + blob.x0] === blob.id) space[y * bw + x] = 1;
  const sums = integral(space, bw, bh);
  const box = trimmed(sums, bw, bh);
  const place = (piece: Piece): Piece => ({
    fit: piece.fit,
    x0: piece.x0 + blob.x0,
    y0: piece.y0 + blob.y0,
    x1: piece.x1 + blob.x0,
    y1: piece.y1 + blob.y0,
    cut: piece.cut && { corner: piece.cut.corner, x: piece.cut.x + blob.x0, y: piece.cut.y + blob.y0 },
  });
  const fill = sumIn(sums, bw, box) / boxArea(box);
  if (fill >= 0.9) return [place({ ...box, fit: fill })];
  const corner = bestCut(sums, bw, box);
  if (corner.fit >= 0.9) return [place(corner)];
  return rectangles(space, bw, bh, least).map(place);
}

/** Leaves out door recesses and other slivers along the edges. */
function trimmed(sums: Float64Array, w: number, h: number): Box {
  let [x0, y0, x1, y1] = [0, 0, w, h];
  const sliver = (box: Box, across: number) => sumIn(sums, w, box) < across * 0.14;
  while (y1 - y0 > 2 && sliver({ x0, y0, x1, y1: y0 + 1 }, x1 - x0)) y0++;
  while (y1 - y0 > 2 && sliver({ x0, y0: y1 - 1, x1, y1 }, x1 - x0)) y1--;
  while (x1 - x0 > 2 && sliver({ x0, y0, x1: x0 + 1, y1 }, y1 - y0)) x0++;
  while (x1 - x0 > 2 && sliver({ x0: x1 - 1, y0, x1, y1 }, y1 - y0)) x1--;
  return { x0, y0, x1, y1 };
}

function bestCut(sums: Float64Array, w: number, box: Box): Piece {
  const total = boxArea(box);
  const filled = sumIn(sums, w, box);
  const bw = box.x1 - box.x0;
  const bh = box.y1 - box.y0;
  let best: Piece = { ...box, fit: filled / total };
  for (const corner of CORNERS) {
    for (let cw = Math.ceil(bw * 0.15); cw <= bw * 0.85; cw += 2) {
      for (let ch = Math.ceil(bh * 0.15); ch <= bh * 0.85; ch += 2) {
        const west = corner[1] === 'w';
        const north = corner[0] === 'n';
        const x = west ? box.x0 + cw : box.x1 - cw;
        const y = north ? box.y0 + ch : box.y1 - ch;
        const gone = { x0: west ? box.x0 : x, y0: north ? box.y0 : y, x1: west ? x : box.x1, y1: north ? y : box.y1 };
        const fit = (filled + boxArea(gone) - 2 * sumIn(sums, w, gone)) / total;
        if (fit > best.fit) best = { ...box, cut: { corner, x, y }, fit };
      }
    }
  }
  return best;
}

/** Takes the largest free rectangle until only leftovers remain. */
function rectangles(space: Mask, w: number, h: number, least: { readonly w: number; readonly h: number }): Piece[] {
  const pieces: Piece[] = [];
  const left = space.slice();
  const enough = space.reduce((sum, value) => sum + value, 0) * 0.07;
  while (pieces.length < 6) {
    const box = largestRectangle(left, w, h, least);
    if (!box || boxArea(box) < enough) break;
    pieces.push({ ...box, fit: 0.85 });
    for (let y = box.y0; y < box.y1; y++) left.fill(0, y * w + box.x0, y * w + box.x1);
  }
  return pieces;
}

function largestRectangle(space: Mask, w: number, h: number, least: { readonly w: number; readonly h: number }): Box | null {
  const heights = new Uint16Array(w + 1);
  let best: Box | null = null;
  for (let y = 0; y < h; y++) {
    const stack: number[] = [];
    for (let x = 0; x <= w; x++) {
      if (x < w) heights[x] = space[y * w + x] ? heights[x] + 1 : 0;
      while (stack.length && heights[stack[stack.length - 1]] >= heights[x]) {
        const tall = heights[stack.pop() as number];
        const x0 = stack.length ? stack[stack.length - 1] + 1 : 0;
        if (tall >= least.h && x - x0 >= least.w && (!best || tall * (x - x0) > boxArea(best))) best = { x0, x1: x, y0: y + 1 - tall, y1: y + 1 };
      }
      stack.push(x);
    }
  }
  return best;
}

/** Rooms share walls, so boxes away from the rest are legends or title blocks. */
function largestGroup(pieces: readonly Piece[], reach: number): Piece[] {
  const left = new Set(pieces);
  let best: { readonly area: number; readonly group: Piece[] } = { area: 0, group: [] };
  for (const piece of pieces) {
    if (!left.delete(piece)) continue;
    const group = [piece];
    for (const member of group) {
      for (const other of left) {
        if (other.x0 - reach > member.x1 || other.x1 + reach < member.x0 || other.y0 - reach > member.y1 || other.y1 + reach < member.y0) continue;
        left.delete(other);
        group.push(other);
      }
    }
    const area = group.reduce((sum, entry) => sum + boxArea(entry), 0);
    if (area > best.area) best = { area, group };
  }
  return best.group;
}

// ── Tidying up ────────────────────────────────────────────────────────────────────────────────────

function toRooms(pieces: readonly Piece[], wall: number): FoundRoom[] {
  const x = aligner(pieces.flatMap((piece) => [piece.x0, piece.x1, ...(piece.cut ? [piece.cut.x] : [])]), wall);
  const y = aligner(pieces.flatMap((piece) => [piece.y0, piece.y1, ...(piece.cut ? [piece.cut.y] : [])]), wall);
  const rooms = pieces
    .map((piece): FoundRoom => {
      const shape = { x: x(piece.x0), y: y(piece.y0), w: x(piece.x1) - x(piece.x0), h: y(piece.y1) - y(piece.y0) };
      if (!piece.cut) return { shape };
      const { corner } = piece.cut;
      const cut = { corner, w: Math.abs(x(piece.cut.x) - (corner[1] === 'w' ? shape.x : shape.x + shape.w)), h: Math.abs(y(piece.cut.y) - (corner[0] === 'n' ? shape.y : shape.y + shape.h)) };
      return { shape, cut: fitCut(shape, cut) };
    })
    .filter(({ shape }) => shape.w > 0 && shape.h > 0);
  return inReadingOrder(withoutOverlaps(rooms));
}

/** Both faces of a wall, and walls that are in line, land on one shared line. */
function aligner(edges: readonly number[], reach: number): (edge: number) => number {
  const lines = new Map<number, number>();
  const sorted = [...new Set(edges)].sort((a, b) => a - b);
  for (let start = 0; start < sorted.length; ) {
    const group = sorted.slice(start).filter((edge) => edge - sorted[start] <= reach);
    const line = Math.round((group[0] + group[group.length - 1]) / 2);
    for (const edge of group) lines.set(edge, line);
    start += group.length;
  }
  return (edge) => lines.get(edge) ?? edge;
}

/** Where two rooms still overlap, the plain one gives way. */
function withoutOverlaps(rooms: readonly FoundRoom[]): FoundRoom[] {
  const kept: FoundRoom[] = [];
  const firstKept = (room: FoundRoom) => (room.cut ? 0 : 1);
  for (const room of [...rooms].sort((a, b) => firstKept(a) - firstKept(b) || b.shape.w * b.shape.h - a.shape.w * a.shape.h)) {
    let { shape } = room;
    const blocked = kept.flatMap(roomRects);
    if (room.cut) {
      if (!roomRects(room).some((rect) => blocked.some((other) => overlap(rect, other)))) kept.push(room);
      else kept.push(...roomRects(room).filter((rect) => !blocked.some((other) => overlap(rect, other))).map((rect) => ({ shape: rect })));
      continue;
    }
    for (const other of blocked) if (overlap(shape, other)) shape = trimAway(shape, other);
    if (shape.w * shape.h >= room.shape.w * room.shape.h * 0.4) kept.push({ shape });
  }
  return kept;
}

const overlap = (a: RoomShape, b: RoomShape) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The largest part of a box that stays clear of another. */
function trimAway({ x, y, w, h }: RoomShape, other: RoomShape): RoomShape {
  const parts: RoomShape[] = [
    { x, y, w: other.x - x, h },
    { x: other.x + other.w, y, w: x + w - other.x - other.w, h },
    { x, y, w, h: other.y - y },
    { x, y: other.y + other.h, w, h: y + h - other.y - other.h },
  ];
  const size = (part: RoomShape) => (part.w > 0 && part.h > 0 ? part.w * part.h : 0);
  const largest = parts.reduce((best, part) => (size(part) > size(best) ? part : best));
  return size(largest) ? largest : { x, y, w: 0, h: 0 };
}

function inReadingOrder(rooms: readonly FoundRoom[]): FoundRoom[] {
  const left = [...rooms].sort((a, b) => a.shape.y - b.shape.y);
  const ordered: FoundRoom[] = [];
  while (left.length) {
    const { y, h } = left[0].shape;
    const row = left.filter((room) => room.shape.y < y + h / 2);
    ordered.push(...row.sort((a, b) => a.shape.x - b.shape.x));
    for (const room of row) left.splice(left.indexOf(room), 1);
  }
  return ordered;
}
