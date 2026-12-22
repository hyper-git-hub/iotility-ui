import { FloorMapData, FloorMapDevice, FloorMapLevel, FloorMapOverlay, FloorMapSite } from '../../../shared/ui/floor-map/floor-map.model';
import { campusOf } from './sb.campus';
import { deviceReadingText, deviceStateText } from './sb.format';
import { Device, Floor, MapLayer, Room } from './sb.model';
import { OCCUPANCY, PlanRoom } from './sb-plan';
import { FloorPlan, isMeter, isUnplaced, roomOutline } from './sb.plans';

/** On the coloured blueprint, occupancy reads as light through the room rather than purple on purple. */
const OCCUPANCY_TINT = '#ffffff';

/** Plans are drawn about 1000 units across a 50 m floor plate. */
const PLAN_UNITS_PER_METRE = 20;

const SWITCHABLE: ReadonlySet<Device['type']> = new Set(['light', 'switch', 'socket']);

function toMapDevice(device: Device): FloorMapDevice {
  const online = device.connectivity === 'online';
  const switchable = SWITCHABLE.has(device.type);
  return {
    id: device.id,
    name: device.name,
    type: device.state.color ? 'color-light' : device.type,
    roomId: device.roomId,
    position: device.position,
    online,
    on: switchable ? !!device.state.on : undefined,
    level: device.state.level,
    alarm: device.state.alarm,
    reading: online ? (switchable ? deviceStateText(device) : deviceReadingText(device)) : undefined,
    switchable,
    dimmable: device.type === 'light' && !device.state.color,
    setpoint: device.type === 'thermostat' ? device.state.setpoint : undefined,
    action: device.type === 'occupancy-camera' ? 'View live feed' : undefined,
  };
}

/** A floor plan as a map, before it has any live state. With `extent` the map keeps plan units. */
export function planToFloorMap(floor: Floor, plan: FloorPlan, extent?: FloorMapData['extent']): FloorMapData {
  return {
    id: floor.id,
    label: floor.label,
    extent,
    rooms: plan.rooms.map((room) => ({ id: room.id, name: room.name, kind: room.kind, outline: roomOutline(room) })),
    devices: plan.devices
      .filter((device) => !isUnplaced(device))
      .map(({ id, name, type, roomId, position }) => ({ id, name, type, roomId, position, online: true })),
  };
}

/** The demo store as a floor map payload. A floor API that returns `FloorMapData` replaces this. */
export function toFloorMap(floor: Floor, rooms: readonly Room[], devices: readonly Device[]): FloorMapData {
  return {
    id: floor.id,
    label: floor.label,
    rooms: rooms.map((room) => ({ id: room.id, name: room.name, kind: room.kind, outline: roomOutline(room) })),
    devices: devices.filter((device) => device.floorId === floor.id && (device.roomId || isMeter(device.type))).map(toMapDevice),
    unitsPerMetre: PLAN_UNITS_PER_METRE,
  };
}

export function toFloorOverlays(rooms: readonly PlanRoom[], layer: MapLayer): Record<string, FloorMapOverlay> {
  return Object.fromEntries(
    rooms.map((room): [string, FloorMapOverlay] => {
      const ambient = room.kind === 'corridor' || room.kind === 'core';
      const normalOccupancy = layer === 'occupancy' && room.fill === OCCUPANCY;
      return [
        room.id,
        {
          fill: normalOccupancy ? OCCUPANCY_TINT : room.fill,
          strength: ambient ? 0 : room.intensity * (normalOccupancy ? 0.36 : 0.55),
          value: ambient || room.value === 'Not counted' ? '' : room.value,
          unavailable: room.unavailable && !ambient && room.value === 'Unavailable',
          alert: room.alert,
          tooltip: room.tooltip,
        },
      ];
    }),
  );
}

/** Live figures per building, as the store's portfolio reports them. */
/** A floor's live figures, as the portfolio gives them. */
export interface FloorFigures {
  readonly floor: Floor;
  /** Share of capacity in use, 0–1; null where nothing counts people. */
  readonly share: number | null;
  readonly alerts: number;
  /** Open critical or high alerts. */
  readonly urgent: number;
}

/** Floors share this much of their capacity before they read as busy from outside. */
const BUSY_SHARE = 0.8;

/** Storeys for the 3D view, ground first: red with urgent alerts, amber with other alerts or when busy, green otherwise. */
export function toFloorMapLevels(floors: readonly FloorFigures[]): FloorMapLevel[] {
  return floors
    .slice()
    .sort((a, b) => a.floor.level - b.floor.level)
    .map(({ floor, share, alerts, urgent }) => {
      const tone = urgent ? 'alert' : alerts || (share ?? 0) >= BUSY_SHARE ? 'busy' : share === null ? 'idle' : 'ok';
      const parts = [floor.label, share === null ? 'occupancy not counted' : `${Math.round(share * 100)}% occupied`, alerts ? `${alerts} open ${alerts === 1 ? 'alert' : 'alerts'}` : null];
      return { id: floor.id, short: floor.short, tone, label: parts.filter(Boolean).join(' · ') };
    });
}

export interface CampusFigures {
  readonly floors: number;
  readonly levels: readonly FloorMapLevel[];
  readonly devices: number;
  readonly offline: number;
  readonly alerts: number;
  readonly name: string;
}

/** The campus around a building as a site plan, or null when it stands alone; `whole` opens no building. */
export function toFloorMapSite(slug: string, figures: ReadonlyMap<string, CampusFigures>, whole = false): FloorMapSite | null {
  const campus = campusOf(slug);
  if (!campus) return null;
  return {
    id: campus.id,
    name: campus.name,
    extent: campus.extent,
    boundary: campus.boundary,
    gates: campus.gates,
    areas: campus.areas,
    activeBuildingId: whole ? null : slug,
    devices: campus.devices.map((device) => ({
      id: device.id,
      name: device.name,
      type: device.type,
      roomId: null,
      position: device.at,
      online: device.online ?? true,
      on: device.type === 'light' ? (device.on ?? false) : undefined,
      alarm: device.alarm,
      reading: device.reading,
    })),
    buildings: campus.buildings.map((building) => {
      const live = figures.get(building.slug);
      return {
        id: building.slug,
        code: building.code,
        outline: building.outline,
        name: live?.name ?? building.code,
        detail: live ? `${live.floors} ${live.floors === 1 ? 'floor' : 'floors'}` : undefined,
        devices: live?.devices,
        offline: live?.offline,
        alerts: live?.alerts,
        levels: live?.levels,
      };
    }),
  };
}
