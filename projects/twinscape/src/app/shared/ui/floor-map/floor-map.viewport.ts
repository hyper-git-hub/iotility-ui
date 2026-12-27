/** A rectangle in plan (SVG user) units. */
export interface ViewBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Deepest zoom, as a multiple of the whole-floor view. */
export const MAX_ZOOM = 8;
/** Furthest zoom out: the whole floor shrinks to this share of the sheet. */
export const MIN_ZOOM = 0.4;

/**
 * Zoom `view` by `factor` (>1 in, <1 out) keeping `anchor` under the pointer, clamped between
 * MIN_ZOOM and MAX_ZOOM and never panned off the sheet.
 */
export function zoomView(frame: ViewBox, view: ViewBox, factor: number, anchor: Point): ViewBox {
  const w = Math.min(frame.w / MIN_ZOOM, Math.max(frame.w / MAX_ZOOM, view.w / factor));
  const h = (w / frame.w) * frame.h;
  const ratio = w / view.w;
  return clampView(frame, { x: anchor.x - (anchor.x - view.x) * ratio, y: anchor.y - (anchor.y - view.y) * ratio, w, h });
}

/** Keep a view inside the floor's frame; one wider than the frame keeps the floor centred. */
export function clampView(frame: ViewBox, view: ViewBox): ViewBox {
  if (view.w >= frame.w) return { ...view, x: frame.x + (frame.w - view.w) / 2, y: frame.y + (frame.h - view.h) / 2 };
  return {
    ...view,
    x: Math.min(frame.x + frame.w - view.w, Math.max(frame.x, view.x)),
    y: Math.min(frame.y + frame.h - view.h, Math.max(frame.y, view.y)),
  };
}

/** Linear step from one view to another, `t` from 0 to 1. */
export function blendView(from: ViewBox, to: ViewBox, t: number): ViewBox {
  const mix = (a: number, b: number) => a + (b - a) * t;
  return { x: mix(from.x, to.x), y: mix(from.y, to.y), w: mix(from.w, to.w), h: mix(from.h, to.h) };
}

/**
 * Zoom to show `points`, their span widened `spread` times for room around them, at least
 * `minFactor` deeper than `view`.
 */
export function focusView(frame: ViewBox, view: ViewBox, points: readonly Point[], minFactor = 2, spread = 3): ViewBox {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const spanW = (Math.max(...xs) - Math.min(...xs)) * spread;
  const spanH = ((Math.max(...ys) - Math.min(...ys)) * spread * frame.w) / frame.h;
  const w = Math.min(frame.w, Math.max(frame.w / MAX_ZOOM, Math.min(view.w / minFactor, Math.max(spanW, spanH))));
  const h = (w / frame.w) * frame.h;
  return clampView(frame, { x: cx - w / 2, y: cy - h / 2, w, h });
}

export interface ClusterInput<T> {
  readonly item: T;
  readonly x: number;
  readonly y: number;
}

export interface Cluster<T> {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly items: readonly T[];
}

/**
 * Map-style greedy clustering: each item joins the first cluster whose centre is closer than
 * `distance` (pins that would overlap on screen), otherwise starts one. Stable for a given input
 * order, cheap for a few hundred items.
 */
export function clusterPoints<T>(points: readonly ClusterInput<T>[], distance: number, key: (item: T) => string): Cluster<T>[] {
  const open: { x: number; y: number; members: ClusterInput<T>[] }[] = [];
  const limit = distance * distance;
  for (const point of points) {
    const near = open.find((cluster) => (cluster.x - point.x) ** 2 + (cluster.y - point.y) ** 2 < limit);
    if (!near) {
      open.push({ x: point.x, y: point.y, members: [point] });
      continue;
    }
    near.members.push(point);
    centre(near);
  }
  // A centre that moved can land on a neighbour: merge again until no two counts overlap.
  for (let merged = true; merged; ) {
    merged = false;
    for (let i = 0; i < open.length && !merged; i++) {
      for (let j = i + 1; j < open.length; j++) {
        if ((open[i].x - open[j].x) ** 2 + (open[i].y - open[j].y) ** 2 >= limit) continue;
        open[i].members.push(...open[j].members);
        centre(open[i]);
        open.splice(j, 1);
        merged = true;
        break;
      }
    }
  }
  return open.map((cluster) => ({
    // Sorted, so the same devices make the same id whatever order they joined in.
    id: cluster.members.map((member) => key(member.item)).sort().join('|'),
    x: cluster.x,
    y: cluster.y,
    items: cluster.members.map((member) => member.item),
  }));
}

function centre(cluster: { x: number; y: number; members: readonly { x: number; y: number }[] }): void {
  cluster.x = cluster.members.reduce((sum, member) => sum + member.x, 0) / cluster.members.length;
  cluster.y = cluster.members.reduce((sum, member) => sum + member.y, 0) / cluster.members.length;
}

/**
 * The view that just separates a cluster's points: pins measure `pin` now and scale with the view
 * width to the power `growth`, so the view shrinks until the closest pair sits `gap` pins apart.
 * Points on the same spot can never part; those get an ordinary close-up.
 */
export function splitView(frame: ViewBox, view: ViewBox, points: readonly Point[], pin: number, gap: number, growth: number): ViewBox {
  let nearest = Infinity;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) nearest = Math.min(nearest, Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y));
  }
  if (!(nearest > 0) || !Number.isFinite(nearest)) return focusView(frame, view, points);
  const fit = view.w * Math.pow(nearest / (pin * gap), 1 / growth);
  // Always zoom in at least a step, never past the closest zoom.
  const w = Math.max(frame.w / MAX_ZOOM, Math.min(fit, view.w / 1.4));
  const h = (w / frame.w) * frame.h;
  const cx = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const cy = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  return clampView(frame, { x: cx - w / 2, y: cy - h / 2, w, h });
}

/**
 * A close-up centred on one point (a found device), wide enough to show `box` round it (its room:
 * tracking is room-level), and never closer than MAX_ZOOM nor wider than two-thirds of the frame.
 */
export function focusPointView(frame: ViewBox, point: Point, box: ViewBox | null): ViewBox {
  const spanW = box ? box.w * 1.3 : frame.w / 4;
  const spanH = box ? (box.h * 1.3 * frame.w) / frame.h : 0;
  const w = Math.min((frame.w * 2) / 3, Math.max(frame.w / MAX_ZOOM, spanW, spanH));
  const h = (w / frame.w) * frame.h;
  return clampView(frame, { x: point.x - w / 2, y: point.y - h / 2, w, h });
}
