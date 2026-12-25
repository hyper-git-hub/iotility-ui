import { CCTV, COLOR_BULB, DIAL, FLOOR_LINE, FloorIcon, SOCKET, line, solid } from './floor-map.icons';

export interface FloorDeviceType {
  readonly label: string;
  readonly icon: FloorIcon;
  readonly color: string;
}

/**
 * Device icons and names for the floor map. Add a type here and every map can show it.
 * Building devices keep the designer's artwork; Indoor types use the app's Phosphor set.
 */
export const FLOOR_DEVICE_TYPES: Readonly<Record<string, FloorDeviceType>> = {
  light: { label: 'Lights', icon: line(FLOOR_LINE.bulb), color: '#f8c11e' },
  'color-light': { label: 'Colour lights', icon: COLOR_BULB, color: '#f0592d' },
  switch: { label: 'Switches', icon: line(FLOOR_LINE.switch), color: '#6d28d9' },
  socket: { label: 'Sockets', icon: SOCKET, color: '#6163ac' },
  thermostat: { label: 'Thermostats', icon: DIAL, color: '#541048' },
  'occupancy-camera': { label: 'Cameras', icon: CCTV, color: '#20c7e0' },
  'occupancy-sensor': { label: 'People counters', icon: line(FLOOR_LINE.people), color: '#7b5ea7' },
  'air-quality': { label: 'Air quality', icon: line(FLOOR_LINE.wind), color: '#9197b3' },
  'fire-detector': { label: 'Smoke detectors', icon: line(FLOOR_LINE.smoke), color: '#d9435f' },
  'electricity-meter': { label: 'Electricity meters', icon: line(FLOOR_LINE.meter), color: '#0e9db8' },
  'water-meter': { label: 'Water meters', icon: line(FLOOR_LINE.drop), color: '#1d9ccc' },
  'gas-meter': { label: 'Gas meters', icon: line(FLOOR_LINE.flame), color: '#6366f1' },
  asset: { label: 'Assets', icon: solid('cube'), color: '#16a34a' },
  'asset-critical': { label: 'Critical equipment', icon: solid('warning'), color: '#e11d48' },
  vehicle: { label: 'Forklifts', icon: solid('forklift'), color: '#f59e0b' },
  person: { label: 'Tagged people', icon: solid('person'), color: '#7c3aed' },
  reader: { label: 'Readers', icon: solid('sensor'), color: '#0e9db8' },
};

const OTHER: FloorDeviceType = { label: 'Other devices', icon: solid('chip'), color: '#64748b' };

export function floorDeviceType(type: string): FloorDeviceType {
  return FLOOR_DEVICE_TYPES[type] ?? OTHER;
}

export const isFloorLight = (type: string) => type === 'light' || type === 'color-light';
