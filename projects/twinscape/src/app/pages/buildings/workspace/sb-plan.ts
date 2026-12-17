import { ICON } from '../../../shared/ui/icons';
import { lightColorName } from '../../../shared/ui/light-color/light-color';
import { SmartBuildingStore } from './sb-store';
import { Alert, MapLayer, Room, RoomKind } from './sb.model';
import { airBand } from './sb.format';

/** One room's live state for a layer; `toFloorOverlays` turns it into what the floor map draws. */
export interface PlanRoom {
  readonly id: string;
  readonly kind: RoomKind;
  readonly fill: string;
  /** 0–1 strength of the fill (occupancy share, light level…). */
  readonly intensity: number;
  /** Second label line, e.g. "6 / 8" or "640 ppm". */
  readonly value: string;
  readonly unavailable: boolean;
  readonly alert: boolean;
  readonly tooltip: readonly string[];
}

export const OCCUPANCY = '#7c3aed';
const AIR = { good: '#21a179', fair: '#e7a92d', poor: '#d9435f' } as const;
const LIGHT = '#f59e0b';

/** Turns rooms into what the floor plan draws for a layer: fill, strength, label and tooltip. */
export function planRooms(store: SmartBuildingStore, rooms: readonly Room[], layer: MapLayer, alerts: readonly Alert[]): PlanRoom[] {
  const alerting = new Set(alerts.filter((alert) => alert.status !== 'resolved' && alert.roomId).map((alert) => alert.roomId));
  return rooms.map((room) => {
    const lighting = store.lighting(room.id);
    const unavailable = room.source !== 'none' && room.countStatus === 'unavailable';
    const counted = room.people !== null && room.capacity > 0;
    const share = counted ? Math.min(1.2, (room.people ?? 0) / room.capacity) : 0;
    const band = airBand(room.co2);
    const lit = lighting.on > 0;
    const color = store.devicesByRoom().get(room.id)?.find((device) => device.state.color && device.state.on)?.state.color;

    let fill = OCCUPANCY;
    let intensity = share;
    let value = '';
    if (layer === 'occupancy') {
      fill = share > 1 ? '#d9435f' : OCCUPANCY;
      intensity = Math.min(1, share);
      value = unavailable ? 'Unavailable' : room.source === 'none' ? 'Not counted' : `${room.people} / ${room.capacity}${room.countStatus === 'stale' ? ' · late' : ''}`;
    } else if (layer === 'lighting') {
      fill = color ?? LIGHT;
      intensity = lit ? Math.max(0.25, lighting.level / 100) : 0;
      value = lighting.total ? (lit ? `On · ${lighting.level}%` : 'Off') : 'No lighting';
    } else {
      fill = AIR[band.tone];
      intensity = band.tone === 'good' ? 0.35 : band.tone === 'fair' ? 0.6 : 0.85;
      value = `${room.co2} ppm · ${band.label}`;
    }

    const tooltip = [
      unavailable ? 'People count unavailable' : room.source === 'none' ? 'No people counting' : `${room.people} of ${room.capacity} people${room.countStatus === 'stale' ? ' (late)' : ''}`,
      `${room.temperature.toFixed(1)}°C · ${room.humidity}% RH`,
      `CO₂ ${room.co2} ppm (${band.label.toLowerCase()})`,
      lighting.total ? `Lights ${lit ? `on ${lighting.on}/${lighting.total}${color ? ` · ${lightColorName(color)}` : ''}` : 'off'}` : 'No lighting control',
    ];

    return {
      id: room.id,
      kind: room.kind,
      fill,
      intensity: layer === 'occupancy' && unavailable ? 0 : intensity,
      value,
      unavailable: layer === 'occupancy' && unavailable,
      alert: alerting.has(room.id),
      tooltip,
    };
  });
}

export const LAYER_OPTIONS = [
  { id: 'occupancy', label: 'Occupancy', icon: 'M16 19v-1a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v1M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M20 19v-1a4 4 0 0 0-3-3.9' },
  { id: 'lighting', label: 'Lighting', icon: ICON.bulb },
  { id: 'air', label: 'Air quality', icon: ICON.wind },
] as const;
