import { PlanRoom } from '../../../shared/ui/floor-plan/floor-plan';
import { SmartBuildingStore } from './sb-store';
import { Alert, MapLayer, Room } from './sb.model';
import { airBand } from './sb.format';

const OCCUPANCY = '#7c3aed';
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

    let fill = OCCUPANCY;
    let intensity = share;
    let value = '';
    if (layer === 'occupancy') {
      fill = share > 1 ? '#d9435f' : OCCUPANCY;
      intensity = Math.min(1, share);
      value = unavailable ? 'Unavailable' : room.source === 'none' ? 'Not counted' : `${room.people} / ${room.capacity}${room.countStatus === 'stale' ? ' · late' : ''}`;
    } else if (layer === 'lighting') {
      fill = LIGHT;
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
      lighting.total ? `Lights ${lit ? `on ${lighting.on}/${lighting.total}` : 'off'}` : 'No lighting control',
    ];

    return {
      id: room.id,
      name: room.name,
      kind: room.kind,
      shape: room.shape,
      fill,
      intensity: layer === 'occupancy' && unavailable ? 0 : intensity,
      value,
      unavailable: layer === 'occupancy' && unavailable,
      stale: room.countStatus === 'stale',
      alert: alerting.has(room.id),
      lit,
      fixtures: room.kind === 'open-plan' ? 2 : lighting.total ? 1 : 0,
      tooltip,
    };
  });
}

export const LAYER_OPTIONS = [
  { id: 'occupancy', label: 'Occupancy', icon: 'M16 19v-1a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v1M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M20 19v-1a4 4 0 0 0-3-3.9' },
  { id: 'lighting', label: 'Lighting', icon: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z' },
  { id: 'air', label: 'Air quality', icon: 'M3 8h11a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h7' },
] as const;
