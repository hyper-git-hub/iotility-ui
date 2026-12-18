import { RoomShape } from './sb.model';
import { WallSetting, followWalls } from './plan-contour';
import { MIN_ROOM_H, MIN_ROOM_W, PlanPoint, RoomPoint, fromOutline, roomArea } from './sb.plans';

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
  /** Corner points from the shape's top left, unless the room is a plain rectangle; `bend` curves the wall to the next one. */
  readonly corners?: readonly RoomPoint[];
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

interface Attempt {
  readonly score: number;
  /** Following slanted and curved walls is slow, so only the attempt that wins does it. */
  readonly rooms: () => FoundRoom[];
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
const WALLS = [1, 2, 3, 4, 5, 6, 8];
const WIDE_DOOR = 65;
const NARROW_DOOR = 35;
const WIDE_OPENING = 90;
/** Two lines this close together are the faces of one wall, or a window in it. */
const HOLLOW = 8;
const SOLID = 5;
const MAX_WINDOW = 0.35;
/** Below this share of the floor a space is more likely a piece of furniture than a room. */
const SMALL_SHARE = 0.02;
/** A crossed box's side is a front, not a wall, up to this share of its thickest side. */
const THIN_SIDE = 0.65;
const MAX_SIDE = 0.03;
/** A shorter side is a door recess, a pillar or furniture. */
const STRAIGHT = 28;
const MIN_CONTRAST = 24;


/** Rooms in the image's own pixels, in reading order. */
export function findRooms(image: GrayImage): FoundRoom[] {
  const { w, h } = image;
  const scale = Math.max(w, h) / BASE;
  const { ink, faint } = inkOf(image);
  const thick = wallThickness(withoutCrossedBoxes(ink, w, h, scale), w, h, scale);
  let best: Attempt = { score: 0, rooms: () => [], wall: 1 };
  const attempt = (wall: number, door: number): void => {
    const drawn = atLeast(thick, wall);
    const usual = usualThickness(withoutSpecks(drawn, w, h, 60 * scale), thick);
    const walls = withoutFurniture(drawn, w, h, scale, usual);
    const upright = closeOpenings(walls, faint, w, h, door * scale, { least: usual * 0.44, most: Math.max(wall * 3, 12 * scale) });
    const closed = closeSlantedDoors(upright, walls, w, h, door * scale, usual);
    const { rooms, score } = roomsBetween(withoutSpecks(closed, w, h, 45 * scale), walls, w, h, scale, usual);
    // Thin lines are more often furniture than walls, so they have to do clearly better.
    const trust = Math.min(1, 0.7 + (0.06 * wall) / scale);
    if (score * trust > best.score) best = { score: score * trust, rooms, wall };
  };
  for (const wall of new Set(WALLS.map((size) => Math.max(1, Math.round(size * scale))))) attempt(wall, WIDE_DOOR);
  for (const door of [NARROW_DOOR, WIDE_OPENING]) attempt(best.wall, door);
  return inReadingOrder(best.rooms());
}

// ── Pixels ────────────────────────────────────────────────────────────────────────────────────────

/** What is drawn, whether dark on light paper or light on a blueprint, even where the paper is shaded. */
function inkOf({ w, h, data }: GrayImage): { readonly ink: Mask; /** With thin grey lines, such as windows, too. */ readonly faint: Mask } {
  const sums = integral(data, w, h);
  const reach = Math.round(Math.max(w, h) / 14);
  const contrast = new Float32Array(w * h);
  let lean = 0;
  for (let y = 0; y < h; y++) {
    const top = Math.max(0, y - reach);
    const bottom = Math.min(h, y + reach + 1);
    const rows = bottom - top;
    const y0 = top * (w + 1);
    const y1 = bottom * (w + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - reach);
      const x1 = Math.min(w, x + reach + 1);
      const sum = sums[y1 + x1] - sums[y0 + x1] - sums[y1 + x0] + sums[y0 + x0];
      const value = data[y * w + x] - sum / ((x1 - x0) * rows);
      contrast[y * w + x] = value;
      lean += value ** 3;
    }
  }
  const sign = lean < 0 ? -1 : 1;
  const levels = new Uint32Array(256);
  for (const value of contrast) levels[Math.max(0, Math.min(255, Math.round(value * sign)))]++;
  const limit = Math.max(MIN_CONTRAST, split(levels));
  const above = (least: number): Mask => {
    const mask = new Uint8Array(w * h);
    for (let at = 0; at < mask.length; at++) if (contrast[at] * sign > least) mask[at] = 1;
    return mask;
  };
  return { ink: above(limit), faint: above(MIN_CONTRAST) };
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

/** Thickness of what is drawn. Where walls are mostly drawn as two lines, those count as one solid wall. */
function wallThickness(ink: Mask, w: number, h: number, scale: number): Uint16Array {
  const thick = thickness(ink, w, h);
  const gaps = thickness(ink.map((value) => 1 - value), w, h);
  const between = withoutSpecks(gaps.map((gap) => (gap > 0 && gap <= HOLLOW * scale ? 1 : 0)), w, h, 30 * scale);
  const solid = withoutSpecks(atLeast(thick, SOLID * scale), w, h, 60 * scale);
  const isHollow = count(between) > count(solid);
  return isHollow ? thickness(ink.map((value, at) => value | between[at]), w, h) : thick;
}

const count = (mask: ArrayLike<number>) => {
  let held = 0;
  for (let at = 0; at < mask.length; at++) held += mask[at];
  return held;
};

/** Drops chairs, tables and letters: loose shapes that are neither long nor as slim as a piece of wall. */
function withoutFurniture(mask: Mask, w: number, h: number, scale: number, wall: number): Mask {
  return keepBlobs(mask, w, h, ({ x0, y0, x1, y1 }) => {
    const [long, short] = [Math.max(x1 - x0, y1 - y0), Math.min(x1 - x0, y1 - y0)];
    return long >= 100 * scale || (long >= 36 * scale && short <= wall * 2);
  });
}

function atLeast(thick: Uint16Array, wall: number): Mask {
  const mask = new Uint8Array(thick.length);
  for (let at = 0; at < thick.length; at++) if (thick[at] >= wall) mask[at] = 1;
  return mask;
}

/** The median over all wall pixels. */
function usualThickness(walls: Mask, thick: Uint16Array): number {
  const sizes = thick.filter((_, at) => walls[at] === 1).sort();
  return sizes[sizes.length >> 1] ?? 1;
}

function transpose<T extends Uint8Array | Uint16Array | Int32Array>(data: T, w: number, h: number): T {
  const turned = data.slice() as T;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) turned[x * h + y] = data[y * w + x];
  return turned;
}

