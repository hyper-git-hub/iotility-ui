import { FloorMapOpening } from '../../../shared/ui/floor-map/floor-map.model';

type Kind = FloorMapOpening['kind'];

/** An opening in a wall that runs across the plan, `length` metres from (x, y); a door names the room it opens into. */
export const across = (kind: Kind, x: number, y: number, length: number, roomId?: string): FloorMapOpening => ({ kind, from: { x, y }, to: { x: x + length, y }, roomId });

/** The same in a wall that runs down the plan. */
export const down = (kind: Kind, x: number, y: number, length: number, roomId?: string): FloorMapOpening => ({ kind, from: { x, y }, to: { x, y: y + length }, roomId });

/** A row of loading bays: `count` shutters 4 m wide, one every 7 m. */
export const bays = (count: number, bay: (offset: number) => FloorMapOpening): FloorMapOpening[] => Array.from({ length: count }, (_, index) => bay(index * 7));
