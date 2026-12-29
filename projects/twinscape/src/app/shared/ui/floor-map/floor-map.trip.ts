import { FloorMapModel, FloorPoint, FloorRect } from './floor-map.model';

/**
 * How a tracked thing gets from one reading to the next on the map: a way round the walls and
 * furniture, travelled like something with weight. Tags report where a thing is, not how it went, so
 * the way is a likely one; both ends are the real readings. Pure: the 2D and 3D maps share it.
 */

/** Metres a second at life size; goods go at the pace of whoever moves them. */
export const PACE: Readonly<Record<FloorMapModel | 'other', number>> = { worker: 1.5, forklift: 3, pallet: 2.2, container: 2.2, other: 2 };
/** The longest a move may take on a live map, so a pin is never far behind its reading. */
export const TRIP_MS = 16_000;
/** More things than this moving at once is a jump in time (a seek), not traffic: they go straight there. */
export const TRAFFIC = 12;
export const JUMP_MS = 700;

/** Seconds from standing to full pace, and back. */
const RAMP_S = 0.8;
/** Metres kept from walls and from furniture. */
const WALL_GAP = 0.6;
const PIECE_GAP = 0.9;
/** How far from a bend the turn begins, in metres. */
const BEND = 1.6;
const MOST_CELLS = 240;

export interface WalkPlan {
  readonly rooms: readonly { readonly outline: readonly FloorPoint[] }[];
  readonly openings: readonly { readonly kind: string; readonly from: FloorPoint; readonly to: FloorPoint }[];
  readonly furniture: readonly FloorRect[];
}

/** Where people and machines can go on a floor: a grid with the walls and furniture marked, open at doors. */
export class Walkways {
  private readonly cell: number;
  private readonly left: number;
  private readonly top: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly blocked: Uint8Array;

  constructor(plan: WalkPlan, private readonly metre: number) {
    const points = plan.rooms.flatMap((room) => room.outline);
    const [xs, ys] = [points.map((point) => point.x), points.map((point) => point.y)];
    this.left = points.length ? Math.min(...xs) : 0;
    this.top = points.length ? Math.min(...ys) : 0;
    const [w, h] = points.length ? [Math.max(...xs) - this.left, Math.max(...ys) - this.top] : [0, 0];
    this.cell = Math.max(metre * 0.8, Math.max(w, h) / MOST_CELLS) || 1;
    this.cols = Math.ceil(w / this.cell);
    this.rows = Math.ceil(h / this.cell);
    this.blocked = new Uint8Array(this.cols * this.rows);

    const gap = Math.max(WALL_GAP * metre, this.cell * 0.72);
    for (const { outline } of plan.rooms) {
      outline.forEach((a, i) => {
        const b = outline[(i + 1) % outline.length];
        this.mark(Math.min(a.x, b.x) - gap, Math.min(a.y, b.y) - gap, Math.max(a.x, b.x) + gap, Math.max(a.y, b.y) + gap, (at) => toSegment(at, a, b).distance < gap);
      });
    }
    for (const { x, y, w: wide, h: deep } of plan.furniture) this.mark(x - PIECE_GAP * metre, y - PIECE_GAP * metre, x + wide + PIECE_GAP * metre, y + deep + PIECE_GAP * metre, () => true);
    // Doors last: they cut through the walls marked above.
    for (const { kind, from, to } of plan.openings) {
      if (kind === 'window' || kind === 'dock') continue;
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      const jamb = Math.min(0.4 * metre, Math.max(0, (length - this.cell * 1.05) / 2));
      const deep = gap * 1.05;
      this.mark(Math.min(from.x, to.x) - deep, Math.min(from.y, to.y) - deep, Math.max(from.x, to.x) + deep, Math.max(from.y, to.y) + deep, (at) => {
        const { along, distance } = toSegment(at, from, to);
        return distance < deep && along * length >= jamb && along * length <= length - jamb;
      }, 0);
    }
  }

  /** The shortest way with its bends rounded off; a straight line where no way leads there. */
  route(from: FloorPoint, to: FloorPoint): FloorPoint[] {
    const [start, end] = [this.nearestFree(from), this.nearestFree(to)];
    if (start === null || end === null) return [from, to];
    if (this.clear(from, to)) return [from, to];
    const cells = this.search(start, end);
    if (!cells) return [from, to];
    // Pull the string tight: keep a point only where the straight line past it is blocked.
    const steps = [from, ...cells.map((index) => this.centre(index)), to];
    const taut = [from];
    for (let i = 1; i < steps.length - 1; i++) if (!this.clear(taut[taut.length - 1], steps[i + 1])) taut.push(steps[i]);
    return rounded([...taut, to], BEND * this.metre);
  }