/** Connected areas of `value`, with each pixel's area in `labels`. */
function blobsOf(mask: ArrayLike<number>, value: 0 | 1, w: number, h: number): { readonly labels: Int32Array; readonly blobs: Blob[] } {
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
function withoutSpecks(mask: ArrayLike<number>, w: number, h: number, span: number): Mask {
  return keepBlobs(mask, w, h, ({ x0, y0, x1, y1 }) => Math.max(x1 - x0, y1 - y0) >= span);
}

function keepBlobs(mask: ArrayLike<number>, w: number, h: number, keep: (blob: Blob) => boolean): Mask {
  const { labels, blobs } = blobsOf(mask, 1, w, h);
  const kept = blobs.map(keep);
  const result = new Uint8Array(w * h);
  for (let at = 0; at < result.length; at++) if (labels[at] >= 0 && kept[labels[at]]) result[at] = 1;
  return result;
}

// ── Crossed boxes ─────────────────────────────────────────────────────────────────────────────────

/**
 * A box with both diagonals drawn is a built-in closet, or a lift or shaft. The cross goes, and so do
 * sides drawn clearly thinner than the thickest one, so a closet becomes part of the room it stands
 * in. A lift has walls all around and stays a space of its own.
 */
function withoutCrossedBoxes(ink: Mask, w: number, h: number, scale: number): Mask {
  const cleared = ink.slice();
  const clear = ({ x0, y0, x1, y1 }: Box) => {
    for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) cleared.fill(0, y * w + Math.max(0, x0), y * w + Math.min(w, x1));
  };
  for (const box of crossedBoxes(ink, w, h, scale)) {
    const { x0, y0, x1, y1 } = box;
    clear(box);
    const top = sideThickness(ink, w, (x) => y0 * w + x, -w, x0, x1);
    const bottom = sideThickness(ink, w, (x) => (y1 - 1) * w + x, w, x0, x1);
    const left = sideThickness(ink, w, (y) => y * w + x0, -1, y0, y1);
    const right = sideThickness(ink, w, (y) => y * w + x1 - 1, 1, y0, y1);
    const thin = Math.max(top, bottom, left, right) * THIN_SIDE;
    if (top <= thin) clear({ x0, y0: y0 - top - 1, x1, y1: y0 });
    if (bottom <= thin) clear({ x0, y0: y1, x1, y1: y1 + bottom + 1 });
    if (left <= thin) clear({ x0: x0 - left - 1, y0, x1: x0, y1 });
    if (right <= thin) clear({ x0: x1, y0, x1: x1 + right + 1, y1 });
  }
  return cleared;
}

