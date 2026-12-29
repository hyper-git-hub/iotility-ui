import { FittingKind, FloorDeviceState, FloorMapAreaKind, FloorMapLevelTone, FloorMapModel, FloorMapOpening, FloorPoint, FloorRect } from '../floor-map.model';
import { FloorIcon } from '../floor-map.icons';

/**
 * What the three.js view draws, already in sheet units (site units when a site is shown), so the
 * view never needs the floor map's layout code. The floor map builds it from the same scene it
 * draws in 2D, which keeps the two views showing the same rooms, doors and devices.
 */
export interface Floor3dModel {
  /** The area the camera frames when showing everything. */
  readonly bounds: FloorRect;
  /** Height of one storey; walls stand `wallHeight`. */
  readonly storey: number;
  readonly wallHeight: number;
  /** Wall thickness in sheet units. */
  readonly wall: number;
  /** Sheet units in a metre, to size the models; a guess when the plan has no scale. */
  readonly metre: number;
  /** The open floor; null when a whole site is shown with no building open. */
  readonly floor: Floor3dFloor | null;
  readonly site: Floor3dSite | null;
}

export interface Floor3dFloor {
  readonly key: string;
  /** The slab the rooms stand on. */
  readonly slab: readonly FloorPoint[];
  readonly rooms: readonly Floor3dRoom[];
  readonly openings: readonly { readonly kind: FloorMapOpening['kind']; readonly from: FloorPoint; readonly to: FloorPoint; readonly into?: FloorPoint }[];
  readonly furniture: readonly { readonly kind: FittingKind; readonly x: number; readonly y: number; readonly w: number; readonly h: number }[];
}

export interface Floor3dRoom {
  readonly id: string;
  readonly name: string;
  readonly outline: readonly FloorPoint[];
  readonly centre: FloorPoint;
  /** Live tint, from the map's overlays. */
  readonly tint: { readonly color: string; readonly strength: number } | null;
  readonly alert: boolean;
  readonly restricted: boolean;
  /** A traffic aisle: marked with lane lines along its sides. */
  readonly lane?: boolean;
  /** The reading shown under the name, e.g. "12 assets". */
  readonly value: string;
}

export interface Floor3dSite {
  readonly key: string;
  readonly extent: FloorRect;
  readonly boundary: readonly FloorPoint[];
  readonly areas: readonly { readonly kind: FloorMapAreaKind; readonly outline: readonly FloorPoint[] }[];
  readonly buildings: readonly Floor3dBuilding[];
  readonly gates: readonly (FloorPoint & { readonly label: string })[];
}

export interface Floor3dBuilding {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly outline: FloorRect;
  /** Each storey's tone, ground first. */
  readonly levels: readonly FloorMapLevelTone[];
  /** Its floor is open: drawn cut away, the floor plan inside. */
  readonly active: boolean;
  readonly alerts: number;
}

/** One device on the map, placed in sheet units. */
export interface Floor3dPin {
  readonly id: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly state: FloorDeviceState;
  /** The pin's colour: its type's, or the status colour. */
  readonly color: string;
  readonly icon: FloorIcon;
  /** Stands on the floor as this model; its chip then only shows for exceptions and the device in hand. */
  readonly model: FloorMapModel | null;
  /** Draws a type colour ring round a white chip ('type'), or a calm status chip ('status'). */
  readonly palette: 'type' | 'status';
  readonly alarm: boolean;
  /** A tag read only at gates: a faded pin at its last read. */
  readonly ghost: boolean;
  /** Location accuracy as a radius in sheet units, drawn as a halo on the floor. */
  readonly accuracy: number | null;
  /** On a site's grounds rather than the open floor. */
  readonly outdoor: boolean;
}

/** What the 3D view keeps in full colour while the rest of the scene greys out. */
export interface Floor3dHighlight {
  readonly rooms: readonly string[];
  readonly pins: readonly string[];
  /** The pins picked by name (an asset or a person): they get a ring, the rest of `pins` just stay lit. */
  readonly marks: readonly string[];
}

/** Where a tracked pin is on screen, as a share of the view (0–100), like the 2D pop-ups use. */
export interface Floor3dScreenPoint {
  readonly left: number;
  readonly top: number;
}

/** What the floor map can ask of the 3D view (it holds this rather than the component, so three.js loads lazily). */
export interface Floor3dApi {
  zoomBy(factor: number): void;
  reset(): void;
  /** Swoops back to the plan from above, then resolves: the hand-over to the 2D view. */
  leave(): Promise<void>;
}
