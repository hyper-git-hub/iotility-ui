import { SiteGroup, siteGroups } from '../../../shared/locations/site-groups';
import { FloorMapArea, FloorMapGate, FloorPoint, FloorRect } from '../../../shared/ui/floor-map/floor-map.model';

/** A building's place on its campus. */
export interface CampusBuilding {
  readonly slug: string;
  /** Code painted on the roof, e.g. "ENG". */
  readonly code: string;
  readonly outline: FloorRect;
}

/** A device on the campus grounds, outside every building: gate cameras, street lights, meters… */
export interface CampusDevice {
  readonly id: string;
  readonly name: string;
  /** Key into the floor map's device types. */
  readonly type: string;
  readonly at: FloorPoint;
  readonly reading?: string;
  readonly online?: boolean;
  readonly alarm?: boolean;
  readonly on?: boolean;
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
      { id: 'cu-cam-main-gate', name: 'Main Gate camera', type: 'occupancy-camera', at: { x: 1240, y: 1420 }, reading: 'Recording' },
      { id: 'cu-cam-east-gate', name: 'East Gate camera', type: 'occupancy-camera', at: { x: 2310, y: 620 }, reading: 'Recording' },
      { id: 'cu-cam-parking', name: 'Parking camera', type: 'occupancy-camera', at: { x: 1700, y: 1260 }, reading: 'Recording' },
      { id: 'cu-cam-plaza', name: 'Library Plaza camera', type: 'occupancy-camera', at: { x: 1500, y: 584 }, reading: 'Recording' },
      { id: 'cu-cam-sports', name: 'Sports Ground camera', type: 'occupancy-camera', at: { x: 2300, y: 1200 }, online: false },
      { id: 'cu-gate-counter', name: 'Main Gate people counter', type: 'occupancy-sensor', at: { x: 1120, y: 1420 }, reading: '412 in today' },
      { id: 'cu-parking-barrier', name: 'Parking barrier reader', type: 'reader', at: { x: 1280, y: 1300 }, reading: '86 / 120 bays' },
      { id: 'cu-light-1', name: 'Avenue light 1', type: 'light', at: { x: 320, y: 672 }, on: true },
      { id: 'cu-light-2', name: 'Avenue light 2', type: 'light', at: { x: 760, y: 672 }, on: true },
      { id: 'cu-light-3', name: 'Avenue light 3', type: 'light', at: { x: 1360, y: 672 }, on: true },
      { id: 'cu-light-4', name: 'Avenue light 4', type: 'light', at: { x: 1580, y: 672 }, online: false },
      { id: 'cu-light-5', name: 'Gate road light', type: 'light', at: { x: 1182, y: 1080 }, on: true },
      { id: 'cu-weather', name: 'Weather station', type: 'air-quality', at: { x: 300, y: 860 }, reading: '31°C · AQI 42' },
      { id: 'cu-irrigation', name: 'Irrigation meter', type: 'water-meter', at: { x: 1020, y: 1100 }, reading: '18 m³ today' },
      { id: 'cu-substation', name: 'Campus substation', type: 'electricity-meter', at: { x: 1740, y: 1400 }, reading: '2.4 MWh today' },
      { id: 'cu-pond-level', name: 'Pond level sensor', type: 'asset', at: { x: 830, y: 1010 }, reading: 'Normal' },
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
