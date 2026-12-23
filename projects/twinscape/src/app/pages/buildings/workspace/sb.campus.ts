import { SiteGroup, siteGroups } from '../../../shared/locations/site-groups';
import type { Camera, CameraScene } from './sb.cameras';
import { Device, DeviceType, Floor, Room, RoomKind } from './sb.model';
import { FloorPlan, PlanIssue, PlannedRoom, fromOutline, roomAt, roomPolygon, roomsOverlap } from './sb.plans';
import { FloorMapArea, FloorMapAreaKind, FloorMapGate, FloorMapSite, FloorPoint, FloorRect } from '../../../shared/ui/floor-map/floor-map.model';

/** A building's place on its campus, as first laid out; the published grounds plan moves it from there. */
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
  readonly online?: boolean;
  readonly on?: boolean;
  readonly level?: number;
  readonly reading?: number;
  readonly unit?: string;
  /** Outdoor cameras also stream video; this is what the feed shows. */
  readonly scene?: CameraScene;
}

/** An outdoor area as first laid out; every area has a name, so it can be listed and edited. */
export interface CampusArea extends FloorMapArea {
  readonly name: string;
}

/**
 * A walled site holding several buildings: a university, hospital compound, business park… These are
 * the seed grounds in campus units; once loaded, the grounds are a plan like any floor (see `groundsFloor`).
 */
