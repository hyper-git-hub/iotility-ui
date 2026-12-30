import { FindItem } from '../../../shared/find/find';
import { IconName } from '../../../shared/ui/icons';
import { MapPick, PICK_GROUP, pickKey } from '../../../shared/map/map-selection';
import { Device, DeviceType, Room } from './sb.model';
import { ago, deviceReadingText, deviceStateText } from './sb.format';
import { SmartBuildingStore } from './sb-store';
import { Lease } from './sb.tenancy';

/** Find and picker icons for building devices (the map pins keep the designer's artwork). */
export const DEVICE_ICON: Readonly<Record<DeviceType, IconName>> = {
  'electricity-meter': 'meter',
  'water-meter': 'drop',
  'gas-meter': 'flame',
  switch: 'switch',
  light: 'bulb',
  socket: 'socket',
  thermostat: 'thermo',
  'occupancy-camera': 'camera',
  'occupancy-sensor': 'occupancy',
  'fire-detector': 'smoke',
  'air-quality': 'wind',
};

/** Corridors and cores are drawn and pickable, but read as open floor rather than rooms. */
export function roomPickKind(room: Room): 'room' | 'area' {
  return room.kind === 'corridor' || room.kind === 'core' ? 'area' : 'room';
}

export function roomPick(room: Room): MapPick {
  return { kind: roomPickKind(room), id: room.id };
}

export function roomItem(store: SmartBuildingStore, room: Room): FindItem {
  const kind = roomPickKind(room);
  const devices = store.devicesByRoom().get(room.id)?.length ?? 0;
  return {
    id: pickKey({ kind, id: room.id }),
    group: PICK_GROUP[kind],
    label: room.name,
    detail: `${store.floorLabel(room.floorId)} · ${devices} ${devices === 1 ? 'device' : 'devices'}`,
    icon: kind === 'room' ? 'door' : 'floorPlan',
    keywords: room.kind,
  };
}

export function deviceItem(store: SmartBuildingStore, device: Device): FindItem {
  const offline = device.connectivity === 'offline';
  const reading = offline ? `offline, seen ${ago(device.updatedAt, store.now())}` : device.control ? deviceStateText(device) : deviceReadingText(device);
  return {
    id: pickKey({ kind: 'device', id: device.id }),
    group: PICK_GROUP.device,
    label: device.name,
    detail: `${store.locationLabel(device.floorId, device.roomId)} · ${reading}`,
    icon: DEVICE_ICON[device.type],
    keywords: `${device.type.replace('-', ' ')} ${device.vendor}`,
    tone: device.state.alarm ? 'danger' : offline ? 'muted' : undefined,
  };
}

/** Everything Find can jump to in the open building: rooms, then devices, then tenants. */
export function buildingFindItems(store: SmartBuildingStore, leases: readonly Lease[], unitNumber: (unitId: string) => string): FindItem[] {
  const rooms = store.rooms().filter((room) => roomPickKind(room) === 'room').map((room) => roomItem(store, room));
  const devices = store.devices().map((device) => deviceItem(store, device));
  const tenants = leases.map(
    (lease): FindItem => ({
      id: `lease:${lease.id}`,
      group: 'Tenants',
      label: lease.tenant.company ?? lease.tenant.name,
      detail: `Unit ${unitNumber(lease.unitId)}${lease.tenant.company ? ` · ${lease.tenant.name}` : ''}`,
      icon: 'people',
      keywords: `${lease.tenant.name} ${lease.tenant.email}`,
    }),
  );
  return [...rooms, ...devices, ...tenants];
}
