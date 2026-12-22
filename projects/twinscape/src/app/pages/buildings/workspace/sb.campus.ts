import { FloorMapArea, FloorMapGate, FloorPoint, FloorRect } from '../../../shared/ui/floor-map/floor-map.model';

/** A building's place on its campus. */
export interface CampusBuilding {
  readonly slug: string;
  /** Code painted on the roof, e.g. "ENG". */
  readonly code: string;
  readonly outline: FloorRect;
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
  },
];

/** The campus a building stands on, if any. */
export function campusOf(slug: string): Campus | undefined {
  return CAMPUSES.find((campus) => campus.buildings.some((building) => building.slug === slug));
}

/** A top-level location: a building standing alone, or a campus with the buildings inside it. */
export interface SiteGroup {
  /** The building's slug when it stands alone, otherwise the campus id. */
  readonly id: string;
  readonly name: string;
  readonly campus: Campus | null;
  /** Its buildings in portfolio order; one for a standalone building. */
  readonly slugs: readonly string[];
}

/** Groups buildings by the site they stand on, keeping the portfolio's order. */
export function siteGroups(sites: readonly { readonly slug: string; readonly name: string }[]): SiteGroup[] {
  const groups: SiteGroup[] = [];
  const byCampus = new Map<string, string[]>();
  for (const site of sites) {
    const campus = campusOf(site.slug);
    if (!campus) {
      groups.push({ id: site.slug, name: site.name, campus: null, slugs: [site.slug] });
      continue;
    }
    const slugs = byCampus.get(campus.id);
    if (slugs) {
      slugs.push(site.slug);
      continue;
    }
    const first = [site.slug];
    byCampus.set(campus.id, first);
    groups.push({ id: campus.id, name: campus.name, campus, slugs: first });
  }
  return groups;
}
