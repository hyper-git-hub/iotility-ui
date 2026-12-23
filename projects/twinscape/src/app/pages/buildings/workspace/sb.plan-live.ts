import { LIGHT_COLORS } from '../../../shared/ui/light-color/light-color';
import { CountSource, Device, DeviceControl, DeviceState, Floor, Room, isGroundsKind } from './sb.model';
import { FloorPlan, PlannedDevice, PlannedRoom } from './sb.plans';
import { COUNTED, floorLightGroupId } from './sb.seed';

/** Joins floor plans to the live building: what a published plan adds, and the plan a live floor has. */

const LIGHTING: ReadonlySet<string> = new Set(['light', 'color-light', 'switch']);

/** The plan of a floor that is already live, so an existing floor can be edited like a drawn one. */
export function planOfFloor(rooms: readonly Room[], devices: readonly Device[]): FloorPlan {
  return {
    rooms: rooms.map(({ id, name, kind, capacity, shape, corners }) => ({ id, name, kind, capacity, shape, ...(corners && { corners }) })),
    devices: devices.map((device) => ({
      id: device.id,
      name: device.name,
      type: device.state.color ? 'color-light' : device.type,
      roomId: device.roomId,
      ...(device.position && { position: device.position }),
    })),
  };
}

const controlOf = (type: PlannedDevice['type']): DeviceControl =>
  type === 'light' || type === 'color-light' ? 'dimmer' : type === 'switch' || type === 'socket' ? 'toggle' : type === 'thermostat' ? 'setpoint' : null;

/** What a device reports before its first real reading. */
function firstState(type: PlannedDevice['type']): DeviceState {
  switch (type) {
    case 'light':
      return { on: false, level: 0 };
    case 'color-light':
      return { on: false, level: 0, color: LIGHT_COLORS[0].hex };
    case 'switch':
    case 'socket':
      return { on: false };
    case 'thermostat':
      return { setpoint: 22, temperature: 22 };
    case 'occupancy-camera':
    case 'occupancy-sensor':
      return { reading: 0, unit: 'people' };
    case 'fire-detector':
      return { alarm: false };
    case 'air-quality':
      return { reading: 450, unit: 'ppm' };
    case 'electricity-meter':
      return { reading: 0, unit: 'kWh' };
    case 'water-meter':
    case 'gas-meter':
      return { reading: 0, unit: 'm³' };
  }
}

const planType = (device: Device) => (device.state.color ? 'color-light' : device.type);

/** A device that was already live keeps its state, readings and groups; only its place and name change. */
export function liveDevice(planned: PlannedDevice, floor: Floor, current: Device | undefined, now: number): Device {
  const { id, name, roomId, position } = planned;
  const place = { name, floorId: floor.id, roomId, position };
  if (current && planType(current) === planned.type) return { ...current, ...place };
  return {
    id,
    ...place,
    type: planned.type === 'color-light' ? 'light' : planned.type,
    vendor: 'Model not set',
    buildingSlug: floor.buildingSlug,
    groupIds: LIGHTING.has(planned.type) ? [floorLightGroupId(floor)] : [],
    connectivity: 'online',
    state: firstState(planned.type),
    updatedAt: now,
    control: controlOf(planned.type),
  };
}

function countSource(devices: readonly PlannedDevice[]): CountSource {
  if (devices.some((device) => device.type === 'occupancy-camera')) return 'camera';
  return devices.some((device) => device.type === 'occupancy-sensor') ? 'sensor' : 'none';
}

/** People are counted only where a camera or counter hangs, so moving one moves the count with it. */
export function liveRoom(planned: PlannedRoom, floor: Floor, devices: readonly PlannedDevice[], current: Room | undefined, now: number): Room {
  const { id, name, kind, capacity, shape, corners } = planned;
  // Outdoor areas are never counted: a gate camera watches who passes, not who is "in" the lawn.
  const source = isGroundsKind(kind) ? 'none' : countSource(devices.filter((device) => device.roomId === id));
  const place = { name, kind, capacity, shape, corners, source, automation: COUNTED.has(kind) && kind !== 'lobby' };
  if (current && current.source === source) return { ...current, ...place };
  const counted = source !== 'none';
  return {
    ...(current ?? { id, buildingSlug: floor.buildingSlug, floorId: floor.id, temperature: 22, humidity: 45, co2: 450 }),
    ...place,
    people: counted ? 0 : null,
    countStatus: counted ? 'live' : 'unavailable',
    countUpdatedAt: now,
    vacantSince: counted ? now : null,
  };
}