  private mark(x0: number, y0: number, x1: number, y1: number, hit: (at: FloorPoint) => boolean, value = 1): void {
    const [c0, c1] = [Math.max(0, Math.floor((x0 - this.left) / this.cell)), Math.min(this.cols - 1, Math.floor((x1 - this.left) / this.cell))];
    const [r0, r1] = [Math.max(0, Math.floor((y0 - this.top) / this.cell)), Math.min(this.rows - 1, Math.floor((y1 - this.top) / this.cell))];
    for (let row = r0; row <= r1; row++) {
      for (let col = c0; col <= c1; col++) {
        const at = this.centre(row * this.cols + col);
        if (at.x >= x0 && at.x <= x1 && at.y >= y0 && at.y <= y1 && hit(at)) this.blocked[row * this.cols + col] = value;
      }
    }
  }

  private centre(index: number): FloorPoint {
    return { x: this.left + ((index % this.cols) + 0.5) * this.cell, y: this.top + (Math.floor(index / this.cols) + 0.5) * this.cell };
  }

  private free(x: number, y: number): boolean {
    const [col, row] = [Math.floor((x - this.left) / this.cell), Math.floor((y - this.top) / this.cell)];
    return col >= 0 && row >= 0 && col < this.cols && row < this.rows && !this.blocked[row * this.cols + col];
  }

  private nearestFree({ x, y }: FloorPoint): number | null {
    const [col, row] = [Math.floor((x - this.left) / this.cell), Math.floor((y - this.top) / this.cell)];
    let best: number | null = null;
    let least = Infinity;
    for (let r = Math.max(0, row - 5); r <= Math.min(this.rows - 1, row + 5); r++) {
      for (let c = Math.max(0, col - 5); c <= Math.min(this.cols - 1, col + 5); c++) {
        const index = r * this.cols + c;
        if (this.blocked[index]) continue;
        const at = this.centre(index);
        const distance = Math.hypot(at.x - x, at.y - y);
        if (distance < least) [best, least] = [index, distance];
      }
    }
    return best;
  }

  private clear(a: FloorPoint, b: FloorPoint): boolean {
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (this.cell * 0.4));
    for (let i = 0; i <= steps; i++) if (!this.free(a.x + ((b.x - a.x) * i) / (steps || 1), a.y + ((b.y - a.y) * i) / (steps || 1))) return false;
    return true;
  }

  /** A*: eight ways from each cell, never cutting a blocked corner. */
  private search(start: number, end: number): number[] | null {
    const { cols, rows, blocked } = this;
    const cost = new Float32Array(cols * rows).fill(Infinity);
    const came = new Int32Array(cols * rows).fill(-1);
    const [endCol, endRow] = [end % cols, Math.floor(end / cols)];
    const left = (index: number) => {
      const [dx, dy] = [Math.abs((index % cols) - endCol), Math.abs(Math.floor(index / cols) - endRow)];
      return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
    };
    const queue = new Queue();
    cost[start] = 0;
    queue.push(start, left(start));
    for (let here = queue.pop(); here !== undefined; here = queue.pop()) {
      if (here === end) {
        const path = [end];
        while (path[path.length - 1] !== start) path.push(came[path[path.length - 1]]);
        return path.reverse();
      }
      const [col, row] = [here % cols, Math.floor(here / cols)];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [c, r] = [col + dx, row + dy];
          if ((!dx && !dy) || c < 0 || r < 0 || c >= cols || r >= rows) continue;
          const next = r * cols + c;
          if (blocked[next] || (dx && dy && (blocked[row * cols + c] || blocked[r * cols + col]))) continue;
          const total = cost[here] + (dx && dy ? Math.SQRT2 : 1);
          if (total >= cost[next] - 1e-4) continue;
          cost[next] = total;
          came[next] = here;
          queue.push(next, total + left(next));
        }
      }
    }
    return null;
  }
}

/** A binary heap: the lowest rank comes out first. */
class Queue {
  private readonly items: { readonly index: number; readonly rank: number }[] = [];

  push(index: number, rank: number): void {
    const { items } = this;
    let at = items.push({ index, rank }) - 1;
    while (at > 0) {
      const up = (at - 1) >> 1;
      if (items[up].rank <= items[at].rank) break;
      [items[up], items[at]] = [items[at], items[up]];
      at = up;
    }
  }

  pop(): number | undefined {
    const { items } = this;
    const first = items[0];
    const last = items.pop();
    if (items.length && last) {
      items[0] = last;
      for (let at = 0; ; ) {
        let least = at;
        for (const child of [at * 2 + 1, at * 2 + 2]) if (child < items.length && items[child].rank < items[least].rank) least = child;
        if (least === at) break;
        [items[least], items[at]] = [items[at], items[least]];
        at = least;
      }
    }
    return first?.index;
  }
}

function toSegment({ x, y }: FloorPoint, a: FloorPoint, b: FloorPoint): { readonly along: number; readonly distance: number } {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const along = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return { along, distance: Math.hypot(x - a.x - dx * along, y - a.y - dy * along) };
}

