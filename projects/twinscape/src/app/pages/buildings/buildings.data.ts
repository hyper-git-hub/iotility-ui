import { signal } from '@angular/core';

/** Accent family shared by the portfolio stat row and the building metric tiles. */
export type StatTone = 'purple' | 'blue' | 'emerald' | 'red' | 'amber';

/** Deltas shown beside a metric on the details page. */
export interface StatTrend {
  readonly label: string;
  readonly direction: 'up' | 'down';
  readonly tone: 'danger' | 'success';
}

/** One bordered stat tile: the portfolio row uses the flat form, details the stacked form. */
export interface StatTile {
  readonly value: string;
  readonly label: string;
  readonly sub: string;
  readonly tone: StatTone;
  /** SVG path data drawn with `currentColor`. */
  readonly icon: string;
  readonly trend?: StatTrend;
}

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

export interface BuildingAlarm {
  readonly title: string;
  readonly sub: string;
  readonly tone: 'orange' | 'red';
}

export interface BuildingGlanceRow {
  readonly label: string;
  readonly value: string;
}

export interface BuildingChart {
  readonly categories: readonly string[];
  readonly values: readonly number[];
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
  /** The four stacked metric tiles on the details page. */
  readonly metrics: readonly StatTile[];
  readonly glance: readonly BuildingGlanceRow[];
  readonly alarms: readonly BuildingAlarm[];
  readonly occupancyChart: BuildingChart;
  readonly energyChart: BuildingChart;
}

/** SVG path data for the icons passed into `StatTile`. */
export const STAT_ICONS = {
  building:
    'M10 12h4M10 8h4M14 21v-3a2 2 0 0 0-4 0v3M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16',
  users:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 3.128a4 4 0 0 1 0 7.744M22 21v-2a4 4 0 0 0-3-3.87M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  cpu:
    'M12 20v2M12 2v2M17 20v2M17 2v2M2 12h2M2 17h2M2 7h2M20 12h2M20 17h2M20 7h2M7 20v2M7 2v2M4 4h16v16H4zM8 8h8v8H8z',
  alert: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4M12 17h.01',
  zap: 'M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z',
} as const;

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
    metrics: [
      {
        value: '844',
        label: 'People inside',
        sub: 'of 426 capacity',
        tone: 'blue',
        icon: STAT_ICONS.users,
        trend: { label: '+12 vs yesterday', direction: 'up', tone: 'danger' },
      },
      {
        value: '3,835 kW',
        label: 'Power usage',
        sub: '9,240 kWh today',
        tone: 'amber',
        icon: STAT_ICONS.zap,
        trend: { label: '-3% vs yesterday', direction: 'down', tone: 'success' },
      },
      {
        value: '6',
        label: 'Active alarms',
        sub: '42 devices offline',
        tone: 'red',
        icon: STAT_ICONS.alert,
        trend: { label: 'Requires attention', direction: 'up', tone: 'danger' },
      },
      {
        value: '1,198',
        label: 'Devices online',
        sub: 'of 1,240 total',
        tone: 'purple',
        icon: STAT_ICONS.cpu,
        trend: { label: '97% uptime', direction: 'up', tone: 'danger' },
      },
    ],
    glance: [
      { label: 'Total floors', value: '35' },
      { label: 'Total units', value: '142' },
      { label: 'Occupied units', value: '118 (83%)' },
      { label: 'Vacant units', value: '24' },
      { label: 'Total area', value: '48,500 m²' },
      { label: 'Active integrations', value: '4 of 6' },
    ],
    alarms: [
      { title: 'Guard missing — 5 floors', sub: 'Camera AI verification failed', tone: 'orange' },
      { title: 'Water leak — Floor 8', sub: '13:10', tone: 'red' },
    ],
    occupancyChart: {
      categories: ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '06:00', '07:00', '08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00', '23:00'],
      values: [46, 40, 36, 34, 42, 88, 210, 430, 640, 742, 762, 748, 716, 704, 668, 548, 388, 246, 156, 112, 88, 72, 60, 52],
    },
    energyChart: {
      categories: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
      values: [2750, 3150, 2960, 2710, 2730, 2680, 2640],
    },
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
    metrics: [
      {
        value: '312',
        label: 'People inside',
        sub: 'of 180 capacity',
        tone: 'blue',
        icon: STAT_ICONS.users,
        trend: { label: '+9 vs yesterday', direction: 'up', tone: 'danger' },
      },
      {
        value: '980 kW',
        label: 'Power usage',
        sub: '2,410 kWh today',
        tone: 'amber',
        icon: STAT_ICONS.zap,
        trend: { label: '-1% vs yesterday', direction: 'down', tone: 'success' },
      },
      {
        value: '1',
        label: 'Active alarms',
        sub: '8 devices offline',
        tone: 'red',
        icon: STAT_ICONS.alert,
        trend: { label: 'Requires attention', direction: 'up', tone: 'danger' },
      },
      {
        value: '376',
        label: 'Devices online',
        sub: 'of 384 total',
        tone: 'purple',
        icon: STAT_ICONS.cpu,
        trend: { label: '98% uptime', direction: 'up', tone: 'danger' },
      },
    ],
    glance: [
      { label: 'Total floors', value: '10' },
      { label: 'Total units', value: '48' },
      { label: 'Occupied units', value: '42 (88%)' },
      { label: 'Vacant units', value: '6' },
      { label: 'Total area', value: '17,600 m²' },
      { label: 'Active integrations', value: '3 of 5' },
    ],
    alarms: [{ title: 'HVAC filter expired — Floor 6', sub: '09:24', tone: 'orange' }],
    occupancyChart: {
      categories: ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '06:00', '07:00', '08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00', '23:00'],
      values: [30, 26, 24, 22, 28, 60, 140, 280, 316, 330, 338, 332, 326, 318, 304, 252, 180, 120, 80, 58, 44, 38, 34, 32],
    },
    energyChart: {
      categories: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
      values: [1420, 1580, 1510, 1390, 1440, 1360, 1300],
    },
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

