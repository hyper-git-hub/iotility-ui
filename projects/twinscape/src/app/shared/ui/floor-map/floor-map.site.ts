import { FloorPoint, FloorRect } from './floor-map.model';

/** How a floor drawing sits inside its building's footprint: offset, then uniform scale. */
export interface Placement {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

export const IDENTITY: Placement = { x: 0, y: 0, k: 1 };

/** Fit a `width` × `height` drawing inside `rect` with `pad` around it, centred, aspect kept. */
export function fitInto(width: number, height: number, rect: FloorRect, pad: number): Placement {
  const w = Math.max(1, rect.w - pad * 2);
  const h = Math.max(1, rect.h - pad * 2);
  const k = Math.min(w / Math.max(1, width), h / Math.max(1, height));
  return { x: rect.x + (rect.w - width * k) / 2, y: rect.y + (rect.h - height * k) / 2, k };
}

export const place = (placement: Placement, point: FloorPoint): FloorPoint => ({ x: placement.x + point.x * placement.k, y: placement.y + point.y * placement.k });

const isRect = (outline: FloorRect | readonly FloorPoint[]): outline is FloorRect => !Array.isArray(outline);

export function outlinePoints(outline: FloorRect | readonly FloorPoint[]): readonly FloorPoint[] {
  if (!isRect(outline)) return outline;
  const { x, y, w, h } = outline;
  return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
}

export function outlinePath(outline: FloorRect | readonly FloorPoint[]): string {
  const points = outlinePoints(outline);
  return points.length ? `M${points.map((point) => `${point.x} ${point.y}`).join('L')}Z` : '';
}

/** Where a label goes: the centre of the outline's bounds. */
export function outlineCentre(outline: FloorRect | readonly FloorPoint[]): FloorPoint {
  const points = outlinePoints(outline);
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}