export interface Campus {
  readonly id: string;
  readonly name: string;
  readonly extent: FloorRect;
  readonly boundary: readonly FloorPoint[];
  readonly gates: readonly FloorMapGate[];
  readonly areas: readonly CampusArea[];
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
      { id: 'gate-road', kind: 'road', outline: { x: 1150, y: 704, w: 64, h: 756 }, name: 'Gate road' },
      { id: 'plaza', kind: 'plaza', outline: { x: 940, y: 548, w: 560, h: 72 }, name: 'Library Plaza' },
      { id: 'lawn', kind: 'lawn', outline: { x: 160, y: 760, w: 920, h: 380 }, name: 'Central Lawn' },
      { id: 'pond', kind: 'water', name: 'Pond', outline: [{ x: 720, y: 900 }, { x: 900, y: 880 }, { x: 960, y: 960 }, { x: 880, y: 1040 }, { x: 740, y: 1020 }] },
      { id: 'grove', kind: 'trees', name: 'Grove', outline: [{ x: 160, y: 1180 }, { x: 1080, y: 1180 }, { x: 1080, y: 1420 }, { x: 240, y: 1420 }, { x: 160, y: 1340 }] },
      { id: 'parking', kind: 'parking', outline: { x: 1280, y: 1240, w: 420, h: 180 }, name: 'Parking' },
      { id: 'hostel-walk', kind: 'path', outline: { x: 1620, y: 704, w: 40, h: 116 }, name: 'Hostel walk' },
      { id: 'sports', kind: 'sports', outline: { x: 1760, y: 1220, w: 540, h: 200 }, name: 'Sports Ground' },
    ],
    buildings: [
      { slug: 'crescent-admin', code: 'ADM', outline: { x: 200, y: 200, w: 560, h: 340 } },
      { slug: 'crescent-library', code: 'LIB', outline: { x: 960, y: 200, w: 520, h: 320 } },
      { slug: 'crescent-engineering', code: 'ENG', outline: { x: 1660, y: 180, w: 620, h: 380 } },
      { slug: 'crescent-hostel', code: 'HOS', outline: { x: 1660, y: 820, w: 600, h: 340 } },
    ],
    devices: [
      { id: 'cu-cam-main-gate', name: 'Main Gate camera', type: 'occupancy-camera', at: { x: 1240, y: 1420 }, reading: 34, unit: 'people', scene: 'exterior' },
      { id: 'cu-cam-east-gate', name: 'East Gate camera', type: 'occupancy-camera', at: { x: 2310, y: 620 }, reading: 9, unit: 'people', scene: 'exterior' },
      { id: 'cu-cam-parking', name: 'Parking camera', type: 'occupancy-camera', at: { x: 1700, y: 1260 }, reading: 6, unit: 'people', scene: 'parking' },
      { id: 'cu-cam-plaza', name: 'Library Plaza camera', type: 'occupancy-camera', at: { x: 1500, y: 584 }, reading: 27, unit: 'people', scene: 'exterior' },
      { id: 'cu-cam-sports', name: 'Sports Ground camera', type: 'occupancy-camera', at: { x: 2300, y: 1200 }, online: false, scene: 'exterior' },
      { id: 'cu-gate-counter', name: 'Main Gate people counter', type: 'occupancy-sensor', at: { x: 1120, y: 1420 }, reading: 412, unit: 'people' },
      { id: 'cu-parking-counter', name: 'Parking bay counter', type: 'occupancy-sensor', at: { x: 1280, y: 1300 }, reading: 86, unit: 'cars' },
      { id: 'cu-light-1', name: 'Avenue light 1', type: 'light', at: { x: 320, y: 672 }, on: true, level: 80 },
      { id: 'cu-light-2', name: 'Avenue light 2', type: 'light', at: { x: 760, y: 672 }, on: true, level: 80 },
      { id: 'cu-light-3', name: 'Avenue light 3', type: 'light', at: { x: 1360, y: 672 }, on: true, level: 80 },
      { id: 'cu-light-4', name: 'Avenue light 4', type: 'light', at: { x: 1580, y: 672 }, online: false },
      { id: 'cu-light-5', name: 'Gate road light', type: 'light', at: { x: 1182, y: 1080 }, on: true, level: 60 },
      { id: 'cu-weather', name: 'Weather station', type: 'air-quality', at: { x: 300, y: 860 }, reading: 42, unit: 'AQI' },
      { id: 'cu-irrigation', name: 'Irrigation meter', type: 'water-meter', at: { x: 1020, y: 1100 }, reading: 18, unit: 'm³' },
      { id: 'cu-substation', name: 'Campus substation', type: 'electricity-meter', at: { x: 1740, y: 1400 }, reading: 2400, unit: 'kWh' },
      { id: 'cu-pond-meter', name: 'Pond top-up meter', type: 'water-meter', at: { x: 830, y: 1010 }, reading: 3, unit: 'm³' },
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

/** Campus units per plan unit: the grounds are edited in the same 1000 × 560 box as a floor. */
const GROUNDS_SCALE = 2.7;
/** A footprint about 200 plan units across holds a 50 m floor plate, so the grounds run about 4 units to the metre. */
export const GROUNDS_UNITS_PER_METRE = 4;
/** A gate is drawn as a small box on the wall, this many plan units across. */
const GATE = { w: 24, h: 16 };
const AREA_KINDS: ReadonlySet<RoomKind> = new Set<FloorMapAreaKind>(['lawn', 'road', 'path', 'parking', 'sports', 'plaza', 'water', 'trees']);

/** Names lie flat, so only wide areas carry one; ponds, groves and footpaths are clear without. */
const UNLABELLED: ReadonlySet<RoomKind> = new Set<RoomKind>(['path', 'water', 'trees']);
const labelled = (room: PlannedRoom) => !UNLABELLED.has(room.kind) && room.shape.w >= room.shape.h;

const toPlan = (point: FloorPoint): FloorPoint => ({ x: Math.round(point.x / GROUNDS_SCALE), y: Math.round(point.y / GROUNDS_SCALE) });
const toCampus = (point: FloorPoint): FloorPoint => ({ x: point.x * GROUNDS_SCALE, y: point.y * GROUNDS_SCALE });
const rectPoints = ({ x, y, w, h }: FloorRect): FloorPoint[] => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];

/** The campus grounds are the campus's one floor, so the editor, store and map treat them like any other. */
export function groundsFloor(campus: Campus): Floor {
  return { id: `${campus.id}:grounds`, buildingSlug: campus.id, label: 'Grounds', short: 'Grounds', level: 0 };
}

export function campusById(id: string): Campus | undefined {
  return CAMPUSES.find((campus) => campus.id === id);
}

/** The campus whose grounds a floor ID names, if it does. */
export function campusOfGrounds(floorId: string): Campus | undefined {
  return CAMPUSES.find((campus) => groundsFloor(campus).id === floorId);
}

