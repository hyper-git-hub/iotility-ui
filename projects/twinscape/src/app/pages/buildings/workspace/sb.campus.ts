import { SiteGroup, siteGroups } from '../../../shared/locations/site-groups';
import type { Camera, CameraScene } from './sb.cameras';
import { Device, DeviceType } from './sb.model';
import { FloorMapArea, FloorMapGate, FloorPoint, FloorRect } from '../../../shared/ui/floor-map/floor-map.model';

/** A building's place on its campus. */
export interface CampusBuilding {
  readonly slug: string;
  /** Code painted on the roof, e.g. "ENG". */
  readonly code: string;
  readonly outline: FloorRect;
}

/** A device on the campus grounds, outside every building. It becomes a store device like any indoor one. */
export interface CampusDevice {
  readonly id: string;
  readonly name: string;
  readonly type: DeviceType;
  readonly at: FloorPoint;
  /** The part of the grounds it covers, shown where an indoor device shows its room. */
  readonly zone: string;
  readonly online?: boolean;
  readonly on?: boolean;
  readonly level?: number;
  readonly reading?: number;
  readonly unit?: string;
  /** Outdoor cameras also stream video; this is what the feed shows. */
  readonly scene?: CameraScene;
}

/** A walled site holding several buildings: a university, hospital compound, business park… */
export interface Campus {
  readonly id: string;
  readonly name: string;
  readonly extent: FloorRect;
  readonly boundary: readonly FloorPoint[];
  readonly gates: readonly FloorMapGate[];
  readonly areas: readonly FloorMapArea[];
  readonly buildings: readonly CampusBuilding[];
  readonly devices: readonly CampusDevice[];
}

export const CAMPUSES: readonly Campus[] = [
  {
    id: 'crescent-university',
    name: 'Crescent University',
    extent: { x: 0, y: 0, w: 2400, h: 1500 },
    boundary: [{ x: 40, y: 40 }, { x: 2360, y: 40 }, { x: 2360, y: 1460 }, { x: 220, y: 1460 }, { x: 40, y: 1280 }],
    gates: [
      { x: 1182, y: 1460, label: 'Main Gate' },
      { x: 2360, y: 672, label: 'East Gate' },
    ],
    areas: [
      { id: 'avenue', kind: 'road', outline: { x: 40, y: 640, w: 2320, h: 64 }, name: 'University Avenue' },
      { id: 'gate-road', kind: 'road', outline: { x: 1150, y: 704, w: 64, h: 756 } },
      { id: 'plaza', kind: 'plaza', outline: { x: 940, y: 548, w: 560, h: 72 }, name: 'Library Plaza' },
      { id: 'lawn', kind: 'lawn', outline: { x: 160, y: 760, w: 920, h: 380 }, name: 'Central Lawn' },
      { id: 'pond', kind: 'water', outline: [{ x: 720, y: 900 }, { x: 900, y: 880 }, { x: 960, y: 960 }, { x: 880, y: 1040 }, { x: 740, y: 1020 }] },
      { id: 'grove', kind: 'trees', outline: [{ x: 160, y: 1180 }, { x: 1080, y: 1180 }, { x: 1080, y: 1420 }, { x: 240, y: 1420 }, { x: 160, y: 1340 }] },
      { id: 'parking', kind: 'parking', outline: { x: 1280, y: 1240, w: 420, h: 180 }, name: 'Parking' },
      { id: 'hostel-walk', kind: 'path', outline: { x: 1620, y: 704, w: 40, h: 116 } },
      { id: 'sports', kind: 'sports', outline: { x: 1760, y: 1220, w: 540, h: 200 }, name: 'Sports Ground' },
    ],
    buildings: [
      { slug: 'crescent-admin', code: 'ADM', outline: { x: 200, y: 200, w: 560, h: 340 } },
      { slug: 'crescent-library', code: 'LIB', outline: { x: 960, y: 200, w: 520, h: 320 } },
      { slug: 'crescent-engineering', code: 'ENG', outline: { x: 1660, y: 180, w: 620, h: 380 } },
      { slug: 'crescent-hostel', code: 'HOS', outline: { x: 1660, y: 820, w: 600, h: 340 } },
    ],
    devices: [
      { id: 'cu-cam-main-gate', name: 'Main Gate camera', type: 'occupancy-camera', at: { x: 1240, y: 1420 }, zone: 'Main Gate', reading: 34, unit: 'people', scene: 'exterior' },
      { id: 'cu-cam-east-gate', name: 'East Gate camera', type: 'occupancy-camera', at: { x: 2310, y: 620 }, zone: 'East Gate', reading: 9, unit: 'people', scene: 'exterior' },
      { id: 'cu-cam-parking', name: 'Parking camera', type: 'occupancy-camera', at: { x: 1700, y: 1260 }, zone: 'Parking', reading: 6, unit: 'people', scene: 'parking' },
      { id: 'cu-cam-plaza', name: 'Library Plaza camera', type: 'occupancy-camera', at: { x: 1500, y: 584 }, zone: 'Library Plaza', reading: 27, unit: 'people', scene: 'exterior' },
      { id: 'cu-cam-sports', name: 'Sports Ground camera', type: 'occupancy-camera', at: { x: 2300, y: 1200 }, zone: 'Sports Ground', online: false, scene: 'exterior' },
      { id: 'cu-gate-counter', name: 'Main Gate people counter', type: 'occupancy-sensor', at: { x: 1120, y: 1420 }, zone: 'Main Gate', reading: 412, unit: 'people' },
      { id: 'cu-parking-counter', name: 'Parking bay counter', type: 'occupancy-sensor', at: { x: 1280, y: 1300 }, zone: 'Parking', reading: 86, unit: 'cars' },
      { id: 'cu-light-1', name: 'Avenue light 1', type: 'light', at: { x: 320, y: 672 }, zone: 'University Avenue', on: true, level: 80 },
      { id: 'cu-light-2', name: 'Avenue light 2', type: 'light', at: { x: 760, y: 672 }, zone: 'University Avenue', on: true, level: 80 },
      { id: 'cu-light-3', name: 'Avenue light 3', type: 'light', at: { x: 1360, y: 672 }, zone: 'University Avenue', on: true, level: 80 },
      { id: 'cu-light-4', name: 'Avenue light 4', type: 'light', at: { x: 1580, y: 672 }, zone: 'University Avenue', online: false },
      { id: 'cu-light-5', name: 'Gate road light', type: 'light', at: { x: 1182, y: 1080 }, zone: 'Gate road', on: true, level: 60 },
      { id: 'cu-weather', name: 'Weather station', type: 'air-quality', at: { x: 300, y: 860 }, zone: 'Central Lawn', reading: 42, unit: 'AQI' },
      { id: 'cu-irrigation', name: 'Irrigation meter', type: 'water-meter', at: { x: 1020, y: 1100 }, zone: 'Central Lawn', reading: 18, unit: 'm³' },
      { id: 'cu-substation', name: 'Campus substation', type: 'electricity-meter', at: { x: 1740, y: 1400 }, zone: 'Sports Ground', reading: 2400, unit: 'kWh' },
      { id: 'cu-pond-meter', name: 'Pond top-up meter', type: 'water-meter', at: { x: 830, y: 1010 }, zone: 'Central Lawn', reading: 3, unit: 'm³' },
    ],
  },
];

