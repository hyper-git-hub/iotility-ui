import { signal } from '@angular/core';

export interface BuildingOccupancy {
  readonly percent: number;
  readonly occupied: number;
  readonly vacant: number;
}

export interface BuildingEsg {
  /** Live provenance note in the card header. */
  readonly note: string;
  readonly carbon: string;
  readonly energy: string;
  readonly score: string;
  readonly scoreTone: 'amber' | 'emerald';
  /** ESG score and the certification's target, out of 100. */
  readonly points: number;
  readonly goal: number;
  readonly target: string;
  readonly water: string;
}

export interface BuildingVendor {
  readonly name: string;
  readonly tone: 'green' | 'amber' | 'gray';
}

export interface BuildingGlanceRow {
  readonly label: string;
  readonly value: string;
}

/** A portfolio entry: portfolio card fields plus everything the details screens need. */
export interface Building {
  readonly slug: string;
  readonly name: string;
  /** Property type badge, e.g. `mixed`. */
  readonly type: string;
  readonly certification: string;
  readonly address: string;
  /** City line shown on the card, e.g. `Dubai, UAE`. */
  readonly location: string;
  /** IANA zone; the building's clock and daily readings follow it. */
  readonly timeZone?: string;
  readonly floors: number;
  /** Card area label, e.g. `49k m²`. */
  readonly areaLabel: string;
  /** Gross floor area in m². */
  readonly area: number;
  readonly occupancy: BuildingOccupancy;
  readonly devicesOnline: number;
  readonly peopleInside: number;
  readonly powerKw: number;
  readonly alerts: number;
  readonly devicesOffline: number;
  readonly esg: BuildingEsg;
  readonly vendors: readonly BuildingVendor[];
  readonly glance: readonly BuildingGlanceRow[];
}

/** The two mock buildings, with the portfolio header numbers derived from them. */
export const BUILDINGS: readonly Building[] = [
  {
    slug: 'nakheel-a',
    name: 'Nakheel Marina Tower A',
    type: 'mixed',
    certification: 'LEED Gold',
    address: 'Marina Promenade, Dubai Marina',
    location: 'Dubai, UAE',
    floors: 35,
    areaLabel: '49k m²',
    area: 48500,
    occupancy: { percent: 83, occupied: 118, vacant: 24 },
    devicesOnline: 1198,
    peopleInside: 847,
    powerKw: 3840,
    alerts: 3,
    devicesOffline: 42,
    esg: {
      note: 'Live · Grid factor UAE 0.45 kg CO₂/kWh',
      carbon: '4,200 kg',
      energy: '185 kWh',
      score: '72/100',
      scoreTone: 'amber',
      points: 72,
      goal: 80,
      target: 'LEED Gold target: 80',
      water: '48,200 L',
    },
    vendors: [
      { name: 'Siemens', tone: 'green' },
      { name: 'Hikvision', tone: 'green' },
      { name: 'Honeywell', tone: 'green' },
      { name: 'Notifier', tone: 'green' },
      { name: 'KONE', tone: 'amber' },
      { name: 'SKIDATA', tone: 'gray' },
    ],
    glance: [
      { label: 'Total floors', value: '35' },
      { label: 'Total units', value: '142' },
      { label: 'Occupied units', value: '118 (83%)' },
      { label: 'Vacant units', value: '24' },
      { label: 'Total area', value: '48,500 m²' },
      { label: 'Active integrations', value: '4 of 6' },
    ],
  },
  {
    slug: 'retaj-al-rayyan',
    name: 'Retaj Al Rayyan Tower',
    type: 'commercial',
    certification: 'GSAS 3-Star',
    address: 'West Bay, Diplomatic District',
    location: 'Doha, Qatar',
    floors: 10,
    areaLabel: '18k m²',
    area: 17600,
    occupancy: { percent: 88, occupied: 42, vacant: 6 },
    devicesOnline: 376,
    peopleInside: 312,
    powerKw: 980,
    alerts: 1,
    devicesOffline: 8,
    esg: {
      note: 'Live · Grid factor Qatar 0.49 kg CO₂/kWh',
      carbon: '980 kg',
      energy: '165 kWh',
      score: '78/100',
      scoreTone: 'emerald',
      points: 78,
      goal: 85,
      target: 'GSAS 4-Star target: 85',
      water: '12,400 L',
    },
    vendors: [
      { name: 'Honeywell', tone: 'green' },
      { name: 'Dahua', tone: 'green' },
      { name: 'HID', tone: 'green' },
      { name: 'Siemens', tone: 'green' },
      { name: 'Designa', tone: 'amber' },
    ],
    glance: [
      { label: 'Total floors', value: '10' },
      { label: 'Total units', value: '48' },
      { label: 'Occupied units', value: '42 (88%)' },
      { label: 'Vacant units', value: '6' },
      { label: 'Total area', value: '17,600 m²' },
      { label: 'Active integrations', value: '3 of 5' },
    ],
  },
];

