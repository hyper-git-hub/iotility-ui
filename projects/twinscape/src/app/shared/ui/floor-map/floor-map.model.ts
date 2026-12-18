/**
 * What the floor map needs to draw a floor. It is plain JSON, so an API can return it as is.
 * Only `rooms` is required: walls, doors, windows, furniture and device positions are worked out
 * from the room outlines unless the data states them. Coordinates may be in any unit (pixels,
 * metres…) with y pointing down; the map scales them to fit.
 */
export interface FloorMapData {
  readonly id: string;
  readonly label: string;
  readonly rooms: readonly FloorMapRoom[];
  /** The whole sheet the floor is drawn on. Left out, the map fits the rooms themselves. */
  readonly extent?: FloorRect;
  readonly devices?: readonly FloorMapDevice[];
  /** Surveyed doors and windows. Left out, they are derived from how the rooms touch. */
  readonly openings?: readonly FloorMapOpening[];
  /** Surveyed furniture. Left out, each room is furnished by its kind; pass [] for none. */
  readonly fittings?: readonly FloorMapFitting[];
}

export interface FloorPoint {
  readonly x: number;
  readonly y: number;
}

export interface FloorRect extends FloorPoint {
  readonly w: number;
  readonly h: number;
}

export interface FloorMapRoom {
  readonly id: string;
  readonly name: string;
  /** Picks the furniture, e.g. 'meeting' or 'bedroom'. Unknown kinds are drawn empty. */
  readonly kind: string;
  /**
   * A rectangle, or the corner points of any other shape in order. A corner's `bend` curves the wall
   * to the next corner: how far its middle stands to the right of the straight line, y pointing down.
   */
  readonly outline: FloorRect | readonly (FloorPoint & { readonly bend?: number })[];
  /** Letter in the room's badge; assigned A, B, C… when missing. */
  readonly code?: string;
}

export interface FloorMapDevice {
  readonly id: string;
  readonly name: string;
  /** Key into FLOOR_DEVICE_TYPES; unknown types get a generic icon. */
  readonly type: string;
  /** Null for floor-level devices such as meters. */
  readonly roomId: string | null;
  /** Where it is installed. Left out, the map finds it a place in its room. */
  readonly position?: FloorPoint;
  readonly online: boolean;
  /** On/off for switchable devices; undefined when it doesn't apply. */
  readonly on?: boolean;
  /** 0–100 brightness, drives the glow. */
  readonly level?: number;
  /** Hex colour a colour-changing light is set to. Its room glows in it, and it can be changed. */
  readonly color?: string;
  readonly alarm?: boolean;
  /** Latest reading as shown to the user, e.g. "22.5°C". */
  readonly reading?: string;
  readonly switchable?: boolean;
}

export interface FloorMapOpening {
  /** A passage is an open gap, e.g. where two corridors meet. */
  readonly kind: 'door' | 'double-door' | 'window' | 'passage';
  readonly from: FloorPoint;
  readonly to: FloorPoint;
  /** Room a door swings into. */
  readonly roomId?: string;
}

export interface FloorMapFitting extends FloorRect {
  readonly kind: FittingKind;
}

export type FittingKind =
  | 'desk'
  | 'table'
  | 'sofa'
  | 'corner-sofa'
  | 'side-table'
  | 'rug'
  | 'counter'
  | 'stools'
  | 'hob'
  | 'sink'
  | 'toilet'
  | 'bath'
  | 'bed'
  | 'rack'
  | 'washer'
  | 'car'
  | 'stairs'
  | 'lift';

/** Live data drawn over a room; kept apart from the plan so a layer change never redraws walls. */
export interface FloorMapOverlay {
  readonly fill: string;
  /** 0–1. */
  readonly strength: number;
  /** Short reading under the room's name. */
  readonly value: string;
  readonly unavailable?: boolean;
  readonly alert?: boolean;
  readonly tooltip?: readonly string[];
}

export type FloorMapTone = 'midnight' | 'indigo' | 'violet';