const footprintPrefix = (campus: Campus) => `${groundsFloor(campus).id}:building:`;

/** The building a footprint on the grounds plan stands for. */
export function footprintSlug(campus: Campus, roomId: string): string | undefined {
  const prefix = footprintPrefix(campus);
  return roomId.startsWith(prefix) ? roomId.slice(prefix.length) : undefined;
}

/** The grounds as first laid out, as a plan: boundary, footprints, gates and areas, in plan units. */
function seedGroundsPlan(campus: Campus): FloorPlan {
  const floorId = groundsFloor(campus).id;
  const shape = (points: readonly FloorPoint[], polygon: boolean) => fromOutline(points.map(toPlan), polygon);
  const room = (id: string, name: string, kind: RoomKind, outline: Pick<PlannedRoom, 'shape' | 'corners'>): PlannedRoom => ({ id, name, kind, capacity: 0, ...outline });
  const rooms: PlannedRoom[] = [
    room(`${floorId}:site`, campus.name, 'site', shape(campus.boundary, true)),
    ...campus.areas.map((area) => room(`${floorId}:${area.id}`, area.name, area.kind, shape(Array.isArray(area.outline) ? area.outline : rectPoints(area.outline as FloorRect), Array.isArray(area.outline)))),
    ...campus.buildings.map((building) => room(footprintPrefix(campus) + building.slug, building.code, 'building', shape(rectPoints(building.outline), false))),
    ...campus.gates.map((gate, index) => {
      const at = toPlan(gate);
      return room(`${floorId}:gate-${index + 1}`, gate.label, 'gate', { shape: { x: at.x - GATE.w / 2, y: at.y - GATE.h / 2, ...GATE } });
    }),
  ];
  const devices = campus.devices.map((device) => {
    const position = toPlan(device.at);
    return { id: device.id, name: device.name, type: device.type, roomId: null, position };
  });
  const plan = { rooms, devices };
  return { rooms, devices: devices.map((device) => ({ ...device, roomId: roomAt(plan, device.position)?.id ?? null })) };
}

/** The grounds' outdoor areas, footprints and gates as store rooms, which nobody counts. */
export function campusRoomsFor(campus: Campus, now: number): Room[] {
  const floorId = groundsFloor(campus).id;
  return seedGroundsPlan(campus).rooms.map((room) => ({
    ...room,
    buildingSlug: campus.id,
    floorId,
    source: 'none',
    automation: false,
    people: null,
    countStatus: 'unavailable',
    countUpdatedAt: now,
    temperature: 30,
    humidity: 40,
    co2: 420,
    vacantSince: null,
  }));
}

/** Outdoor devices as store devices: the campus stands in for the building, its grounds for the floor. */
export function campusDevicesFor(campus: Campus, now: number): Device[] {
  const placed = new Map(seedGroundsPlan(campus).devices.map((device) => [device.id, device]));
  return campus.devices.map((device) => ({
    id: device.id,
    name: device.name,
    type: device.type,
    vendor: device.type === 'light' ? 'Signify' : device.type === 'occupancy-camera' ? 'Axis' : 'Schneider Electric',
    buildingSlug: campus.id,
    floorId: groundsFloor(campus).id,
    roomId: placed.get(device.id)?.roomId ?? null,
    position: placed.get(device.id)?.position,
    groupIds: [],
    connectivity: device.online === false ? 'offline' : 'online',
    state: device.type === 'light' ? { on: !!device.on, level: device.on ? (device.level ?? 80) : 0 } : { reading: device.reading, unit: device.unit },
    updatedAt: now,
    control: device.type === 'light' ? 'dimmer' : null,
  }));
}

/** The video side of an outdoor camera, so its pin opens a live feed like an indoor one. */
export function groundsCamera(campus: Campus, device: Pick<Device, 'id' | 'name' | 'connectivity'>, zone: string, id: string, now: number, scene: CameraScene = 'exterior'): Camera {
  const live = device.connectivity === 'online';
  return {
    id,
    name: device.name,
    buildingSlug: campus.id,
    floorId: groundsFloor(campus).id,
    // Grounds areas are not rooms people open on the map, so the camera hangs on the campus itself.
    roomId: null,
    deviceId: device.id,
    zone,
    kind: 'security',
    scene,
    model: 'Axis Q1798-LE',
    resolution: '4K',
    fps: 25,
    ptz: false,
    status: live ? 'live' : 'offline',
    recording: true,
    retentionDays: 90,
    lastFrameAt: live ? now : now - 2 * 3_600_000,
    features: ['Motion detection', 'Line crossing'],
  };
}