function loadAdded(): readonly Building[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(ADDED_KEY) ?? '[]');
    return Array.isArray(parsed) ? (parsed as Building[]) : [];
  } catch {
    return [];
  }
}

export const ADDED_BUILDINGS = signal<readonly Building[]>(loadAdded());

/** Every building the portfolio shows: the mock pair plus anything added this session. */
export function allBuildings(): readonly Building[] {
  return [...BUILDINGS, ...CAMPUS_BUILDINGS, ...ADDED_BUILDINGS()];
}

export function buildingBySlug(slug: string): Building | undefined {
  return allBuildings().find((entry) => entry.slug === slug);
}

export function registerBuilding(building: Building): void {
  ADDED_BUILDINGS.update((list) => {
    const next = [...list, building];
    try {
      localStorage.setItem(ADDED_KEY, JSON.stringify(next));
    } catch {
      /* storage full or blocked: the building still lives for this session */
    }
    return next;
  });
}

const HOUR_LABELS = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, '0')}:00`);
const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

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
    metrics: [
      { value: '0', label: 'People inside', sub: 'No live count yet', tone: 'blue', icon: STAT_ICONS.users },
      { value: '0 kW', label: 'Power usage', sub: 'No readings yet', tone: 'amber', icon: STAT_ICONS.zap },
      { value: '0', label: 'Active alarms', sub: 'Nothing reported', tone: 'red', icon: STAT_ICONS.alert },
      { value: '0', label: 'Devices online', sub: 'Awaiting commissioning', tone: 'purple', icon: STAT_ICONS.cpu },
    ],
    glance: [
      { label: 'Total floors', value: String(floors) },
      { label: 'Total units', value: String(units) },
      { label: 'Occupied units', value: `${occupied} (${percent}%)` },
      { label: 'Vacant units', value: String(units - occupied) },
      { label: 'Total area', value: `${area.toLocaleString()} m²` },
      { label: 'Active integrations', value: '0 of 0' },
    ],
    alarms: [],
    occupancyChart: { categories: HOUR_LABELS, values: HOUR_LABELS.map(() => 0) },
    energyChart: { categories: DAY_LABELS, values: DAY_LABELS.map(() => 0) },
  };
}

const CAMPUS = { address: 'Canal Bank Road, Lahore', location: 'Lahore, Pakistan', timeZone: 'Asia/Karachi', certification: 'LEED' } as const;

/** Crescent University's buildings (one campus, see workspace/sb.campus.ts), after the mock pair. */
const CAMPUS_BUILDINGS: readonly Building[] = [
  buildingFromDraft('crescent-admin', { ...CAMPUS, name: 'Crescent University · Admin & Senate', type: 'education', floors: 3, area: 9_800, units: 64, occupied: 58 }),
  buildingFromDraft('crescent-library', { ...CAMPUS, name: 'Crescent University · Central Library', type: 'education', floors: 4, area: 12_400, units: 40, occupied: 36 }),
  buildingFromDraft('crescent-engineering', { ...CAMPUS, name: 'Crescent University · Engineering Block', type: 'education', floors: 5, area: 21_600, units: 120, occupied: 104 }),
  buildingFromDraft('crescent-hostel', { ...CAMPUS, name: 'Crescent University · Student Hostel', type: 'residential', floors: 6, area: 18_200, units: 320, occupied: 296 }),
];