// ── Add building ────────────────────────────────────────────────────────────────────────────────

/** What the Add building form collects; `createBuilding` fills in the neutral first-run data. */
export interface NewBuildingDraft {
  readonly name: string;
  readonly address: string;
  /** "City, Country" line shown on the card. */
  readonly location: string;
  readonly timeZone: string;
  readonly type: string;
  readonly certification: string;
  readonly floors: number;
  /** Gross floor area in m². */
  readonly area: number;
  readonly units: number;
  readonly occupied: number;
}

/** Buildings added by the operator, persisted so the portfolio and the details screens agree across reloads. */
const ADDED_KEY = 'twinscape:added-buildings';
/** Operator edits to the demo buildings' facts, and the demo buildings they deleted. */
const EDITS_KEY = 'twinscape:building-edits';
const REMOVED_KEY = 'twinscape:removed-buildings';

/** The facts the building form edits; live figures stay with the store. */
export type BuildingFacts = Pick<Building, 'name' | 'address' | 'location' | 'timeZone' | 'type' | 'certification' | 'floors' | 'area' | 'areaLabel' | 'occupancy'>;

function load<T>(key: string, fallback: T, valid: (value: unknown) => boolean): T {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return valid(parsed) ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

function persist(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: the change still lives for this session */
  }
}

export const ADDED_BUILDINGS = signal<readonly Building[]>(load(ADDED_KEY, [], Array.isArray));
export const BUILDING_EDITS = signal<Readonly<Record<string, BuildingFacts>>>(load(EDITS_KEY, {}, (value) => !!value && typeof value === 'object' && !Array.isArray(value)));
export const REMOVED_BUILDINGS = signal<readonly string[]>(load(REMOVED_KEY, [], Array.isArray));

/** Every building the portfolio shows: the demo set and anything added, with the operator's edits and deletions applied. */
export function allBuildings(): readonly Building[] {
  const removed = new Set(REMOVED_BUILDINGS());
  const edits = BUILDING_EDITS();
  return [...BUILDINGS, ...CAMPUS_BUILDINGS, ...ADDED_BUILDINGS()]
    .filter((building) => !removed.has(building.slug))
    .map((building) => (edits[building.slug] ? { ...building, ...edits[building.slug] } : building));
}

/** True for a building the operator added, whose floors follow the form (the demo ones come from their plans). */
export function isAddedBuilding(slug: string): boolean {
  return ADDED_BUILDINGS().some((building) => building.slug === slug);
}

export function updateBuilding(slug: string, draft: NewBuildingDraft): void {
  const facts = factsOf(buildingFromDraft(slug, draft));
  if (isAddedBuilding(slug)) {
    ADDED_BUILDINGS.update((list) => list.map((building) => (building.slug === slug ? { ...building, ...facts } : building)));
    persist(ADDED_KEY, ADDED_BUILDINGS());
    return;
  }
  BUILDING_EDITS.update((edits) => ({ ...edits, [slug]: facts }));
  persist(EDITS_KEY, BUILDING_EDITS());
}

export function removeBuilding(slug: string): void {
  if (isAddedBuilding(slug)) {
    ADDED_BUILDINGS.update((list) => list.filter((building) => building.slug !== slug));
    persist(ADDED_KEY, ADDED_BUILDINGS());
    return;
  }
  REMOVED_BUILDINGS.update((list) => [...list, slug]);
  persist(REMOVED_KEY, REMOVED_BUILDINGS());
}

function factsOf(building: Building): BuildingFacts {
  const { name, address, location, timeZone, type, certification, floors, area, areaLabel, occupancy } = building;
  return { name, address, location, timeZone, type, certification, floors, area, areaLabel, occupancy };
}

export function buildingBySlug(slug: string): Building | undefined {
  return allBuildings().find((entry) => entry.slug === slug);
}

export function registerBuilding(building: Building): void {
  ADDED_BUILDINGS.update((list) => [...list, building]);
  persist(ADDED_KEY, ADDED_BUILDINGS());
}


/**
 * A new site starts disconnected: property facts as entered, every live figure at zero and
 * empty charts, so the portfolio, the details screens and the floor-plan builder all agree
 * on what a building that has not reported yet looks like.
 */
export function createBuilding(draft: NewBuildingDraft): Building {
  const base = draft.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'building';
  let slug = base;
  for (let n = 2; buildingBySlug(slug); n += 1) slug = `${base}-${n}`;
  return buildingFromDraft(slug, draft);
}

