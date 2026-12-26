import { Device, Floor, Room, RoomKind } from './sb.model';
import { BuildingSite, dayCurve, localHour, seeded, siteCode } from './sb.seed';

/**
 * CCTV for the Buildings workspace: the security cameras every site has (entrances, lift lobbies,
 * car park, loading bay, roof) plus the occupancy-analytics cameras that already count people in
 * open-plan areas and lobbies. Analytics cameras mirror their device's connectivity, so the camera
 * wall, the Devices page and the map always agree about which feed is down.
 */

export type CameraKind = 'security' | 'analytics';
/** What the camera looks at; the demo feed draws a matching scene. */
export type CameraScene = 'lobby' | 'corridor' | 'lift' | 'office' | 'parking' | 'exterior' | 'stairs' | 'loading' | 'roof' | 'server';
export type CameraStatus = 'live' | 'offline';

export interface Camera {
  /** "NMT-CAM-012". */
  readonly id: string;
  readonly name: string;
  readonly buildingSlug: string;
  readonly floorId: string;
  readonly roomId: string | null;
  /** The occupancy device this camera is (analytics cameras only). */
  readonly deviceId: string | null;
  /** Where on the floor, e.g. "North façade" or "People counting". */
  readonly zone: string;
  readonly kind: CameraKind;
  readonly scene: CameraScene;
  readonly model: string;
  readonly resolution: string;
  readonly fps: number;
  readonly ptz: boolean;
  readonly status: CameraStatus;
  /** Continuous recording to the NVR. Analytics cameras only report counts, for privacy. */
  readonly recording: boolean;
  readonly retentionDays: number;
  /** Last frame received; for a live camera, "now". */
  readonly lastFrameAt: number;
  readonly features: readonly string[];
}

export type CameraEventKind = 'motion' | 'line' | 'loiter' | 'count' | 'tamper' | 'offline';

export interface CameraEvent {
  readonly at: number;
  readonly kind: CameraEventKind;
  readonly label: string;
}

export const SCENE_LABEL: Record<CameraScene, string> = {
  lobby: 'Lobby',
  corridor: 'Corridor',
  lift: 'Lift lobby',
  office: 'Open plan',
  parking: 'Car park',
  exterior: 'Exterior',
  stairs: 'Stairwell',
  loading: 'Loading bay',
  roof: 'Roof',
  server: 'Server room',
};

const MIN = 60_000;
const HOUR = 60 * MIN;

interface ModelSpec {
  readonly name: string;
  readonly resolution: string;
  readonly fps: number;
  readonly ptz: boolean;
}

/** Each site buys from its own camera vendor, as the portfolio's integration list shows. */
const MODELS: Record<string, { fixed: readonly ModelSpec[]; ptz: ModelSpec; analytics: ModelSpec }> = {
  'nakheel-a': {
    fixed: [
      { name: 'Hikvision DS-2CD2387G2-LU', resolution: '3840 × 2160', fps: 20, ptz: false },
      { name: 'Hikvision DS-2CD2347G2-L', resolution: '2688 × 1520', fps: 25, ptz: false },
      { name: 'Axis P3265-LVE', resolution: '1920 × 1080', fps: 25, ptz: false },
    ],
    ptz: { name: 'Hikvision DS-2DE4425IW-DE', resolution: '2560 × 1440', fps: 25, ptz: true },
    analytics: { name: 'Hikvision DeepinView iDS-2CD7A46G0', resolution: '2688 × 1520', fps: 15, ptz: false },
  },
  'retaj-al-rayyan': {
    fixed: [
      { name: 'Dahua IPC-HDW5842H-ASE', resolution: '3840 × 2160', fps: 20, ptz: false },
      { name: 'Dahua IPC-HFW3449T1-AS', resolution: '2688 × 1520', fps: 25, ptz: false },
    ],
    ptz: { name: 'Dahua SD5A445XA-HNR', resolution: '2560 × 1440', fps: 25, ptz: true },
    analytics: { name: 'Dahua IPC-HDBW7442H-Z4FR', resolution: '2688 × 1520', fps: 15, ptz: false },
  },
};