/** Median depth of the line just outside a box's side; `out` steps one pixel away from the box. */
function sideThickness(ink: Mask, w: number, at: (along: number) => number, out: number, from: number, to: number): number {
  const depths: number[] = [];
  for (let along = from; along < to; along++) {
    let pixel = at(along) + out;
    let depth = 0;
    while (depth < w * MAX_SIDE && ink[pixel]) {
      depth++;
      pixel += out;
    }
    depths.push(depth);
  }
  return depths.sort((a, b) => a - b)[depths.length >> 1];
}

/** The diagonals leave four triangles that each fill half of their own box and together fill the whole. */
function crossedBoxes(ink: Mask, w: number, h: number, scale: number): Box[] {
  const slack = 8 * scale;
  const triangles = blobsOf(ink, 0, w, h).blobs.filter((blob) => {
    const fill = blob.area / boxArea(blob);
    return fill > 0.38 && fill < 0.66 && blob.area > 40 * scale * scale && Math.max(blob.x1 - blob.x0, blob.y1 - blob.y0) < w * 0.3;
  });
  // Lines eat the sharp corners, so the tips stop a little short of the centre.
  const tip = 16 * scale;
  const boxes = triangles.flatMap((top): Box[] => {
    const x = (top.x0 + top.x1) / 2;
    const bottom = triangles.find((other) => Math.abs(other.x0 - top.x0) <= slack && Math.abs(other.x1 - top.x1) <= slack && other.y0 > top.y0 && Math.abs(other.y0 - top.y1) <= tip);
    if (!bottom) return [];
    const y = (top.y1 + bottom.y0) / 2;
    const level = (other: Blob) => other !== top && other !== bottom && Math.abs((other.y0 + other.y1) / 2 - y) <= slack;
    const left = triangles.find((other) => level(other) && other.x0 < x && Math.abs(x - other.x1) <= tip);
    const right = triangles.find((other) => level(other) && other.x1 > x && Math.abs(other.x0 - x) <= tip);
    return left && right ? [[bottom, left, right].reduce<Box>(around, top)] : [];
  });
  // Closets side by side share one front.
  return boxes.reduce<Box[]>((merged, box) => {
    const row = merged.find((other) => {
      const beside = Math.abs(other.y0 - box.y0) <= slack && Math.abs(other.y1 - box.y1) <= slack && Math.max(other.x0, box.x0) - Math.min(other.x1, box.x1) <= slack * 1.5;
      const stacked = Math.abs(other.x0 - box.x0) <= slack && Math.abs(other.x1 - box.x1) <= slack && Math.max(other.y0, box.y0) - Math.min(other.y1, box.y1) <= slack * 1.5;
      return beside || stacked;
    });
    return row ? [...merged.filter((other) => other !== row), around(row, box)] : [...merged, box];
  }, []);
}

const around = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });

// ── Openings ──────────────────────────────────────────────────────────────────────────────────────

interface WallEnd extends PlanPoint {
  /** Which way the wall points past its end. */
  readonly dx: number;
  readonly dy: number;
}

/**
 * Doors in slanted and curved walls: wall ends that face each other across a door's width are
 * joined. Upright doors are closed by `closeOpenings` already, so only slanted gaps are joined here.
 */
function closeSlantedDoors(closed: Mask, walls: Mask, w: number, h: number, door: number, usual: number): Mask {
  const ends = wallEnds(walls, w, h, usual);
  const result = closed.slice();
  for (const a of ends) {
    let best: WallEnd | null = null;
    for (const b of ends) {
      const [gx, gy] = [b.x - a.x, b.y - a.y];
      const gap = Math.hypot(gx, gy);
      if (gap < usual * 2 || gap > door * 1.4 || (best && gap >= Math.hypot(best.x - a.x, best.y - a.y))) continue;
      // Both walls point at each other, as the two sides of a door in one wall do.
      const facing = (a.dx * gx + a.dy * gy) / gap > 0.9 && -(b.dx * gx + b.dy * gy) / gap > 0.9 && -(a.dx * b.dx + a.dy * b.dy) > 0.8;
      // At least 20° off upright; gaps closer to upright are left to `closeOpenings`.
      const slanted = Math.min(Math.abs(gx), Math.abs(gy)) > gap * 0.34;
      if (facing && slanted) best = b;
    }
    if (best) stamp(result, w, h, a, best, Math.max(1, Math.round(usual)));
  }
  return result;
}