/** A portfolio entry with empty figures; the live store fills the numbers in. */
function buildingFromDraft(slug: string, draft: NewBuildingDraft): Building {
  const units = Math.max(1, Math.round(draft.units));
  const occupied = Math.min(Math.max(0, Math.round(draft.occupied)), units);
  const floors = Math.max(1, Math.round(draft.floors));
  const area = Math.max(0, Math.round(draft.area));
  const percent = Math.round((occupied / units) * 100);
  return {
    slug,
    name: draft.name.trim(),
    type: draft.type,
    certification: draft.certification,
    address: draft.address.trim(),
    location: draft.location.trim(),
    timeZone: draft.timeZone,
    floors,
    areaLabel: area >= 1000 ? `${Math.round(area / 1000)}k m²` : `${area} m²`,
    area,
    occupancy: { percent, occupied, vacant: units - occupied },
    devicesOnline: 0,
    peopleInside: 0,
    powerKw: 0,
    alerts: 0,
    devicesOffline: 0,
    esg: {
      note: 'Awaiting first reading',
      carbon: '0 kg',
      energy: '0 kWh',
      score: '—',
      scoreTone: 'amber',
      points: 0,
      goal: 80,
      target: `${draft.certification} target: 80`,
      water: '0 L',
    },
    vendors: [],
    glance: [
      { label: 'Total floors', value: String(floors) },
      { label: 'Total units', value: String(units) },
      { label: 'Occupied units', value: `${occupied} (${percent}%)` },
      { label: 'Vacant units', value: String(units - occupied) },
      { label: 'Total area', value: `${area.toLocaleString()} m²` },
      { label: 'Active integrations', value: '0 of 0' },
    ],
  };
}

/** Demo readings for a building that has no live meters in the mock, so its cards and summary show figures. */
interface DemoFigures {
  readonly powerKw: number;
  /** Energy use in kWh per m² a year. */
  readonly intensity: number;
  /** ESG score out of 100. */
  readonly points: number;
  readonly waterL: number;
  readonly vendors: readonly string[];
}

/** Pakistan's grid emits about 0.4 kg CO₂ per kWh. */
const PK_GRID_KG_PER_KWH = 0.4;

function withDemoFigures(building: Building, demo: DemoFigures): Building {
  const dailyKwh = Math.round(demo.powerKw * 24 * 0.62);
  const goal = building.esg.goal;
  return {
    ...building,
    powerKw: demo.powerKw,
    esg: {
      ...building.esg,
      note: `Live · Grid factor Pakistan ${PK_GRID_KG_PER_KWH} kg CO₂/kWh`,
      carbon: `${Math.round(dailyKwh * PK_GRID_KG_PER_KWH).toLocaleString('en-US')} kg`,
      energy: `${demo.intensity} kWh`,
      score: `${demo.points}/100`,
      scoreTone: demo.points >= goal ? 'emerald' : 'amber',
      points: demo.points,
      water: `${demo.waterL.toLocaleString('en-US')} L`,
    },
    vendors: demo.vendors.map((name, index) => ({ name, tone: index === demo.vendors.length - 1 && demo.vendors.length > 3 ? 'amber' : 'green' })),
    glance: building.glance.map((row) => (row.label === 'Active integrations' ? { ...row, value: `${demo.vendors.length} of ${demo.vendors.length}` } : row)),
  };
}



const CAMPUS = { address: 'Canal Bank Road, Johar Town', location: 'Lahore, Pakistan', timeZone: 'Asia/Karachi', certification: 'LEED' } as const;

/** Crescent University's buildings (one campus, see workspace/sb.campus.ts), after the mock pair. */
const CAMPUS_BUILDINGS: readonly Building[] = [
  withDemoFigures(buildingFromDraft('crescent-admin', { ...CAMPUS, name: 'Crescent University · Admin & Senate', type: 'education', floors: 3, area: 9_800, units: 64, occupied: 58 }), { powerKw: 210, intensity: 142, points: 68, waterL: 9_400, vendors: ['Siemens', 'Hikvision', 'HID'] }),
  withDemoFigures(buildingFromDraft('crescent-library', { ...CAMPUS, name: 'Crescent University · Central Library', type: 'education', floors: 4, area: 12_400, units: 40, occupied: 36 }), { powerKw: 260, intensity: 128, points: 74, waterL: 6_200, vendors: ['Siemens', 'Hikvision', 'Honeywell'] }),
  withDemoFigures(buildingFromDraft('crescent-engineering', { ...CAMPUS, name: 'Crescent University · Engineering Block', type: 'education', floors: 5, area: 21_600, units: 120, occupied: 104 }), { powerKw: 640, intensity: 176, points: 63, waterL: 18_600, vendors: ['Siemens', 'Hikvision', 'Honeywell', 'Schneider'] }),
  withDemoFigures(buildingFromDraft('crescent-hostel', { ...CAMPUS, name: 'Crescent University · Student Hostel', type: 'residential', floors: 6, area: 18_200, units: 320, occupied: 296 }), { powerKw: 380, intensity: 154, points: 70, waterL: 41_800, vendors: ['Honeywell', 'Dahua', 'HID'] }),
];
