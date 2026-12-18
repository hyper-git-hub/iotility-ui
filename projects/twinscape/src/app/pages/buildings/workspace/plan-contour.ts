import { rightOf, signedArea } from '../../../shared/ui/floor-map/floor-map.outline';
import { PlanPoint, RoomPoint } from './sb.plans';

/**
 * Turns the pixel edge of a space into walls at any angle and curved walls, for rooms that are not
 * made of upright walls only: triangles, slanted fronts, round stairs.
 */

export interface WallSetting {
  /** Pixels per plan unit of the base drawing. */
  readonly scale: number;
  /** How thick most walls are, in pixels. */
  readonly wall: number;
  /** Upright wall lines the other rooms were cut along. */
  readonly xs: readonly number[];
  readonly ys: readonly number[];
  /** How far a wall may be from a line and still be on it. */
  readonly reach: number;
}

/** Bends smaller than this between two walls are no corner, in degrees. */
const MIN_TURN = 3;
/** Sharper bends than this are a corner, not part of a curve. */
const MAX_CURVE_TURN = 40;
/** A curve turns at least this far in all, or it is a slanted wall. */
const MIN_SWEEP = 40;
/** One curved wall turns at most this far, so a round room is several of them. */
const MAX_SWEEP = 170;
/** Walls within this many degrees of upright are upright. */
const UPRIGHT = 6;
/** A slanted wall this long, at base scale, makes a room worth drawing slanted. */
const LONG_SLANT = 24;

/**
 * Walls along a space's pixel edge, moved out to the middle of the walls around it. Null when the
 * space has only upright walls, so the tile outline, which neighbours share exactly, is kept.
 */
export function followWalls(edge: readonly PlanPoint[], setting: WallSetting): RoomPoint[] | null {
  const fine = simplifyLoop(edge, Math.max(1.5, 1.5 * setting.scale));
  if (fine.length < 3) return null;
  const walls = wallsOf(fine, setting);
  const slanted = walls.some((point, at) => {
    if (point.bend) return true;
    const to = walls[(at + 1) % walls.length];
    return Math.hypot(to.x - point.x, to.y - point.y) >= LONG_SLANT * setting.scale && !isUpright(point, to);
  });
  if (!slanted) return null;
  return onLines(outwards(walls, setting.wall / 2), setting);
}

// ── Simplifying ───────────────────────────────────────────────────────────────────────────────────

/** Fewer points along a closed edge, none further than `tolerance` from it (Douglas–Peucker). */
export function simplifyLoop(points: readonly PlanPoint[], tolerance: number): PlanPoint[] {
  if (points.length < 4) return [...points];
  const far = points.reduce((best, point, at) => (distance(points[0], point) > distance(points[0], points[best]) ? at : best), 0);
  const first = simplifyChain(points.slice(0, far + 1), tolerance);
  const second = simplifyChain([...points.slice(far), points[0]], tolerance);
  return [...first.slice(0, -1), ...second.slice(0, -1)];
}

/** The same for an open run of points, keeping both ends. */
function simplifyChain(points: readonly PlanPoint[], tolerance: number): PlanPoint[] {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  for (let span = stack.pop(); span; span = stack.pop()) {
    const [from, to] = span;
    let [worst, most] = [-1, tolerance];
    for (let at = from + 1; at < to; at++) {
      const off = offLine(points[at], points[from], points[to]);
      if (off > most) [worst, most] = [at, off];
    }
    if (worst < 0) continue;
    keep[worst] = 1;
    stack.push([from, worst], [worst, to]);
  }
  return points.filter((_, at) => keep[at]);
}

// ── Curves ────────────────────────────────────────────────────────────────────────────────────────