/** Seed cameras for the outdoor cameras that stream video. */
export function campusCamerasFor(campus: Campus, now: number): Camera[] {
  const plan = seedGroundsPlan(campus);
  const devices = campusDevicesFor(campus, now);
  return campus.devices.flatMap((seed, index) => {
    const device = devices[index];
    return seed.scene ? [groundsCamera(campus, device, groundsZone(plan.rooms, device.roomId) ?? campus.name, `CU-CAM-${String(index + 1).padStart(3, '0')}`, now, seed.scene)] : [];
  });
}

/** The named part of the grounds a device stands in, never the site as a whole. */
export function groundsZone(rooms: readonly PlannedRoom[], roomId: string | null): string | undefined {
  const room = rooms.find((entry) => entry.id === roomId);
  return room && room.kind !== 'site' ? room.name : undefined;
}

/** A grounds plan as the map's site plan, in campus units; `active` is the building whose floor is open. */
export function groundsToSite(campus: Campus, plan: FloorPlan, active: string | null): Omit<FloorMapSite, 'buildings' | 'devices'> & { readonly footprints: readonly { readonly slug: string; readonly outline: FloorRect; readonly code: string }[] } {
  const outline = (room: PlannedRoom) => roomPolygon(room).map(toCampus);
  const site = plan.rooms.find((room) => room.kind === 'site');
  return {
    id: campus.id,
    name: campus.name,
    extent: campus.extent,
    boundary: site ? outline(site) : rectPoints(campus.extent),
    gates: plan.rooms.filter((room) => room.kind === 'gate').map((room) => ({ ...toCampus({ x: room.shape.x + room.shape.w / 2, y: room.shape.y + room.shape.h / 2 }), label: room.name })),
    areas: plan.rooms.filter((room) => AREA_KINDS.has(room.kind)).map((room) => ({ id: room.id, kind: room.kind as FloorMapAreaKind, outline: outline(room), name: labelled(room) ? room.name : undefined })),
    footprints: plan.rooms.flatMap((room) => {
      const slug = room.kind === 'building' ? footprintSlug(campus, room.id) : undefined;
      if (!slug) return [];
      const [from, to] = [toCampus(room.shape), toCampus({ x: room.shape.x + room.shape.w, y: room.shape.y + room.shape.h })];
      return [{ slug, code: campus.buildings.find((building) => building.slug === slug)?.code ?? room.name, outline: { x: from.x, y: from.y, w: to.x - from.x, h: to.y - from.y } }];
    }),
    activeBuildingId: active,
  };
}

/** A device's place on the grounds in campus units, for the map. */
export const groundsPosition = (position: FloorPoint | undefined): FloorPoint | undefined => (position ? toCampus(position) : undefined);

/** Grounds-only checks: every campus building keeps a footprint, footprints don't overlap, and there is one boundary. */
export function checkGrounds(campus: Campus, plan: FloorPlan): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const footprints = plan.rooms.filter((room) => room.kind === 'building');
  const sites = plan.rooms.filter((room) => room.kind === 'site');
  if (sites.length !== 1) issues.push({ level: 'error', text: sites.length ? 'Keep one site boundary' : 'Draw the site boundary' });
  for (const building of campus.buildings) {
    if (!footprints.some((room) => footprintSlug(campus, room.id) === building.slug)) issues.push({ level: 'error', text: `${building.code} needs its footprint back (undo to restore it)` });
  }
  footprints.forEach((room, index) => {
    for (const other of footprints.slice(index + 1)) {
      if (roomsOverlap(room, other)) issues.push({ level: 'error', text: `${room.name} and ${other.name} overlap`, roomIds: [room.id, other.id] });
    }
  });
  return issues;
}
