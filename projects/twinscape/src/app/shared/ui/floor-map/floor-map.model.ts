import { IconName } from '../icons';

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
  /** Source units in one metre. Given, the map shows a scale bar and room areas. */
  readonly unitsPerMetre?: number;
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
  /** Draws this icon instead of the type's, e.g. a wheelchair among assets; colour and filter still follow the type. */
  readonly icon?: IconName;
  /** Stands on the 3D floor as this model instead of a floating chip; its chip shows when something needs attention. */
  readonly model?: FloorMapModel;
  /** Null for floor-level devices such as meters. */
  readonly roomId: string | null;
  /** Where it is installed. Left out, the map finds it a place in its room. */
  readonly position?: FloorPoint;
  readonly online: boolean;
  /** On/off for switchable devices; undefined when it doesn't apply. */
  readonly on?: boolean;
  /** 0–100 brightness, drives the glow. */
  readonly level?: number;
  readonly alarm?: boolean;
  /** Latest reading as shown to the user, e.g. "22.5°C". */
  readonly reading?: string;
  readonly switchable?: boolean;
  /** Brightness can be set (0–100, from `level`) while it is on. */
  readonly dimmable?: boolean;
  /** Target temperature in °C, for a thermostat that can be stepped up and down. */
  readonly setpoint?: number;
  /** Label of the device's own action, e.g. "View live feed"; picking it emits deviceOpened. */
  readonly action?: string;
  /** Where an outdoor device stands, e.g. "Main Gate"; shown where an indoor one shows its room. */
  readonly zone?: string;
  /** Its state in the status palette; when left out it follows `alarm` and `online`. */
  readonly state?: FloorDeviceState;
  /** How precisely it is located: a radius in the plan's own units (metres for tracked tags), drawn as a halo. */
  readonly accuracy?: number;
  /** False for tags read only at gates or scans (passive RFID): drawn as a ghost at its last read. */
  readonly live?: boolean;
  /** When and where a tag that isn't live was last read, e.g. "Last read 3 h ago at Gate B". */
  readonly seen?: string;
}

/** Tracked things the 3D view has a model for. */
export type FloorMapModel = 'forklift' | 'pallet' | 'container' | 'worker';

/** How pins are coloured: by device type (each type its own colour), or by state (calm unless something's wrong). */
export type FloorMapPalette = 'type' | 'status';

/** A pin's state in the status palette, quietest first. */
export type FloorDeviceState = 'normal' | 'idle' | 'stale' | 'offline' | 'alarm';

/**
 * Isolate part of the map: these rooms (zones) and devices stay in full colour, everything else greys
 * out, in 2D and in the three.js view alike. With no devices listed, the devices inside the rooms stay
 * lit. Positions keep updating underneath, so a highlighted asset or person is followed as it moves.
 */
export interface FloorMapHighlight {
  readonly rooms: readonly string[];
  readonly devices: readonly string[];
}

/** Ask the map to fly to a device or a room and pulse it; a new `seq` repeats the request for the same id. */
export interface FloorMapFocus {
  readonly kind: 'device' | 'room';
  readonly id: string;
  readonly seq: number;
}

export interface FloorMapOpening {
  /** A passage is an open gap, e.g. where two corridors meet; a dock is a loading bay's shutter in an outside wall. */
  readonly kind: 'door' | 'double-door' | 'window' | 'passage' | 'dock';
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
  /** A closed equipment cabinet, e.g. in a server room; a rack is open shelving. */
  | 'cabinet'
  | 'plants'
  | 'printer'
  | 'washer'
  | 'car'
  | 'stairs'
  | 'lift';

/** Sheet colour of the blueprint. */
/** Live data drawn over a room; kept apart from the plan so a layer change never redraws walls. */
export interface FloorMapOverlay {
  /** Any CSS colour, `var(--token)` included. */
  readonly fill: string;
  /** 0–1. */
  readonly strength: number;
  /** Short reading under the room's name. */
  readonly value: string;
  readonly unavailable?: boolean;
  readonly alert?: boolean;
  /** A keep-out area: drawn with red hatching so it reads as off limits. */
  readonly restricted?: boolean;
}


/** Ground surfaces drawn around buildings on a site plan. */
export type FloorMapAreaKind = 'lawn' | 'road' | 'path' | 'parking' | 'sports' | 'plaza' | 'water' | 'trees';

export interface FloorMapArea {
  readonly id: string;
  readonly kind: FloorMapAreaKind;
  readonly outline: FloorRect | readonly FloorPoint[];
  readonly name?: string;
}

/** How a floor reads from outside in the 3D view: its band on the facade takes this colour. */
export type FloorMapLevelTone = 'ok' | 'busy' | 'alert' | 'idle';

/** One storey of a building, ground first. */
export interface FloorMapLevel {
  readonly id: string;
  /** "L3", "G". */
  readonly short: string;
  readonly tone: FloorMapLevelTone;
  /** Read out and shown on hover, e.g. "Level 3 · 64% occupied · 1 open alert". */
  readonly label: string;
}

/** A building's footprint on the site, with the live figures shown on its roof. */
export interface FloorMapSiteBuilding {
  readonly id: string;
  readonly name: string;
  /** Short code on the roof, e.g. "ENG". */
  readonly code: string;
  readonly outline: FloorRect;
  /** e.g. "5 floors". */
  readonly detail?: string;
  readonly devices?: number;
  readonly alerts?: number;
  readonly offline?: number;
  /** Storeys, ground first; they give the building its height in 3D. */
  readonly levels?: readonly FloorMapLevel[];
}

export interface FloorMapGate extends FloorPoint {
  readonly label: string;
}

/**
 * A site plan (campus, compound, estate) the floor sits in. With it the map draws the boundary,
 * grounds and every building; the floor itself is drawn inside the active building's footprint.
 * Coordinates are the site's own; the floor keeps its own units and is scaled into the footprint.
 */
export interface FloorMapSite {
  readonly id: string;
  readonly name: string;
  readonly extent: FloorRect;
  /** Perimeter wall, corner points in order. */
  readonly boundary: readonly FloorPoint[];
  readonly gates?: readonly FloorMapGate[];
  readonly areas?: readonly FloorMapArea[];
  readonly buildings: readonly FloorMapSiteBuilding[];
  /** Devices on the grounds, outside every building; `position` is in site units. */
  readonly devices?: readonly FloorMapDevice[];
  /** The building whose floor `data` describes; null shows the whole site with no floor open. */
  readonly activeBuildingId: string | null;
}
