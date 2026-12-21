import { FloorPoint, FloorRect } from './floor-map.model';
import { ViewBox } from './floor-map.viewport';

/**
 * The 3D view is a parallel projection: the plan is turned, then tilted away from the viewer, and
 * height lifts a point straight up the screen. Being affine, the plan stays an ordinary SVG group
 * under one matrix, and everything that must stay upright (device chips, pins) is placed at its
 * projected point instead.
 */
export interface Projection {
  /** Plan x and y to screen: x' = a·x + c·y, y' = b·x + d·y. */
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  /** Screen units one unit of height moves a point up. */
  readonly lift: number;
}

/** Turned 24° and tilted so the plan is seen from about 38° above. */
export const TILTED: Projection = projection(-24, 38);

export function projection(turnDeg: number, elevationDeg: number): Projection {
  const turn = (turnDeg * Math.PI) / 180;
  const squash = Math.sin((elevationDeg * Math.PI) / 180);
  return { a: Math.cos(turn), b: Math.sin(turn) * squash, c: -Math.sin(turn), d: Math.cos(turn) * squash, lift: Math.sqrt(1 - squash * squash) };
}

export function project(view: Projection | null, point: FloorPoint, height = 0): FloorPoint {
  if (!view) return point;
  return { x: view.a * point.x + view.c * point.y, y: view.b * point.x + view.d * point.y - height * view.lift };
}

/** SVG transform that draws plan coordinates at `height`. */
export function planTransform(view: Projection, height = 0): string {
  return `matrix(${view.a} ${view.b} ${view.c} ${view.d} 0 ${-height * view.lift})`;
}

/** Screen bounds of a plan rectangle raised anywhere between `low` and `high`. */
export function projectedBounds(view: Projection | null, rect: FloorRect, low = 0, high = 0): ViewBox {
  const corners = [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.w, y: rect.y },
    { x: rect.x + rect.w, y: rect.y + rect.h },
    { x: rect.x, y: rect.y + rect.h },
  ];
  const points = [low, high].flatMap((height) => corners.map((corner) => project(view, corner, height)));
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export interface Face {
  /** Polygon points on screen, ready for `points=""`. */
  readonly points: string;
  /** 0 (facing the light) … 1 (in shade): how much to darken the face. */
  readonly shade: number;
}

/**
 * The walls of a prism standing on `outline` from `low` to `high`, only those facing the viewer,
 * back to front so later faces paint over earlier ones. Corners go clockwise with y down.
 */
export function prismFaces(view: Projection, outline: readonly FloorPoint[], low: number, high: number): Face[] {
  const faces: { face: Face; depth: number }[] = [];
  outline.forEach((from, index) => {
    const to = outline[(index + 1) % outline.length];
    // Outward normal of a clockwise (y-down) ring is the edge turned left.
    const nx = to.y - from.y;
    const ny = from.x - to.x;
    const facing = view.b * nx + view.d * ny;
    if (facing <= 0) return;
    const corners = [project(view, from, low), project(view, to, low), project(view, to, high), project(view, from, high)];
    const screenX = view.a * nx + view.c * ny;
    const length = Math.hypot(nx, ny) || 1;
    faces.push({
      face: { points: corners.map((point) => `${point.x},${point.y}`).join(' '), shade: screenX > 0 ? 0.35 : 0.1 + (0.15 * Math.abs(screenX)) / length },
      depth: (corners[0].y + corners[1].y) / 2,
    });
  });
  return faces.sort((p, q) => p.depth - q.depth).map((entry) => entry.face);
}

/** Vertical lines across a prism's visible walls, read as window mullions. */
export function mullions(view: Projection, outline: readonly FloorPoint[], low: number, high: number, spacing: number): string {
  let path = '';
  outline.forEach((from, index) => {
    const to = outline[(index + 1) % outline.length];
    if (view.b * (to.y - from.y) + view.d * (from.x - to.x) <= 0) return;
    const count = Math.floor(Math.hypot(to.x - from.x, to.y - from.y) / spacing);
    for (let step = 1; step < count; step++) {
      const at = { x: from.x + ((to.x - from.x) * step) / count, y: from.y + ((to.y - from.y) * step) / count };
      const bottom = project(view, at, low);
      const top = project(view, at, high);
      path += `M${bottom.x} ${bottom.y}L${top.x} ${top.y}`;
    }
  });
  return path;
}

export function pointsAttr(view: Projection, outline: readonly FloorPoint[], height: number): string {
  return outline.map((point) => project(view, point, height)).map((point) => `${point.x},${point.y}`).join(' ');
}
