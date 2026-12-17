import { FloorMapData, FloorMapDevice, FloorMapOverlay } from '../../../shared/ui/floor-map/floor-map.model';
import { deviceReadingText, deviceStateText } from './sb.format';
import { Device, Floor, MapLayer, Room } from './sb.model';
import { OCCUPANCY, PlanRoom } from './sb-plan';
import { FloorPlan, isMeter, isUnplaced, roomOutline } from './sb.plans';

/** On the coloured blueprint, occupancy reads as light through the room rather than purple on purple. */
const OCCUPANCY_TINT = '#ffffff';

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
    color: device.state.color,
    alarm: device.state.alarm,
    reading: online ? (switchable ? deviceStateText(device) : deviceReadingText(device)) : undefined,
    switchable,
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
