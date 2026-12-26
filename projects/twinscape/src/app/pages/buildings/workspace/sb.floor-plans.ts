import { GroundsKind, HomeRoomKind, RoomKind, RoomShape } from './sb.model';

/**
 * Demo floor plans: every floor gets its own structure, rooms and proportions in a 1000 × 560 box,
 * arranged around the stairs and lifts, which run straight up through the building.
 * A floor API that returns room outlines replaces this file.
 */
export interface RoomTemplate {
  /** Unique on the floor, e.g. "meeting-2". */
  readonly key: string;
  readonly name: string;
  readonly kind: RoomKind;
  readonly shape: RoomShape;
  readonly capacity: number;
}

/** The demo buildings are offices; homes are only drawn in the editor. */
type WorkRoomKind = Exclude<RoomKind, HomeRoomKind | GroundsKind>;

interface RoomSpec {
  readonly name: string;
  readonly kind: WorkRoomKind;
}

interface Placed extends RoomSpec {
  readonly shape: RoomShape;
}

interface Structure {
  readonly corridors: readonly Placed[];
  /** Full-height room some structures are built around. */
  readonly hero?: RoomShape;
  /** Strips of floor that rooms are divided into, left to right or top to bottom. */
  readonly bands: readonly RoomShape[];
}

const EDGE = 24;
const WIDTH = 952;
const HEIGHT = 512;
const WALL = 8;
/** Stairs and lifts, centred so that mirroring a floor leaves them where they are. */
const CORE: RoomShape = { x: 456, y: EDGE, w: 88, h: 192 };
/** Where every floor's main corridor starts, so the core always opens onto it. */
const CORRIDOR_Y = CORE.y + CORE.h + WALL;
/** A band at least this deep holds rooms stacked on top of each other. */
const COLUMN = 300;
/** Rooms shallower than this need more width for their label and devices. */
const SHALLOW = 185;

/** Per kind: narrowest deep room, narrowest shallow room, share of spare width. */
const SIZE: Readonly<Record<WorkRoomKind, { readonly deep: number; readonly shallow: number; readonly grow: number }>> = {
  'open-plan': { deep: 230, shallow: 260, grow: 5 },
  lobby: { deep: 160, shallow: 200, grow: 2.5 },
  boardroom: { deep: 150, shallow: 208, grow: 1.6 },
  office: { deep: 132, shallow: 175, grow: 1.2 },
  meeting: { deep: 124, shallow: 208, grow: 1 },
  pantry: { deep: 104, shallow: 208, grow: 0.8 },
  focus: { deep: 96, shallow: 140, grow: 0.5 },
  restroom: { deep: 96, shallow: 120, grow: 0.5 },
  server: { deep: 76, shallow: 110, grow: 0.4 },
  core: { deep: 68, shallow: 90, grow: 0.3 },
  corridor: { deep: 0, shallow: 0, grow: 0 },
};

/** Floor area per person, in plan units; 0 for rooms nobody stays in. */
const AREA: Readonly<Record<RoomKind, number>> = {
  'open-plan': 1800,
  lobby: 3600,
  boardroom: 2400,
  office: 9300,
  meeting: 3440,
  pantry: 2300,
  focus: 5300,
  restroom: 3700,
  server: 8000,
  core: 0,
  corridor: 2500,
  living: 4500,
  dining: 3600,
  kitchen: 7000,
  bedroom: 24000,
  bathroom: 24000,
  wardrobe: 0,
  laundry: 0,
  storage: 0,
  balcony: 5000,
  garage: 0,
  site: 0,
  building: 0,
  gate: 0,
  road: 0,
  path: 0,
  plaza: 0,
  lawn: 0,
  water: 0,
  trees: 0,
  parking: 0,
  sports: 0,
};

const room = (kind: WorkRoomKind, name: string): RoomSpec => ({ kind, name });

const SERVICES: readonly RoomSpec[] = [room('pantry', 'Pantry'), room('restroom', 'Restrooms'), room('server', 'Server Room')];

const GROUND: readonly RoomSpec[] = [
  room('lobby', 'Main Lobby'),
  room('meeting', 'Visitor Meeting'),
  room('office', 'Security Office'),
  room('lobby', 'Business Lounge'),
  room('office', 'Mail Room'),
  room('open-plan', 'Event Space'),
  room('focus', 'Phone Booths'),
];