/** Where walls stop: wall pixels with nearly all the wall around them on one side. */
function wallEnds(walls: Mask, w: number, h: number, usual: number): WallEnd[] {
  const reach = Math.max(3, Math.round(usual * 2.5));
  const count = integral(walls, w, h);
  const [xs, ys] = [new Float64Array(w * h), new Float64Array(w * h)];
  for (let at = 0; at < walls.length; at++) {
    if (!walls[at]) continue;
    xs[at] = at % w;
    ys[at] = (at - xs[at]) / w;
  }
  const [sumX, sumY] = [integral(xs, w, h), integral(ys, w, h)];
  const window = (sums: Float64Array, x: number, y: number) => {
    const [x0, y0, x1, y1] = [Math.max(0, x - reach), Math.max(0, y - reach), Math.min(w, x + reach + 1), Math.min(h, y + reach + 1)];
    return sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0];
  };
  const tips: (WallEnd & { readonly length: number })[] = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const at = y * w + x;
      if (!walls[at] || (walls[at - 1] && walls[at + 1] && walls[at - w] && walls[at + w])) continue;
      const pixels = window(count, x, y);
      const [dx, dy] = [x - window(sumX, x, y) / pixels, y - window(sumY, x, y) / pixels];
      const length = Math.hypot(dx, dy);
      if (length >= reach * 0.45 && pixels < (2 * reach + 1) ** 2 * 0.35) tips.push({ x, y, dx: dx / length, dy: dy / length, length });
    }
  }
  // One end per wall: the pixel furthest out among those close together.
  const ends: (WallEnd & { readonly length: number })[] = [];
  for (const tip of tips.sort((a, b) => b.length - a.length)) if (!ends.some((end) => Math.hypot(end.x - tip.x, end.y - tip.y) < usual * 2)) ends.push(tip);
  return ends;
}

/** A thick straight line from one point to another. */
function stamp(mask: Mask, w: number, h: number, from: PlanPoint, to: PlanPoint, thick: number): void {
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y));
  const half = Math.floor(thick / 2);
  for (let step = 0; step <= steps; step++) {
    const [cx, cy] = [Math.round(from.x + ((to.x - from.x) * step) / steps), Math.round(from.y + ((to.y - from.y) * step) / steps)];
    for (let y = Math.max(0, cy - half); y <= Math.min(h - 1, cy + half); y++) mask.fill(1, y * w + Math.max(0, cx - half), y * w + Math.min(w, cx + half + 1));
  }
}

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

/**
 * Walls have a thickness and are never quite straight, so rooms are not read from the pixels one by
 * one. The straight walls of all rooms give one set of lines, the lines divide the plan into tiles,
 * and every tile goes to the space that fills it. Neighbours therefore share their walls exactly.
 */
