import { FloorPoint, FloorRect } from '../floor-map.model';
import { Floor3dFloor } from './floor-3d.model';

type Plan = Pick<Floor3dFloor, 'rooms' | 'openings'>;

/** Even-odd test: the point is inside the outline. */
function within(outline: readonly FloorPoint[], { x, y }: FloorPoint): boolean {
  let hit = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [a, b] = [outline[i], outline[j]];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

function distanceToEdge({ x, y }: FloorPoint, a: FloorPoint, b: FloorPoint): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - a.x - dx * t, y - a.y - dy * t);
}

/**
 * The way from one spot to another through the doors: the fewest rooms crossed, bending at the middle
 * of each doorway. Tags report where a thing is, not the way it went, so this only keeps a moving
 * model from sliding through walls. A straight line when no doors connect the two.
 */
export function routeThroughDoors(plan: Plan, from: FloorPoint, to: FloorPoint, tolerance: number): FloorPoint[] {
  const start = plan.rooms.findIndex((room) => within(room.outline, from));
  const end = plan.rooms.findIndex((room) => within(room.outline, to));
  if (start < 0 || end < 0 || start === end) return [from, to];
  const doors = plan.openings
    .filter((opening) => opening.kind !== 'window' && opening.kind !== 'dock')
    .map(({ from: a, to: b }) => {
      const at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const touches = plan.rooms.flatMap((room, index) => (room.outline.some((corner, i) => distanceToEdge(at, corner, room.outline[(i + 1) % room.outline.length]) < tolerance) ? [index] : []));
      return { at, touches };
    });
  // Breadth first, keeping for each room the shortest way there among those crossing the fewest rooms.
  const best = new Map<number, { readonly path: FloorPoint[]; readonly length: number }>([[start, { path: [from], length: 0 }]]);
  let edge = [start];
  while (edge.length && !best.has(end)) {
    const next = new Map<number, { path: FloorPoint[]; length: number }>();
    for (const room of edge) {
      const here = best.get(room)!;
      const last = here.path[here.path.length - 1];
      for (const door of doors.filter((item) => item.touches.includes(room))) {
        const length = here.length + Math.hypot(door.at.x - last.x, door.at.y - last.y);
        for (const beyond of door.touches) {
          const total = beyond === end ? length + Math.hypot(to.x - door.at.x, to.y - door.at.y) : length;
          if (!best.has(beyond) && total < (next.get(beyond)?.length ?? Infinity)) next.set(beyond, { path: [...here.path, door.at], length: total });
        }
      }
    }
    next.forEach((way, room) => best.set(room, way));
    edge = [...next.keys()];
  }
  const way = best.get(end);
  return way ? [...way.path, to] : [from, to];
}

/** A spot along a path, by share of its length, and the direction of travel there. */
export function alongPath(path: readonly FloorPoint[], share: number): { readonly at: FloorPoint; readonly dx: number; readonly dy: number } {
  let left = pathLength(path) * Math.min(1, Math.max(0, share));
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const length = Math.hypot(dx, dy);
    if (left <= length || i === path.length - 1) {
      const t = length ? Math.min(1, left / length) : 1;
      return { at: { x: a.x + dx * t, y: a.y + dy * t }, dx, dy };
    }
    left -= length;
  }
  return { at: path[0], dx: 0, dy: 0 };
}

export function pathLength(path: readonly FloorPoint[]): number {
  return path.slice(1).reduce((sum, point, i) => sum + Math.hypot(point.x - path[i].x, point.y - path[i].y), 0);
}

/**
 * A spot clear of the furniture: racking is drawn in rows for looks, so a pallet read "in the racks"
 * would otherwise stand inside a shelf. It moves the least it can, to the nearest free side.
 */
export function clearOf(obstacles: readonly FloorRect[], point: FloorPoint, margin: number): FloorPoint {
  for (const { x, y, w, h } of obstacles) {
    const [left, right, top, bottom] = [point.x - x + margin, x + w + margin - point.x, point.y - y + margin, y + h + margin - point.y];
    if (Math.min(left, right, top, bottom) <= 0) continue;
    const least = Math.min(left, right, top, bottom);
    if (least === top) return { x: point.x, y: y - margin };
    if (least === bottom) return { x: point.x, y: y + h + margin };
    return { x: least === left ? x - margin : x + w + margin, y: point.y };
  }
  return point;
}