/** What each kind of floor holds, most important first: later rooms are left out when space is short. */
const PROGRAMMES: readonly (readonly RoomSpec[])[] = [
  [room('open-plan', 'Strategy Team'), room('boardroom', 'Board Room'), room('meeting', 'Meeting Room A'), room('office', 'Executive Office'), room('office', 'Legal Office'), room('lobby', 'Reception'), room('meeting', 'Meeting Room B'), room('focus', 'Focus Pods')],
  [room('open-plan', 'Engineering'), room('meeting', 'Meeting Room A'), room('open-plan', 'Product Team'), room('focus', 'Focus Pods'), room('meeting', 'Meeting Room B'), room('office', 'Lead Office'), room('focus', 'Phone Booths')],
  [room('open-plan', 'Sales Floor'), room('meeting', 'Training Room'), room('open-plan', 'Customer Care'), room('meeting', 'Meeting Room A'), room('office', 'Sales Director'), room('meeting', 'Meeting Room B'), room('lobby', 'Client Lounge')],
  [room('open-plan', 'Finance Team'), room('boardroom', 'Board Room'), room('meeting', 'Meeting Room A'), room('office', 'CFO Office'), room('office', 'Audit Office'), room('office', 'Payroll'), room('focus', 'Focus Pods'), room('meeting', 'Meeting Room B')],
  [room('open-plan', 'Design Studio'), room('meeting', 'Review Room'), room('open-plan', 'Workshop'), room('lobby', 'Gallery Lounge'), room('focus', 'Focus Pods'), room('meeting', 'Meeting Room A')],
  [room('open-plan', 'Hot Desks'), room('meeting', 'Meeting Room A'), room('lobby', 'Reception'), room('meeting', 'Meeting Room B'), room('meeting', 'Meeting Room C'), room('focus', 'Phone Booths'), room('office', 'HR Office'), room('focus', 'Focus Pods')],
];

const corridor = (name: string, x: number, y: number, w: number, h: number): Placed => ({ kind: 'corridor', name, shape: { x, y, w, h } });

/** The rooms beside the core, between `x` and `x + w`. */
function besideCore(x: number, w: number): RoomShape[] {
  const right = CORE.x + CORE.w + WALL;
  return [
    { x, y: CORE.y, w: CORE.x - WALL - x, h: CORE.h },
    { x: right, y: CORE.y, w: x + w - right, h: CORE.h },
  ];
}

/** One corridor with a row of rooms on each side, inside the given stretch of floor. */
function spine(rand: () => number, x: number, w: number): Structure {
  const depth = Math.round(44 + rand() * 18);
  const south = CORRIDOR_Y + depth + WALL;
  return {
    corridors: [corridor('Corridor', x, CORRIDOR_Y, w, depth)],
    bands: [...besideCore(x, w), { x, y: south, w, h: EDGE + HEIGHT - south }],
  };
}

const STRUCTURES: readonly ((rand: () => number) => Structure)[] = [
  (rand) => spine(rand, EDGE, WIDTH),
  // A second corridor between two rows of rooms.
  () => ({
    corridors: [corridor('Core Corridor', EDGE, CORRIDOR_Y, WIDTH, 36), corridor('Outer Corridor', EDGE, 388, WIDTH, 36)],
    bands: [...besideCore(EDGE, WIDTH), { x: EDGE, y: 268, w: WIDTH, h: 112 }, { x: EDGE, y: 432, w: WIDTH, h: 104 }],
  }),
  // A large room across one end, the rest along a corridor.
  (rand) => {
    const w = Math.round(250 + rand() * 60);
    const x = EDGE + w + WALL;
    return { hero: { x: EDGE, y: EDGE, w, h: HEIGHT }, ...spine(rand, x, EDGE + WIDTH - x) };
  },
  // Stacked rooms on a cross corridor, the rest along the main one.
  (rand) => {
    const w = Math.round(196 + rand() * 34);
    const cross = EDGE + w + WALL;
    const x = cross + 50 + WALL;
    const rest = spine(rand, x, EDGE + WIDTH - x);
    return {
      corridors: [corridor('Hall', cross, EDGE, 50, HEIGHT), ...rest.corridors],
      bands: [...rest.bands, { x: EDGE, y: EDGE, w, h: HEIGHT }],
    };
  },
];