function roomsBetween(walls: Mask, drawn: Mask, w: number, h: number, scale: number, wall: number): { readonly rooms: () => FoundRoom[]; readonly score: number } {
  const reach = wall * 2 + 8 * scale;
  const { labels, blobs } = blobsOf(walls, 0, w, h);
  const least = { w: MIN_ROOM_W * scale * 0.75, h: MIN_ROOM_H * scale * 0.75 };
  const spaces = blobs.filter((blob) => blob.x0 > 0 && blob.y0 > 0 && blob.x1 < w && blob.y1 < h && blob.x1 - blob.x0 >= least.w && blob.y1 - blob.y0 >= least.h && blob.area >= least.w * least.h);
  const inside = largestGroup(spaces.filter((blob) => !surrounds(blob, spaces)), 16 * scale);
  if (!inside.length) return { rooms: () => [], score: 0 };
  const whole = healed(labels, w, h, 10 * scale);
  const turned = transpose(whole, w, h);
  const xs = linesOf(inside.flatMap((blob) => withOuterEdges(straightEdges(whole, w, blob, scale), blob.x0, blob.x1, reach)), reach);
  const ys = linesOf(inside.flatMap((blob) => withOuterEdges(straightEdges(turned, h, { ...blob, x0: blob.y0, x1: blob.y1, y0: blob.x0, y1: blob.x1 }, scale), blob.y0, blob.y1, reach)), reach);
  const tiles = tilesOf(whole, walls, w, inside, xs, ys);
  const found = inside.flatMap((_, index) => partsOf(tiles.owner, tiles.across, index).map((part) => ({ index, part })));
  const rooms: { readonly room: FoundRoom; readonly index: number }[] = [];
  const sizes: number[] = [];
  let explained = 0;
  for (const { index, part } of found) {
    const room = fromOutline(part.outline.map(({ x, y }) => ({ x: xs[x], y: ys[y] })));
    if (room.shape.w < least.w || room.shape.h < least.h) continue;
    const own = part.tiles.reduce((sum, tile) => sum + tiles.filled[tile * inside.length + index], 0);
    const open = part.tiles.reduce((sum, tile) => sum + tiles.open[tile], 0);
    rooms.push({ room, index });
    sizes.push(own);
    explained += own * (own / open) ** 3;
  }
  const total = sizes.reduce((sum, size) => sum + size, 0);
  const sizeable = sizes.filter((size) => size >= total * SMALL_SHARE).length;
  // Many small spaces mean furniture was taken for walls.
  const score = rooms.length ? (explained / (w * h)) * (1 + 0.08 * Math.min(sizeable, 12)) * (sizeable / rooms.length) ** 0.5 : 0;
  const setting = { scale, wall, xs, ys, reach };
  const follow = (): FoundRoom[] => {
    const parts = rooms.reduce((counts, { index }) => counts.set(index, (counts.get(index) ?? 0) + 1), new Map<number, number>());
    // A space split in parts keeps its tiles; one whose tiles all went to a neighbour across a slanted wall still gets its room.
    const cutOff = cutOffPieces(labels, blobs, inside, walls, drawn, w, h, WIDE_OPENING * scale);
    /** Spaces that became part of another room. */
    const joinedInto = new Set<number>();
    const ownWalls = (index: number): FoundRoom | null => {
      if (joinedInto.has(inside[index].id)) return null;
      const pieces = cutOff.get(inside[index].id);
      // Pieces cut off by gaps closed as doorways belong to the room when together they make a curve, such as the round end of a hall with a stair in it.
      const joined = pieces && alongWalls(whole, w, [inside[index], ...pieces.spaces], setting, pieces.gaps);
      if (!pieces || !joined?.corners?.some((corner) => corner.bend)) return alongWalls(whole, w, [inside[index]], setting);
      for (const space of pieces.spaces) joinedInto.add(space.id);
      return joined;
    };
    const found = [
      ...rooms.map(({ room, index }) => ({ room: parts.get(index) !== 1 ? room : joinedInto.has(inside[index].id) ? null : (ownWalls(index) ?? room) })),
      ...inside.flatMap((_, index) => (parts.has(index) ? [] : [{ room: ownWalls(index) }])),
    ];
    return found.flatMap(({ room }) => (room && room.shape.w >= least.w && room.shape.h >= least.h ? [room] : []));
  };
  return { rooms: follow, score };
}

/** The walls around some spaces, where they slant or curve; null when they are all upright, so the shared tile lines stay. */
function alongWalls(labels: Int32Array, w: number, spaces: readonly Blob[], setting: WallSetting, gaps: ReadonlySet<number> = new Set()): FoundRoom | null {
  const ids = new Set(spaces.map((space) => space.id));
  const [x0, y0] = [Math.min(...spaces.map((space) => space.x0)), Math.min(...spaces.map((space) => space.y0))];
  const [x1, y1] = [Math.max(...spaces.map((space) => space.x1)), Math.max(...spaces.map((space) => space.y1))];
  const wide = x1 - x0;
  const pixels: number[] = [];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) if (ids.has(labels[y * w + x]) || gaps.has(y * w + x)) pixels.push((y - y0) * wide + (x - x0));
  }
  const [edge] = outlinesOf(pixels, wide);
  const walls = edge && followWalls(edge.map((point) => ({ x: point.x + x0, y: point.y + y0 })), setting);
  if (!walls) return null;
  const room = fromOutline(walls);
  // Moved out to the middle of its walls, a room grows a little; much more or less means the edge was misread.
  const ratio = roomArea(room) / pixels.length;
  return ratio > 0.9 && ratio < 1.6 ? room : null;
}

/**
 * Spaces that only closed gaps part from a room, with those gaps: small pieces behind gaps closed as
 * doorways, and rooms behind a closed line too long to be a doorway. A piece that also opens onto
 * another room through a doorway is a passage and stays apart.
 */