const SECURITY_FEATURES: Partial<Record<CameraScene, readonly string[]>> = {
  exterior: ['Line crossing', 'Vehicle detection', 'Intrusion'],
  lobby: ['Motion detection', 'Loitering'],
  lift: ['Motion detection'],
  corridor: ['Motion detection'],
  parking: ['Vehicle detection', 'Motion detection'],
  loading: ['Line crossing', 'Intrusion'],
  stairs: ['Motion detection', 'Door left open'],
  roof: ['Intrusion'],
  server: ['Intrusion', 'Tamper detection'],
};

/** A people-counting camera is the occupancy device itself, so both share one connection. */
export function analyticsCamera(id: string, floor: Floor, room: Room, device: Device, now: number): Camera {
  const model = (MODELS[floor.buildingSlug] ?? MODELS['nakheel-a']).analytics;
  const online = device.connectivity === 'online';
  return {
    id,
    name: `${floor.short} ${room.name}`,
    buildingSlug: floor.buildingSlug,
    floorId: floor.id,
    roomId: room.id,
    deviceId: device.id,
    zone: 'People counting',
    kind: 'analytics',
    scene: room.kind === 'lobby' ? 'lobby' : 'office',
    model: model.name,
    resolution: model.resolution,
    fps: model.fps,
    ptz: false,
    status: online ? 'live' : 'offline',
    recording: false,
    retentionDays: 0,
    lastFrameAt: online ? now : device.updatedAt,
    features: ['People counting', 'Privacy masking'],
  };
}

export function camerasFor(site: BuildingSite, floors: readonly Floor[], rooms: readonly Room[], devices: readonly Device[], now: number): Camera[] {
  const rand = seeded(`cameras:${site.slug}`);
  const prefix = siteCode(site);
  const models = MODELS[site.slug] ?? MODELS['nakheel-a'];
  const cameras: Camera[] = [];
  let serial = 1;
  const nextId = () => `${prefix}-CAM-${String(serial++).padStart(3, '0')}`;
  const roomAt = (floor: Floor, kind: RoomKind) => rooms.find((room) => room.floorId === floor.id && room.kind === kind)?.id ?? null;

  const security = (floor: Floor, name: string, zone: string, scene: CameraScene, options: { ptz?: boolean; roomKind?: RoomKind } = {}) => {
    const spec = options.ptz ? models.ptz : models.fixed[Math.floor(rand() * models.fixed.length)];
    const offline = rand() < 0.045;
    cameras.push({
      id: nextId(),
      name,
      buildingSlug: site.slug,
      floorId: floor.id,
      roomId: options.roomKind ? roomAt(floor, options.roomKind) : null,
      deviceId: null,
      zone,
      kind: 'security',
      scene,
      model: spec.name,
      resolution: spec.resolution,
      fps: spec.fps,
      ptz: spec.ptz,
      status: offline ? 'offline' : 'live',
      recording: rand() > 0.03,
      retentionDays: scene === 'exterior' || scene === 'lobby' || scene === 'server' ? 90 : 30,
      lastFrameAt: offline ? now - (1 + Math.round(rand() * 26)) * HOUR - Math.round(rand() * 50) * MIN : now,
      features: SECURITY_FEATURES[scene] ?? ['Motion detection'],
    });
  };

  const ground = floors[0];
  const top = floors[floors.length - 1];
  security(ground, 'Main Entrance', 'North façade', 'exterior', { ptz: true });
  security(ground, 'Drop-off Driveway', 'North forecourt', 'exterior');
  security(ground, 'Main Lobby', 'Lobby · east', 'lobby', { roomKind: 'lobby' });
  security(ground, 'Reception Desk', 'Lobby · west', 'lobby', { roomKind: 'lobby' });
  security(ground, 'Lift Lobby', 'Core', 'lift');
  security(ground, 'Loading Bay', 'Service yard', 'loading', { ptz: true });
  security(ground, 'Car Park Ramp', 'Basement access', 'parking');
  security(ground, 'Car Park P1 · North', 'Basement P1', 'parking');
  security(ground, 'Car Park P1 · South', 'Basement P1', 'parking');
  security(ground, 'Perimeter East', 'Site boundary', 'exterior');
  security(ground, 'Perimeter West', 'Site boundary', 'exterior');

  for (const floor of floors.slice(1)) {
    security(floor, `${floor.short} Lift Lobby`, 'Core', 'lift');
    if (floor.level % 5 === 0) security(floor, `${floor.short} Stairwell A`, 'Fire stair', 'stairs');
    if (floor.level % 10 === 2) security(floor, `${floor.short} Server Room`, 'Comms room', 'server', { roomKind: 'server' });
    if (floor.level % 3 === 1) security(floor, `${floor.short} East Corridor`, 'Corridor', 'corridor', { roomKind: 'corridor' });
  }
  security(top, 'Roof Plant Deck', 'Roof', 'roof', { ptz: true });
  security(top, 'Roof Access Door', 'Roof', 'stairs');

  // Analytics cameras are the occupancy devices; they share the device's ID and connectivity.
  for (const device of devices) {
    if (device.type !== 'occupancy-camera') continue;
    const room = rooms.find((entry) => entry.id === device.roomId);
    const floor = floors.find((entry) => entry.id === device.floorId);
    if (!room || !floor) continue;
    cameras.push(analyticsCamera(nextId(), floor, room, device, now));
  }
  return cameras;
}