/** How many people a room of this kind and size usually holds. */
export function usualCapacity(kind: RoomKind, { w, h }: RoomShape): number {
  const area = AREA[kind];
  return area ? Math.max(2, Math.round((w * h) / area)) : 0;
}

/** Space a room needs along a band: width in a row, height in a column. */
function need(kind: WorkRoomKind, band: RoomShape): number {
  if (band.h > COLUMN) return SIZE[kind].shallow <= band.w ? 150 : Infinity;
  return band.h < SHALLOW ? SIZE[kind].shallow : SIZE[kind].deep;
}

/** Shares a band out between its rooms: each gets what it needs, then a slice of what is left. */
function divide(band: RoomShape, specs: readonly RoomSpec[], rand: () => number): Placed[] {
  const column = band.h > COLUMN;
  const length = (column ? band.h : band.w) - WALL * (specs.length - 1);
  const spare = length - specs.reduce((total, { kind }) => total + need(kind, band), 0);
  const weights = specs.map(({ kind }) => SIZE[kind].grow * (0.7 + rand() * 0.6));
  const weight = weights.reduce((total, value) => total + value, 0);
  let used = 0;
  return specs.map((spec, index) => {
    const size = index === specs.length - 1 ? length - used : Math.round(need(spec.kind, band) + (spare * weights[index]) / weight);
    const at = used + WALL * index;
    used += size;
    return { ...spec, shape: column ? { x: band.x, y: band.y + at, w: band.w, h: size } : { x: band.x + at, y: band.y, w: size, h: band.h } };
  });
}

function shuffled<T>(items: readonly T[], rand: () => number): T[] {
  return items
    .map((item) => ({ item, order: rand() }))
    .sort((a, b) => a.order - b.order)
    .map(({ item }) => item);
}

/**
 * The rooms of one floor. `rand` must be seeded per floor so the plan survives a reload; `southCore`
 * is the building's, the same on every floor.
 */
export function floorPlanFor(level: number, rand: () => number, southCore: boolean): RoomTemplate[] {
  const structure = STRUCTURES[level === 0 ? 2 : level % STRUCTURES.length](rand);
  const programme = level === 0 ? GROUND : PROGRAMMES[level % PROGRAMMES.length];
  const placed: Placed[] = [...structure.corridors, { ...room('core', 'Core & Stairs'), shape: CORE }];
  const wanted = [...programme];
  if (structure.hero) placed.push({ ...wanted.shift()!, shape: structure.hero });

  const bands = structure.bands.map((band) => ({ band, specs: [] as RoomSpec[], free: band.h > COLUMN ? band.h : band.w }));
  const place = (spec: RoomSpec, prefer: (a: (typeof bands)[number], b: (typeof bands)[number]) => number) => {
    const home = bands.filter(({ band, free }) => need(spec.kind, band) <= free).sort(prefer)[0];
    if (!home) return;
    home.specs.push(spec);
    home.free -= need(spec.kind, home.band) + WALL;
  };
  // Services fill the tight spots by the core, rooms take whatever has the most space.
  for (const spec of SERVICES) place(spec, (a, b) => a.specs.length - b.specs.length || a.free - b.free);
  const spare = ({ band, free }: (typeof bands)[number]) => free * Math.min(band.w, band.h);
  for (const spec of wanted) place(spec, (a, b) => spare(b) - spare(a));
  for (const { band, specs } of bands) placed.push(...divide(band, shuffled(specs, rand), rand));

  const flipX = rand() < 0.5;
  const seen = new Map<WorkRoomKind, number>();
  return placed
    .map((entry) => {
      const { x, y, w, h } = entry.shape;
      return { ...entry, shape: { x: flipX ? 1000 - x - w : x, y: southCore ? 560 - y - h : y, w, h } };
    })
    .sort((a, b) => a.shape.y - b.shape.y || a.shape.x - b.shape.x)
    .map(({ name, kind, shape }) => {
      const index = (seen.get(kind) ?? 0) + 1;
      seen.set(kind, index);
      return { key: `${kind}-${index}`, name, kind, shape, capacity: usualCapacity(kind, shape) };
    });
}