/** The campus a building stands on, if any. */
export function campusOf(slug: string): Campus | undefined {
  return CAMPUSES.find((campus) => campus.buildings.some((building) => building.slug === slug));
}

/** Buildings grouped by the campus they stand on, in portfolio order. */
export function campusGroups(sites: readonly { readonly slug: string; readonly name: string }[]): SiteGroup<Campus>[] {
  return siteGroups(sites, (site) => site.slug, (site) => site.name, (site) => campusOf(site.slug));
}

/** The campus grounds act as the campus's one floor, so outdoor devices sit where indoor ones do. */
export function groundsFloorId(campus: Campus): string {
  return `${campus.id}:grounds`;
}

/** Outdoor devices as store devices: the campus stands in for the building, its grounds for the floor. */
export function campusDevicesFor(campus: Campus, now: number): Device[] {
  return campus.devices.map((device) => ({
    id: device.id,
    name: device.name,
    type: device.type,
    vendor: device.type === 'light' ? 'Signify' : device.type === 'occupancy-camera' ? 'Axis' : 'Schneider Electric',
    buildingSlug: campus.id,
    floorId: groundsFloorId(campus),
    roomId: null,
    position: device.at,
    groupIds: [],
    connectivity: device.online === false ? 'offline' : 'online',
    state: device.type === 'light' ? { on: !!device.on, level: device.on ? (device.level ?? 80) : 0 } : { reading: device.reading, unit: device.unit },
    updatedAt: now,
    control: device.type === 'light' ? 'dimmer' : null,
  }));
}

/** The video side of each outdoor camera, so its map pin opens a live feed like an indoor one. */
export function campusCamerasFor(campus: Campus, now: number): Camera[] {
  return campus.devices
    .filter((device) => device.scene)
    .map((device, index) => ({
      id: `CU-CAM-${String(index + 1).padStart(3, '0')}`,
      name: device.name,
      buildingSlug: campus.id,
      floorId: groundsFloorId(campus),
      roomId: null,
      deviceId: device.id,
      zone: device.zone,
      kind: 'security',
      scene: device.scene ?? 'exterior',
      model: 'Axis Q1798-LE',
      resolution: '4K',
      fps: 25,
      ptz: false,
      status: device.online === false ? 'offline' : 'live',
      recording: true,
      retentionDays: 90,
      lastFrameAt: device.online === false ? now - 2 * 3_600_000 : now,
      features: ['Motion detection', 'Line crossing'],
    }));
}

/** Each outdoor device's zone by id, for the map's popup. */
export function campusZones(campus: Campus): ReadonlyMap<string, string> {
  return new Map(campus.devices.map((device) => [device.id, device.zone]));
}