interface Circle {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

/** Runs of gentle bends the same way become curved walls; the rest straight walls with small kinks smoothed out. */
function wallsOf(fine: readonly PlanPoint[], { scale, wall }: WallSetting): RoomPoint[] {
  const count = fine.length;
  const turns = fine.map((point, at) => turnAt(fine[(at + count - 1) % count], point, fine[(at + 1) % count]));
  const gentle = turns.map((turn) => Math.abs(turn) >= MIN_TURN && Math.abs(turn) <= MAX_CURVE_TURN);
  const tolerance = Math.max(2, 2 * scale);
  if (gentle.every(Boolean) && turns.every((turn) => Math.sign(turn) === Math.sign(turns[0]))) {
    const ring = [...fine, fine[0]];
    const arcs = curveThrough(ring, turns.reduce((sum, turn) => sum + turn, 0), tolerance, 3);
    if (arcs) return arcs.slice(0, -1);
  }
  // Start at the sharpest corner, so no curve is cut in two.
  const start = turns.reduce((best, turn, at) => (Math.abs(turn) > Math.abs(turns[best]) ? at : best), 0);
  const point = (position: number) => fine[(start + position) % count];
  const turn = (position: number) => turns[(start + position) % count];
  const isGentle = (position: number) => gentle[(start + position) % count];
  const coarse = Math.max(3, wall * 0.6, 3 * scale);
  const walls: RoomPoint[] = [];
  // Straight walls since the last curve; it always ends at the corner before `at`.
  let straight: PlanPoint[] = [point(0)];
  for (let at = 1; at < count; ) {
    let end = at;
    while (end < count && isGentle(end) && Math.sign(turn(end)) === Math.sign(turn(at))) end++;
    const run = Array.from({ length: end - at + 2 }, (_, index) => point(at - 1 + index));
    const [from, to] = end > at ? curvedPart(run, tolerance) : [0, 0];
    // The bends strictly between the two ends of the curve.
    const sweep = Array.from({ length: Math.max(0, to - from - 1) }, (_, index) => turn(at + from + index)).reduce((sum, value) => sum + value, 0);
    const arcs = to > from ? curveThrough(run.slice(from, to + 1), sweep, tolerance, 1) : null;
    if (arcs) {
      // Straight walls on either side of the curve that the run started or ended with stay straight.
      walls.push(...simplifyChain([...straight, ...run.slice(1, from + 1)], coarse).slice(0, -1), ...arcs.slice(0, -1));
      straight = run.slice(to);
      at = end + 1;
    } else {
      straight.push(point(at));
      at++;
    }
  }
  if (straight.length > 1 || straight[0] !== point(0)) walls.push(...simplifyChain([...straight, point(0)], coarse).slice(0, -1));
  return walls.length >= 3 ? walls : [...fine];
}

/**
 * Where a run of bends really curves: a long straight wall at either end, which a circle through the
 * bends would bulge away from, is left out.
 */
function curvedPart(run: readonly PlanPoint[], tolerance: number): [number, number] {
  const circle = circleThrough(run.length > 4 ? run.slice(1, -1) : run);
  if (!circle) return [0, run.length - 1];
  const straight = (a: PlanPoint, b: PlanPoint) => sagitta(circle.r, distance(a, b)) > tolerance * 1.5;
  let [from, to] = [0, run.length - 1];
  while (from < to && straight(run[from], run[from + 1])) from++;
  while (to > from && straight(run[to - 1], run[to])) to--;
  return [from, to];
}

/** How far the middle of an arc stands from its chord. */
function sagitta(radius: number, chord: number): number {
  return radius - Math.sqrt(Math.max(0, radius * radius - (chord / 2) ** 2));
}

/**
 * Points that lie on one circle as curved walls from the first point to the last, each turning at
 * most `MAX_SWEEP`; null when they are not on a circle or turn too little to be a curve.
 */
function curveThrough(points: readonly PlanPoint[], sweep: number, tolerance: number, least: number): RoomPoint[] | null {
  if (points.length < 4 || Math.abs(sweep) < MIN_SWEEP) return null;
  const circle = circleThrough(points);
  if (!circle || points.some((point) => Math.abs(distance(point, circle) - circle.r) > Math.max(tolerance, circle.r * 0.06))) return null;
  const pieces = Math.min(points.length - 1, Math.max(least, Math.ceil(Math.abs(sweep) / MAX_SWEEP)));
  const ends = Array.from({ length: pieces + 1 }, (_, piece) => points[Math.round((piece * (points.length - 1)) / pieces)]);
  return ends.map((point, piece) => (piece < pieces ? { ...point, bend: bendOn(circle, point, ends[piece + 1]) } : point));
}

/** The circle closest to all points (least squares on its equation). */
function circleThrough(points: readonly PlanPoint[]): Circle | null {
  const mean = { x: points.reduce((sum, point) => sum + point.x, 0) / points.length, y: points.reduce((sum, point) => sum + point.y, 0) / points.length };
  let [suu, svv, suv, suuu, svvv, suvv, svuu] = [0, 0, 0, 0, 0, 0, 0];
  for (const point of points) {
    const [u, v] = [point.x - mean.x, point.y - mean.y];
    suu += u * u;
    svv += v * v;
    suv += u * v;
    suuu += u * u * u;
    svvv += v * v * v;
    suvv += u * v * v;
    svuu += v * u * u;
  }
  const determinant = suu * svv - suv * suv;
  if (Math.abs(determinant) < 1e-9) return null;
  const [a, b] = [(suuu + suvv) / 2, (svvv + svuu) / 2];
  const u = (a * svv - b * suv) / determinant;
  const v = (b * suu - a * suv) / determinant;
  return { x: mean.x + u, y: mean.y + v, r: Math.sqrt(u * u + v * v + (suu + svv) / points.length) };
}

/** How far the middle of the arc between two points on a circle stands right of the straight line. */
function bendOn(circle: Circle, from: PlanPoint, to: PlanPoint): number {
  const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const away = distance(middle, circle) || 1;
  const apex = { x: circle.x + ((middle.x - circle.x) / away) * circle.r, y: circle.y + ((middle.y - circle.y) / away) * circle.r };
  const normal = rightOf(from, to);
  return (apex.x - middle.x) * normal.x + (apex.y - middle.y) * normal.y;
}

// ── Placing ───────────────────────────────────────────────────────────────────────────────────────

/** The walls moved out by `by`, from the face of the wall to its middle; corners stay sharp. */
function outwards(points: readonly RoomPoint[], by: number): RoomPoint[] {
  const count = points.length;
  // With a positive area the floor is right of travel, so out is to the left.
  const out = signedArea(points) > 0 ? -1 : 1;
  const ends = points.map((point, at) => endNormals(point, points[(at + 1) % count]));
  const moved = points.map((point, at) => {
    const [before, after] = [ends[(at + count - 1) % count].end, ends[at].start];
    const sum = { x: before.x + after.x, y: before.y + after.y };
    const along = Math.hypot(sum.x, sum.y) || 1;
    // A sharp corner moves further so both walls stay parallel, but never far.
    const reach = Math.min(by * 2, by / Math.max(0.5, along / 2));
    return { ...point, x: point.x + (sum.x / along) * reach * out, y: point.y + (sum.y / along) * reach * out };
  });
  return moved.map((point, at) => {
    if (!point.bend) return point;
    const [was, now] = [distance(points[at], points[(at + 1) % count]), distance(point, moved[(at + 1) % count])];
    return { ...point, bend: (point.bend * now) / (was || 1) };
  });
}

/** Which way is right of a wall where it starts and where it ends; on a curve that is along its radius. */
function endNormals(from: RoomPoint, to: PlanPoint): { readonly start: PlanPoint; readonly end: PlanPoint } {
  const normal = rightOf(from, to);
  if (!from.bend) return { start: normal, end: normal };
  const half = distance(from, to) / 2;
  const radius = (from.bend * from.bend + half * half) / (2 * Math.abs(from.bend));
  const off = from.bend - Math.sign(from.bend) * radius;
  const centre = { x: (from.x + to.x) / 2 + normal.x * off, y: (from.y + to.y) / 2 + normal.y * off };
  // Bulging right, right of travel points away from the centre; bulging left, towards it.
  const radial = (point: PlanPoint) => ({ x: ((point.x - centre.x) / radius) * Math.sign(from.bend!), y: ((point.y - centre.y) / radius) * Math.sign(from.bend!) });
  return { start: radial(from), end: radial(to) };
}

/** Nearly upright walls become upright, on the wall lines the other rooms use. */
function onLines(points: readonly RoomPoint[], { xs, ys, reach }: WallSetting): RoomPoint[] {
  const result = points.map((point) => ({ ...point }));
  const count = result.length;
  const nearest = (lines: readonly number[], value: number) => lines.reduce((best, line) => (Math.abs(line - value) < Math.abs(best - value) ? line : best), Number.POSITIVE_INFINITY);
  for (let at = 0; at < count; at++) {
    const [from, to] = [result[at], result[(at + 1) % count]];
    if (from.bend || !isUpright(from, to)) continue;
    const across = Math.abs(to.x - from.x) < Math.abs(to.y - from.y) ? 'x' : 'y';
    const middle = (from[across] + to[across]) / 2;
    const line = nearest(across === 'x' ? xs : ys, middle);
    from[across] = to[across] = Math.abs(line - middle) <= reach ? line : middle;
  }
  return result.map(({ bend, ...point }) => ({ x: Math.round(point.x), y: Math.round(point.y), ...(bend && Math.round(bend) && { bend: Math.round(bend) }) }));
}

// ── Geometry ──────────────────────────────────────────────────────────────────────────────────────

const distance = (a: PlanPoint, b: PlanPoint) => Math.hypot(b.x - a.x, b.y - a.y);

function offLine(point: PlanPoint, from: PlanPoint, to: PlanPoint): number {
  const length = distance(from, to);
  if (!length) return distance(point, from);
  return Math.abs((to.x - from.x) * (from.y - point.y) - (from.x - point.x) * (to.y - from.y)) / length;
}

/** Signed turn at a corner in degrees; positive turns right, with y pointing down. */
function turnAt(before: PlanPoint, point: PlanPoint, after: PlanPoint): number {
  const [ax, ay, bx, by] = [point.x - before.x, point.y - before.y, after.x - point.x, after.y - point.y];
  return (Math.atan2(ax * by - ay * bx, ax * bx + ay * by) * 180) / Math.PI;
}

function isUpright(from: PlanPoint, to: PlanPoint): boolean {
  const angle = (Math.atan2(Math.abs(to.y - from.y), Math.abs(to.x - from.x)) * 180) / Math.PI;
  return angle <= UPRIGHT || angle >= 90 - UPRIGHT;
}
