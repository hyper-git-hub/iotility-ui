import { FloorPoint } from './floor-map.model';

/**
 * Room outlines of any shape: corner points in order, where the wall from a corner to the next may
 * curve. `bend` is how far that wall's middle stands away from the straight line between the two
 * corners, to the right of the direction of travel (y points down). At most half the wall's length,
 * which is a half circle.
 */
export interface OutlinePoint extends FloorPoint {
  readonly bend?: number;
}

interface Arc {
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly start: number;
  /** Signed angle from the start to the end. */
  readonly sweep: number;
  readonly length: number;
}

/** Curved walls are drawn through a point at least this often. */
const ARC_STEP = 6;

const next = <T>(points: readonly T[], at: number): T => points[(at + 1) % points.length];

/** The bend a wall between two corners can have. */
export function clampBend(from: FloorPoint, to: FloorPoint, bend: number): number {
  const half = Math.hypot(to.x - from.x, to.y - from.y) / 2;
  return Math.max(-half, Math.min(half, bend));
}

/** Unit vector to the right of travelling from one corner to the next. */
export function rightOf(from: FloorPoint, to: FloorPoint): FloorPoint {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: -(to.y - from.y) / length, y: (to.x - from.x) / length };
}

/** The middle of a wall, on its curve. */
export function wallMiddle(from: OutlinePoint, to: FloorPoint): FloorPoint {
  const bend = clampBend(from, to, from.bend ?? 0);
  const normal = rightOf(from, to);
  return { x: (from.x + to.x) / 2 + normal.x * bend, y: (from.y + to.y) / 2 + normal.y * bend };
}

function arcOf(from: OutlinePoint, to: FloorPoint): Arc | null {
  const bend = clampBend(from, to, from.bend ?? 0);
  const chord = Math.hypot(to.x - from.x, to.y - from.y);
  if (Math.abs(bend) < 0.5 || chord < 1) return null;
  const r = (bend * bend + (chord / 2) ** 2) / (2 * Math.abs(bend));
  const normal = rightOf(from, to);
  const apex = wallMiddle(from, to);
  const cx = apex.x - normal.x * Math.sign(bend) * r;
  const cy = apex.y - normal.y * Math.sign(bend) * r;
  const start = Math.atan2(from.y - cy, from.x - cx);
  const half = Math.atan2(apex.y - cy, apex.x - cx) - start;
  const sweep = 2 * Math.atan2(Math.sin(half), Math.cos(half));
  return { cx, cy, r, start, sweep, length: Math.abs(sweep) * r };
}

/** The outline as straight lines only, with curves followed closely: for hit tests, areas and overlaps. */
export function flatten(points: readonly OutlinePoint[], step = ARC_STEP): FloorPoint[] {
  return points.flatMap((from, at) => {
    const arc = arcOf(from, next(points, at));
    if (!arc) return [{ x: from.x, y: from.y }];
    const count = Math.max(2, Math.ceil(arc.length / step));
    return Array.from({ length: count }, (_, index) => {
      const angle = arc.start + (arc.sweep * index) / count;
      return index ? { x: arc.cx + arc.r * Math.cos(angle), y: arc.cy + arc.r * Math.sin(angle) } : { x: from.x, y: from.y };
    });
  });
}

const r1 = (value: number) => Math.round(value * 10) / 10;

/** SVG path data for an outline. */
export function outlinePath(points: readonly OutlinePoint[]): string {
  if (!points.length) return '';
  const walls = points.map((from, at) => {
    const to = next(points, at);
    const arc = arcOf(from, to);
    if (!arc) return `L${r1(to.x)} ${r1(to.y)}`;
    return `A${r1(arc.r)} ${r1(arc.r)} 0 0 ${arc.sweep > 0 ? 1 : 0} ${r1(to.x)} ${r1(to.y)}`;
  });
  return `M${r1(points[0].x)} ${r1(points[0].y)}${walls.join('')}z`;
}

/** Positive when the points run clockwise on screen. */
export function signedArea(points: readonly FloorPoint[]): number {
  return points.reduce((sum, a, at) => {
    const b = next(points, at);
    return sum + (a.x * b.y - b.x * a.y) / 2;
  }, 0);
}

export function contains(points: readonly FloorPoint[], { x, y }: FloorPoint): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function boundsOf(points: readonly FloorPoint[]): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

const cross = (o: FloorPoint, a: FloorPoint, b: FloorPoint) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Two segments cross each other, not just touch. */
function properlyCross(a: FloorPoint, b: FloorPoint, c: FloorPoint, d: FloorPoint): boolean {
  const [d1, d2, d3, d4] = [cross(c, d, a), cross(c, d, b), cross(a, b, c), cross(a, b, d)];
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Walls that are not neighbours cross or meet. */
export function selfCrosses(points: readonly FloorPoint[]): boolean {
  const count = points.length;
  for (let i = 0; i < count; i++) {
    for (let j = i + 2; j < count; j++) {
      if (i === 0 && j === count - 1) continue;
      if (properlyCross(points[i], next(points, i), points[j], next(points, j))) return true;
    }
  }
  return false;
}

/** How much floor two outlines share, measured on a fine grid. Walls they only share count for nothing. */
export function sharedArea(a: readonly FloorPoint[], b: readonly FloorPoint[], step = 4): number {
  const [one, other] = [boundsOf(a), boundsOf(b)];
  const x0 = Math.max(one.x, other.x);
  const y0 = Math.max(one.y, other.y);
  const x1 = Math.min(one.x + one.w, other.x + other.w);
  const y1 = Math.min(one.y + one.h, other.y + other.h);
  let held = 0;
  for (let y = y0 + step / 2; y < y1; y += step) {
    for (let x = x0 + step / 2; x < x1; x += step) if (contains(a, { x, y }) && contains(b, { x, y })) held++;
  }
  return held * step * step;
}