/** People a security camera would see at this local hour; analytics cameras use the room's count. */
export function sceneCrowd(camera: Camera, timeZone: string, at: number): number {
  const base: Record<CameraScene, number> = { lobby: 7, corridor: 2, lift: 3, office: 6, parking: 2, exterior: 6, stairs: 1, loading: 2, roof: 1, server: 1 };
  const hour = localHour(timeZone, at);
  const rand = seeded(`${camera.id}:${Math.floor(at / HOUR)}`);
  const busy = camera.scene === 'roof' || camera.scene === 'server' ? 0.4 : dayCurve(hour);
  return Math.max(0, Math.round(base[camera.scene] * busy * (0.6 + rand() * 0.8)));
}

/** A deterministic event history for the last 24 hours (newest first), as the NVR would keep it. */
export function cameraEvents(camera: Camera, timeZone: string, now: number): CameraEvent[] {
  const events: CameraEvent[] = [];
  const hourNow = Math.floor(now / HOUR);
  for (let back = 0; back < 24; back++) {
    const hour = hourNow - back;
    const rand = seeded(`${camera.id}:events:${hour}`);
    const busy = dayCurve(localHour(timeZone, hour * HOUR));
    const count = Math.round(busy * 3 * rand() + (rand() < 0.25 ? 1 : 0));
    for (let i = 0; i < count; i++) {
      const at = hour * HOUR + Math.round(rand() * (HOUR - 1));
      if (at > now) continue;
      events.push(eventFor(camera, at, rand()));
    }
  }
  if (camera.status === 'offline') events.push({ at: camera.lastFrameAt, kind: 'offline', label: 'Video signal lost' });
  return events.filter((event) => camera.status === 'live' || event.at <= camera.lastFrameAt || event.kind === 'offline').sort((a, b) => b.at - a.at);
}

function eventFor(camera: Camera, at: number, roll: number): CameraEvent {
  if (camera.kind === 'analytics') {
    return roll < 0.75 ? { at, kind: 'count', label: 'Count changed' } : { at, kind: 'motion', label: 'Motion detected' };
  }
  const features = camera.features;
  if (features.includes('Line crossing') && roll < 0.35) return { at, kind: 'line', label: camera.scene === 'loading' ? 'Line crossed · dock edge' : 'Line crossed · entry' };
  if (features.includes('Loitering') && roll < 0.2) return { at, kind: 'loiter', label: 'Loitering over 2 min' };
  if (roll > 0.985) return { at, kind: 'tamper', label: 'View obstructed briefly' };
  if (features.includes('Vehicle detection') && roll < 0.6) return { at, kind: 'motion', label: 'Vehicle detected' };
  return { at, kind: 'motion', label: 'Motion detected' };
}
