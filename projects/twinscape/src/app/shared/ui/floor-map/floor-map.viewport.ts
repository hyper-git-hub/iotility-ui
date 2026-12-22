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
  /** Items only cluster with others in the same group (a room), so clusters never span a wall. */
  readonly group: string | null;
}

export interface Cluster<T> {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly items: readonly T[];
}

/**
 * Greedy clustering: each item joins the first cluster in its group whose centre is closer than
 * `distance`, otherwise starts one. Stable for a given input order, cheap for a few hundred items.
 * With `wholeGroups`, a group that has any cluster collapses into a single one.
 */
export function clusterPoints<T>(points: readonly ClusterInput<T>[], distance: number, key: (item: T) => string, wholeGroups = false): Cluster<T>[] {
  const open: { group: string | null; x: number; y: number; members: ClusterInput<T>[] }[] = [];
  const limit = distance * distance;
  for (const point of points) {
    const near = open.find((cluster) => cluster.group === point.group && (cluster.x - point.x) ** 2 + (cluster.y - point.y) ** 2 < limit);
    if (!near) {
      open.push({ group: point.group, x: point.x, y: point.y, members: [point] });
      continue;
    }
    near.members.push(point);
    near.x = near.members.reduce((sum, member) => sum + member.x, 0) / near.members.length;
    near.y = near.members.reduce((sum, member) => sum + member.y, 0) / near.members.length;
  }
  return (wholeGroups ? mergeCrowdedGroups(open) : open).map((cluster) => ({
    id: cluster.members.map((member) => key(member.item)).join('|'),
    x: cluster.x,
    y: cluster.y,
    items: cluster.members.map((member) => member.item),
  }));
}

/** A group (room) with any cluster in it becomes one cluster, so a room never shows a row of counts. */
function mergeCrowdedGroups<T>(open: readonly { group: string | null; x: number; y: number; members: ClusterInput<T>[] }[]) {
  const crowded = new Set(open.filter((cluster) => cluster.group !== null && cluster.members.length > 1).map((cluster) => cluster.group));
  const merged = new Map<string, { group: string | null; x: number; y: number; members: ClusterInput<T>[] }>();
  const result: { group: string | null; x: number; y: number; members: ClusterInput<T>[] }[] = [];
  for (const cluster of open) {
    if (cluster.group === null || !crowded.has(cluster.group)) {
      result.push(cluster);
      continue;
    }
    const into = merged.get(cluster.group);
    if (!into) {
      const copy = { ...cluster, members: [...cluster.members] };
      merged.set(cluster.group, copy);
      result.push(copy);
      continue;
    }
    into.members.push(...cluster.members);
  }
  // The room's first device spot, not the average: devices are laid out clear of the room's name.
  for (const cluster of merged.values()) {
    cluster.x = cluster.members[0].x;
    cluster.y = cluster.members[0].y;
  }
  return result;
}
