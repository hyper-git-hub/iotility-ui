import { ICON } from '../icons';
import { CCTV, COLOR_BULB, DIAL, FloorIcon, SOCKET, line } from './floor-map.icons';

export interface FloorDeviceType {
  readonly label: string;
  readonly icon: FloorIcon;
  readonly color: string;
}

/** Device icons and names for the floor map. Add a type here and every map can show it. */
export const FLOOR_DEVICE_TYPES: Readonly<Record<string, FloorDeviceType>> = {
  light: { label: 'Lights', icon: line(ICON.bulb), color: '#f8c11e' },
  'color-light': { label: 'Colour lights', icon: COLOR_BULB, color: '#f0592d' },
  switch: { label: 'Switches', icon: line(ICON.switch), color: '#6d28d9' },
  socket: { label: 'Sockets', icon: SOCKET, color: '#6163ac' },
  thermostat: { label: 'Thermostats', icon: DIAL, color: '#541048' },
  'occupancy-camera': { label: 'Cameras', icon: CCTV, color: '#20c7e0' },
  'occupancy-sensor': { label: 'People counters', icon: line(ICON.people), color: '#7b5ea7' },
  'air-quality': { label: 'Air quality', icon: line(ICON.wind), color: '#9197b3' },
  'fire-detector': { label: 'Smoke detectors', icon: line(ICON.smoke), color: '#d9435f' },
  'electricity-meter': { label: 'Electricity meters', icon: line(ICON.meter), color: '#0e9db8' },
  'water-meter': { label: 'Water meters', icon: line(ICON.drop), color: '#1d9ccc' },
  'gas-meter': { label: 'Gas meters', icon: line(ICON.flame), color: '#6366f1' },
  asset: { label: 'Assets', icon: line(ICON.target), color: '#16a34a' },
  'asset-critical': { label: 'Critical equipment', icon: line(ICON.bolt), color: '#e11d48' },
  person: { label: 'Tagged people', icon: line(ICON.user), color: '#7c3aed' },
  reader: { label: 'Readers', icon: line(ICON.sensor), color: '#0e9db8' },
};

const OTHER: FloorDeviceType = { label: 'Other devices', icon: line(ICON.chip), color: '#64748b' };

export function floorDeviceType(type: string): FloorDeviceType {
  return FLOOR_DEVICE_TYPES[type] ?? OTHER;
}

export const isFloorLight = (type: string) => type === 'light' || type === 'color-light';