function cutOffPieces(labels: Int32Array, blobs: readonly Blob[], rooms: readonly Blob[], walls: Mask, drawn: Mask, w: number, h: number, longest: number): Map<number, { readonly spaces: Blob[]; readonly gaps: Set<number> }> {
  const roomIds = new Set(rooms.map((room) => room.id));
  const gap = new Uint8Array(walls.length);
  for (let at = 0; at < walls.length; at++) gap[at] = walls[at] && !drawn[at] ? 1 : 0;
  const { labels: gapLabels, blobs: gapBlobs } = blobsOf(gap, 1, w, h);
  /** The spaces each closed gap touches. */
  const touching = gapBlobs.map(() => new Set<number>());
  for (let at = 0; at < gap.length; at++) {
    if (!gap[at]) continue;
    const x = at % w;
    for (const next of [x > 0 ? at - 1 : -1, x < w - 1 ? at + 1 : -1, at - w, at + w]) if (next >= 0 && next < gap.length && labels[next] >= 0) touching[gapLabels[at]].add(labels[next]);
  }
  const inside = (blob: Blob) => blob.x0 > 0 && blob.y0 > 0 && blob.x1 < w && blob.y1 < h;
  const neighbours = new Map<number, Set<number>>();
  /** Spaces parted by a closed line longer than any doorway, which no wall or door explains. */
  const parted = new Set<string>();
  touching.forEach((spaces, index) => {
    const { x0, y0, x1, y1 } = gapBlobs[index];
    for (const a of spaces) {
      for (const b of spaces) {
        if (a === b) continue;
        neighbours.set(a, (neighbours.get(a) ?? new Set()).add(b));
        if (Math.max(x1 - x0, y1 - y0) > longest) parted.add(`${a},${b}`);
      }
    }
  });
  const result = new Map<number, { readonly spaces: Blob[]; readonly gaps: Set<number> }>();
  for (const room of rooms) {
    const found = new Set<number>();
    const queue = [room.id];
    for (const id of queue) {
      for (const next of neighbours.get(id) ?? []) {
        if (next === room.id || found.has(next) || !inside(blobs[next])) continue;
        if (roomIds.has(next) ? !parted.has(`${id},${next}`) : [...(neighbours.get(next) ?? [])].some((other) => other !== room.id && roomIds.has(other) && !parted.has(`${next},${other}`))) {
          // Another room behind a doorway, or a piece that also opens onto one, is a separate room or a passage.
          continue;
        }
        found.add(next);
        queue.push(next);
      }
    }
    if (!found.size) continue;
    const members = new Set([room.id, ...found]);
    const gaps = new Set<number>();
    touching.forEach((spaces, index) => {
      if (![...spaces].every((id) => members.has(id))) return;
      const { x0, y0, x1, y1 } = gapBlobs[index];
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (gapLabels[y * w + x] === index) gaps.add(y * w + x);
    });
    result.set(room.id, { spaces: [...found].map((id) => blobs[id]), gaps });
  }
  return result;
}

/** The paper between a sheet's border and the building. */
function surrounds(blob: Blob, others: readonly Blob[]): boolean {
  if (blob.area > boxArea(blob) * 0.6) return false;
  const held = others.filter((other) => other !== blob && other.x0 >= blob.x0 && other.y0 >= blob.y0 && other.x1 <= blob.x1 && other.y1 <= blob.y1);
  return held.length > 0 && held.length >= (others.length - 1) * 0.8;
}