/** Bends become curves, so nothing turns on the spot. */
function rounded(path: readonly FloorPoint[], reach: number): FloorPoint[] {
  const out = [path[0]];
  for (let i = 1; i < path.length - 1; i++) {
    const [a, b, c] = [path[i - 1], path[i], path[i + 1]];
    const [before, after] = [Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(c.x - b.x, c.y - b.y)];
    const cut = Math.min(reach, before / 2, after / 2);
    const from = { x: b.x + ((a.x - b.x) * cut) / (before || 1), y: b.y + ((a.y - b.y) * cut) / (before || 1) };
    const to = { x: b.x + ((c.x - b.x) * cut) / (after || 1), y: b.y + ((c.y - b.y) * cut) / (after || 1) };
    for (let step = 0; step <= 6; step++) {
      const t = step / 6;
      const u = 1 - t;
      out.push({ x: u * u * from.x + 2 * u * t * b.x + t * t * to.x, y: u * u * from.y + 2 * u * t * b.y + t * t * to.y });
    }
  }
  out.push(path[path.length - 1]);
  return out;
}

export interface TripPoint extends FloorPoint {
  /** Direction of travel. */
  readonly dx: number;
  readonly dy: number;
  /** Units a second, at this moment. */
  readonly speed: number;
}

/** A path travelled at a steady pace, picking up speed at the start and braking to a stop at the end. */
export class Trip {
  readonly ms: number;
  private readonly marks: number[] = [0];
  private readonly from: number;
  private readonly peak: number;
  private readonly rate: number;

  /**
   * `speed` in path units a second; `most` caps the time in ms (long hauls go faster); `rolling` is
   * the speed it already has, so a trip that changes its mind halfway doesn't stop first.
   */
  constructor(private readonly path: readonly FloorPoint[], speed: number, most = TRIP_MS, rolling = 0) {
    for (let i = 1; i < path.length; i++) this.marks.push(this.marks[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y));
    const length = this.length;
    const ramp = Math.min(RAMP_S, most / 4000);
    const cruise = Math.max(speed, length / Math.max(0.01, most / 1000 - ramp), 1e-6);
    this.rate = cruise / ramp;
    // Never so fast that it couldn't stop in time.
    this.from = Math.min(rolling, cruise, Math.sqrt(2 * this.rate * length));
    this.peak = Math.max(this.from, Math.min(cruise, Math.sqrt(this.rate * length + this.from ** 2 / 2)));
    const { up, level, down } = this.legs();
    this.ms = (up + level + down) * 1000;
  }

  get length(): number {
    return this.marks[this.marks.length - 1];
  }

  /** Where it is `ms` after setting off. */
  at(ms: number): TripPoint {
    const { up, level, down } = this.legs();
    const t = Math.max(0, ms / 1000);
    let gone = this.length;
    let speed = 0;
    if (t < up) {
      gone = this.from * t + (this.rate * t * t) / 2;
      speed = this.from + this.rate * t;
    } else if (t < up + level) {
      gone = ((this.from + this.peak) / 2) * up + this.peak * (t - up);
      speed = this.peak;
    } else if (t < up + level + down) {
      const rest = up + level + down - t;
      gone = this.length - (this.rate * rest * rest) / 2;
      speed = this.rate * rest;
    }
    let i = 1;
    while (i < this.marks.length - 1 && this.marks[i] < gone) i++;
    const [a, b] = [this.path[i - 1], this.path[i]];
    const span = this.marks[i] - this.marks[i - 1];
    const share = span ? Math.min(1, Math.max(0, (gone - this.marks[i - 1]) / span)) : 1;
    return { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share, dx: b.x - a.x, dy: b.y - a.y, speed };
  }

  private legs(): { readonly up: number; readonly level: number; readonly down: number } {
    const up = (this.peak - this.from) / this.rate;
    const down = this.peak / this.rate;
    const level = Math.max(0, this.length - ((this.from + this.peak) / 2) * up - (this.peak / 2) * down) / (this.peak || 1);
    return { up, level, down };
  }
}

/**
 * A spot clear of the furniture: racking is drawn in rows for looks, so a pallet read "in the racks"
 * would otherwise stand inside a shelf. It moves the least it can, to the nearest free side.
 */
export function clearOf(obstacles: readonly FloorRect[], point: FloorPoint, margin: number): FloorPoint {
  for (const { x, y, w, h } of obstacles) {
    const [left, right, top, bottom] = [point.x - x + margin, x + w + margin - point.x, point.y - y + margin, y + h + margin - point.y];
    const least = Math.min(left, right, top, bottom);
    if (least <= 0) continue;
    if (least === top) return { x: point.x, y: y - margin };
    if (least === bottom) return { x: point.x, y: y + h + margin };
    return { x: least === left ? x - margin : x + w + margin, y: point.y };
  }
  return point;
}