/** Rooms share walls, so boxes away from the rest are legends or title blocks. */
function largestGroup(spaces: readonly Blob[], reach: number): Blob[] {
  const left = new Set(spaces);
  let best: { readonly area: number; readonly group: Blob[] } = { area: 0, group: [] };
  for (const space of spaces) {
    if (!left.delete(space)) continue;
    const group = [space];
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

/** Spaces without the thin lines drawn in them. */
function healed(labels: Int32Array, w: number, h: number, widest: number): Int32Array {
  const whole = labels.slice();
  const heal = (from: number, step: number, length: number): void => {
    let last = -1;
    for (let at = 0; at < length; at++) {
      const label = labels[from + at * step];
      if (label < 0) continue;
      if (last >= 0 && at - last > 1 && at - last <= widest + 1 && labels[from + last * step] === label) {
        for (let gap = last + 1; gap < at; gap++) whole[from + gap * step] = label;
      }
      last = at;
    }
  };
  for (let y = 0; y < h; y++) heal(y * w, 1, w);
  for (let x = 0; x < w; x++) heal(x, w, h);
  return whole;
}

/** Where a space has a long enough straight side that runs down the image. */
function straightEdges(labels: Int32Array, w: number, { id, x0, y0, x1, y1 }: Blob, scale: number): number[] {
  const lengths = new Uint32Array(x1 - x0 + 5);
  for (let y = y0; y < y1; y++) {
    let was = false;
    for (let x = x0; x <= x1; x++) {
      const is = x < x1 && labels[y * w + x] === id;
      if (is !== was) lengths[x - x0 + 2]++;
      was = is;
    }
  }
  // A side that is not quite straight is spread over a few pixels.
  const around = (at: number) => lengths[at - 2] + lengths[at - 1] + lengths[at] + lengths[at + 1] + lengths[at + 2];
  const sides: { readonly at: number; readonly length: number }[] = [];
  for (let at = 2; at < lengths.length - 2; at++) if (around(at) >= STRAIGHT * scale) sides.push({ at, length: around(at) });
  const picked: number[] = [];
  for (const { at } of sides.sort((a, b) => b.length - a.length)) if (!picked.some((other) => Math.abs(other - at) < 12 * scale)) picked.push(at);
  return picked.map((at) => at - 2 + x0);
}

/** A space's outer edges where it has no upright wall, so rooms such as triangles still get lines around them. */
function withOuterEdges(edges: readonly number[], low: number, high: number, reach: number): number[] {
  const near = (at: number) => edges.some((edge) => Math.abs(edge - at) <= reach);
  return [...edges, ...[low, high].filter((at) => !near(at))];
}

/** Both faces of a wall, and walls that are in line, become one line. */
function linesOf(edges: readonly number[], reach: number): number[] {
  const sorted = [...new Set(edges)].sort((a, b) => a - b);
  const lines: number[] = [];
  for (let start = 0; start < sorted.length; ) {
    let end = start;
    while (end + 1 < sorted.length && sorted[end + 1] - sorted[start] <= reach) end++;
    lines.push(Math.round((sorted[start] + sorted[end]) / 2));
    start = end + 1;
  }
  return lines;
}

interface Tiles {
  readonly across: number;
  /** Which space a tile belongs to, or -1. */
  readonly owner: Int32Array;
  /** Pixels per tile and space. */
  readonly filled: Uint32Array;
  /** Pixels per tile that are not wall. */
  readonly open: Uint32Array;
}

function tilesOf(labels: Int32Array, walls: Mask, w: number, spaces: readonly Blob[], xs: readonly number[], ys: readonly number[]): Tiles {
  const across = Math.max(0, xs.length - 1);
  const count = across * Math.max(0, ys.length - 1);
  const filled = new Uint32Array(count * spaces.length);
  const open = new Uint32Array(count);
  /** Pixels per tile that are in none of the spaces, such as the yard or a closet. */
  const other = new Uint32Array(count);
  const owner = new Int32Array(count).fill(-1);
  const indexOf = new Map(spaces.map((space, index) => [space.id, index]));
  for (let tile = 0; tile < count; tile++) {
    const [column, row] = [tile % across, Math.floor(tile / across)];
    for (let y = ys[row]; y < ys[row + 1]; y++) {
      for (let x = xs[column]; x < xs[column + 1]; x++) {
        const label = labels[y * w + x];
        if (label < 0 && walls[y * w + x]) continue;
        open[tile]++;
        const index = indexOf.get(label);
        if (index === undefined) other[tile]++;
        else filled[tile * spaces.length + index]++;
      }
    }
    const size = (xs[column + 1] - xs[column]) * (ys[row + 1] - ys[row]);
    let most = size * 0.4;
    for (let index = 0; index < spaces.length; index++) {
      const pixels = filled[tile * spaces.length + index];
      if (pixels > most) [most, owner[tile]] = [pixels, index];
    }
  }
  return { across, owner: withSolidTiles(owner, other, xs, ys), filled, open };
}

/** Tiles that are mostly a wall or a counter go to the space they share the longest side with. */
function withSolidTiles(owner: Int32Array, other: Uint32Array, xs: readonly number[], ys: readonly number[]): Int32Array {
  const across = xs.length - 1;
  const result = owner.slice();
  for (let tile = 0; tile < owner.length; tile++) {
    const [column, row] = [tile % across, Math.floor(tile / across)];
    const [wide, tall] = [xs[column + 1] - xs[column], ys[row + 1] - ys[row]];
    if (owner[tile] >= 0 || other[tile] > wide * tall * 0.5) continue;
    const sides = new Map<number, number>();
    const add = (next: number, length: number) => {
      const space = owner[next] ?? -1;
      if (space >= 0) sides.set(space, (sides.get(space) ?? 0) + length);
    };
    if (column > 0) add(tile - 1, tall);
    if (column < across - 1) add(tile + 1, tall);
    add(tile - across, wide);
    add(tile + across, wide);
    const [longest] = [...sides].sort((a, b) => b[1] - a[1]);
    if (longest) result[tile] = longest[0];
  }
  return result;
}

interface Part {
  readonly tiles: readonly number[];
  /** Corners in tile lines. */
  readonly outline: readonly PlanPoint[];
}

/** The tiles of one space as connected parts without holes. */
function partsOf(owner: Int32Array, across: number, index: number): Part[] {
  const queue = [[...owner.keys()].filter((tile) => owner[tile] === index)];
  const parts: Part[] = [];
  for (let tiles = queue.pop(); tiles; tiles = queue.pop()) {
    const [first, ...rest] = connected(tiles, across);
    if (!first) continue;
    queue.push(...rest);
    const [outline, ...holes] = outlinesOf(first, across);
    // A room around another one is split, because an outline cannot have a hole.
    const hole = holes.find((points) => owner[points[0].y * across + points[0].x] >= 0 && owner[points[0].y * across + points[0].x] !== index);
    if (hole) {
      const edge = Math.min(...hole.map((point) => point.x));
      queue.push(first.filter((tile) => tile % across <= edge), first.filter((tile) => tile % across > edge));
    } else {
      parts.push({ tiles: first, outline });
    }
  }
  return parts;
}

/** Groups of tiles that touch, largest first. */
function connected(tiles: readonly number[], across: number): number[][] {
  const left = new Set(tiles);
  const groups: number[][] = [];
  for (const tile of tiles) {
    if (!left.delete(tile)) continue;
    const group = [tile];
    for (const member of group) {
      const column = member % across;
      for (const next of [column > 0 ? member - 1 : -1, column < across - 1 ? member + 1 : -1, member - across, member + across]) if (left.delete(next)) group.push(next);
    }
    groups.push(group);
  }
  return groups.sort((a, b) => b.length - a.length);
}

/** The outer outline of a group of tiles, followed by its holes. */
function outlinesOf(tiles: readonly number[], across: number): PlanPoint[][] {
  const held = new Set(tiles);
  const has = (x: number, y: number) => x >= 0 && x < across && held.has(y * across + x);
  /** Sides with the group on their right, by where they start. */
  const sides = new Map<string, { readonly from: PlanPoint; readonly dx: number; readonly dy: number }[]>();
  const add = (x: number, y: number, dx: number, dy: number) => sides.set(`${x},${y}`, [...(sides.get(`${x},${y}`) ?? []), { from: { x, y }, dx, dy }]);
  for (const tile of tiles) {
    const [x, y] = [tile % across, Math.floor(tile / across)];
    if (!has(x, y - 1)) add(x, y, 1, 0);
    if (!has(x + 1, y)) add(x + 1, y, 0, 1);
    if (!has(x, y + 1)) add(x + 1, y + 1, -1, 0);
    if (!has(x - 1, y)) add(x, y + 1, 0, -1);
  }
  const loops: PlanPoint[][] = [];
  for (const list of sides.values()) {
    while (list.length) {
      const corners: PlanPoint[] = [];
      let side = list.pop();
      while (side) {
        const { from, dx, dy }: { readonly from: PlanPoint; readonly dx: number; readonly dy: number } = side;
        corners.push(from);
        const next = sides.get(`${from.x + dx},${from.y + dy}`) ?? [];
        // Where two tiles only touch at a corner, turning right stays on the same one.
        const right = next.findIndex((entry) => entry.dx === -dy && entry.dy === dx);
        side = next.splice(right >= 0 ? right : 0, 1)[0];
      }
      loops.push(corners);
    }
  }
  const reach = (points: readonly PlanPoint[]) => Math.max(...points.map((point) => point.x)) - Math.min(...points.map((point) => point.x));
  return loops.sort((a, b) => reach(b) - reach(a));
}

/** Row by row, so numbered rooms are easy to find. */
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
