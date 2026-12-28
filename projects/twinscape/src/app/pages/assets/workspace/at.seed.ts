import {
  Asset,
  AtFloor,
  AuditEntry,
  Disposal,
  Facility,
  Lifecycle,
  Movement,
  Person,
  PersonVisit,
  Reader,
  SafetyZone,
  WorkOrder,
  Zone,
  ZoneKind,
} from './at.model';
// import { HOSPITAL_PACK } from '../hospital/hospital.pack';
import { WAREHOUSE_PACK } from '../warehouse/warehouse.pack';
import { LAHORE_PACK } from '../warehouse/lahore.pack';
import { CategorySpec, FacilityPack, SeedContext } from './at.pack';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Deterministic random numbers, so the demo looks the same on every load. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 9301 + 49297) % 233280;
    return state / 233280;
  };
}

/**
 * The industries switched on. The indoor tracker is warehouse-only for now: the hospital module is
 * kept whole in `../hospital` and comes back by restoring its import and its line here.
 */
export const PACKS: readonly FacilityPack[] = [
  WAREHOUSE_PACK,
  LAHORE_PACK,
  // HOSPITAL_PACK,
];

/** Facility kinds offered while their pack is on. */
export const ACTIVE_KINDS: ReadonlySet<Facility['kind']> = new Set(PACKS.map((pack) => pack.facility.kind));

const NOUN: string = ACTIVE_KINDS.size === 1 ? [...ACTIVE_KINDS][0] : 'facility';
const TITLE = NOUN.charAt(0).toUpperCase() + NOUN.slice(1);
/** What the tracker calls a site: the industry's own word while only one is on, e.g. "warehouse". */
export const FACILITY_WORD = { noun: NOUN, title: TITLE, plural: `${TITLE}s` } as const;

export const FACILITIES: readonly Facility[] = PACKS.map((pack) => pack.facility);
export const FLOORS: readonly AtFloor[] = PACKS.flatMap((pack) => pack.floors);
export const ZONES: readonly Zone[] = PACKS.flatMap((pack) => pack.zones);

/** Zones that don't get their own reader: assets pass through, they aren't kept there. */
const PASSAGE: ReadonlySet<ZoneKind> = new Set(['corridor']);

/** The reader inside a zone; corridors have none, so a badge read there has no reader. */
export function readerIn(zoneId: string): string | undefined {
  const zone = zoneById.get(zoneId);
  return zone && !PASSAGE.has(zone.kind) ? `rdr-${zoneId}` : undefined;
}

/** Where a badge read at a zone's doorway reader is drawn: just inside, next to the reader. */
export function readerSpot(zoneId: string, rand: () => number = Math.random): { x: number; y: number } {
  const zone = zoneById.get(zoneId)!;
  return readerIn(zoneId) ? { x: zone.x + zone.w - 7 - rand() * 4, y: zone.y + 5 + rand() * 4 } : pointIn(zoneId, rand);
}

function seedReaders(now: number): Reader[] {
  return PACKS.flatMap((pack) =>
    pack.zones.filter((item) => !PASSAGE.has(item.kind)).map((item) => {
      const tech = pack.readerTech(item);
      const offlineMin = pack.offlineReaders[item.id];
      return {
        id: `rdr-${item.id}`,
        floorId: item.floorId,
        zoneId: item.id,
        name: `${tech === 'rfid' ? 'RFID gate' : tech === 'uwb' ? 'UWB anchor' : 'BLE gateway'} · ${item.name}`,
        tech,
        x: item.x + item.w - 3,
        y: item.y + 3,
        online: offlineMin === undefined,
        lastHeartbeatAt: offlineMin === undefined ? now - 20_000 : now - offlineMin * MIN,
      };
    }),
  );
}

const zoneById = new Map(ZONES.map((item) => [item.id, item]));

/** A point inside the zone, kept clear of its walls. */
function pointIn(zoneId: string, rand: () => number): { x: number; y: number } {
  const area = zoneById.get(zoneId)!;
  return { x: area.x + 3 + rand() * Math.max(1, area.w - 6), y: area.y + 4 + rand() * Math.max(1, area.h - 8) };
}

export interface AtSeed {
  readonly readers: Reader[];
  readonly assets: Asset[];
  readonly movements: Movement[];
  readonly audit: AuditEntry[];
  readonly workOrders: WorkOrder[];
  readonly disposals: Disposal[];
  readonly people: Person[];
  readonly personVisits: PersonVisit[];
  readonly safetyZones: SafetyZone[];
}

export function seed(now: number): AtSeed {
  const rand = random(7);
  const assets: Asset[] = [];
  const movements: Movement[] = [];
  const audit: AuditEntry[] = [];
  const workOrders: WorkOrder[] = [];
  const disposals: Disposal[] = [];
  const personVisits: PersonVisit[] = [];
  const people: Person[] = [];
  const safetyZones: SafetyZone[] = [];

  // Counted across every pack, so no two tags anywhere share an id.
  let n = 0;
  const build = (pack: FacilityPack) => {
    for (const spec of pack.specs) {
      for (let i = 1; i <= spec.count; i++) {
        n++;
        buildAsset(pack, spec, i, n);
      }
    }
  };
  const buildAsset = (pack: FacilityPack, spec: CategorySpec, i: number, n: number) => {
    const zoneId = spec.zones[(i - 1) % spec.zones.length];
    const area = zoneById.get(zoneId)!;
    const point = pointIn(zoneId, rand);
    const purchasedAt = now - (200 + Math.floor(rand() * 1800)) * DAY;
    const id = `${pack.prefix}-${spec.category}-${String(i).padStart(2, '0')}`;
    const lastService = spec.serviceEveryDays ? now - Math.floor(rand() * spec.serviceEveryDays) * DAY : null;
    assets.push({
      id,
      facilityId: pack.facility.id,
      name: spec.category === 'pallet' ? `Pallet P-${pack.numberBase + i}` : `${spec.label} ${String(i).padStart(2, '0')}`,
      category: spec.category,
      tagId: `${spec.tech.toUpperCase()}-${(4096 + n * 37).toString(16).toUpperCase()}`,
      tech: spec.tech,
      serial: `${spec.maker.slice(0, 3).toUpperCase()}${100000 + Math.floor(rand() * 899999)}`,
      model: spec.model,
      manufacturer: spec.maker,
      owner: pack.ownerOf(zoneId),
      floorId: area.floorId,
      zoneId,
      homeZoneId: zoneId,
      x: point.x,
      y: point.y,
      lastSeenAt: now - Math.floor(rand() * 4) * MIN - 10_000,
      battery: spec.tech === 'rfid' || spec.tech === 'barcode' ? null : 35 + Math.floor(rand() * 64),
      lifecycle: rand() < 0.55 ? 'in_use' : 'available',
      critical: !!spec.critical,
      purchasedAt,
      cost: spec.cost,
      warrantyUntil: purchasedAt + (2 + Math.floor(rand() * 4)) * 365 * DAY,
      serviceEveryDays: spec.serviceEveryDays,
      lastServiceAt: lastService,
      wms:
        spec.category === 'pallet'
          ? { code: `WH-${String.fromCharCode(65 + (i % 4))}${(i % 6) + 1}-${String(i).padStart(2, '0')}`, zoneId, syncedAt: now - 2 * HOUR }
          : undefined,
    });
    audit.push({ id: `au-${id}-0`, assetId: id, at: purchasedAt, actor: 'System', action: 'created', detail: `Registered with tag ${spec.tech.toUpperCase()}` });
    // A few hops over the last day, ending in the zone it is in now.
    const hops = Math.floor(rand() * 4);
    let previous = spec.zones[(i + 1) % spec.zones.length];
    for (let h = hops; h >= 1; h--) {
      const to = h === 1 ? zoneId : spec.zones[(i + h) % spec.zones.length];
      if (to !== previous) movements.push({ id: `mv-${id}-${h}`, assetId: id, at: now - h * (3 + rand() * 5) * HOUR, fromZoneId: previous, toZoneId: to });
      previous = to;
    }
  };

  const facilityOf = (zoneId: string) => FLOORS.find((floor) => floor.id === zoneById.get(zoneId)!.floorId)!.facilityId;
  const patch = (id: string, changes: Partial<Asset>) => {
    const index = assets.findIndex((asset) => asset.id === id);
    if (index >= 0) assets[index] = { ...assets[index], ...changes } as Asset;
  };
  const ctx: SeedContext = {
    now,
    rand,
    find: (id) => assets.find((asset) => asset.id === id),
    patch,
    move: (id, zoneId) => {
      const area = zoneById.get(zoneId)!;
      patch(id, { zoneId, floorId: area.floorId, ...pointIn(zoneId, rand) });
    },
    pointIn: (zoneId) => pointIn(zoneId, rand),
    checkout: (id, holder, role, department, hoursAgo, dueInHours, note) => {
      patch(id, { lifecycle: 'in_use', custody: { holder, holderRole: role, department, issuedBy: 'Sana Riaz', issuedAt: now - hoursAgo * HOUR, dueAt: now + dueInHours * HOUR, note } });
      audit.push({ id: `au-${id}-co`, assetId: id, at: now - hoursAgo * HOUR, actor: 'Sana Riaz', action: 'checked-out', detail: `Checked out to ${holder} (${department})` });
    },
    order: (assetId, kind, title, status, dueInDays, assignee, extra = {}) => {
      workOrders.push({ id: `wo-${workOrders.length + 1}`, assetId, kind, title, status, dueAt: now + dueInDays * DAY, assignee, createdAt: now - 6 * DAY, ...extra });
    },
    dispose: (disposal, entry) => {
      disposals.push(disposal);
      audit.push({ id: `au-${disposal.id}`, assetId: disposal.assetId, ...entry });
    },
    person: (id, name, role, detail, zoneId, allowed, contact, battery = 80) => {
      const area = zoneById.get(zoneId)!;
      return { id, facilityId: facilityOf(zoneId), name, role, detail, tagId: `UWB-P${id.slice(-3)}`, tech: 'uwb', floorId: area.floorId, zoneId, ...pointIn(zoneId, rand), lastSeenAt: now - 30_000, battery, allowedZoneIds: allowed, contact };
    },
    // Staff badges are passive RFID: they sit where a doorway reader last read them, with no battery.
    staff: (id, name, detail, rounds) => {
      const area = zoneById.get(rounds[0])!;
      // Earlier stays, walked back from now: in their first zone for the last few minutes, before that
      // alternating through their other zones, every stay 20–90 minutes.
      const entered = now - (4 + Math.floor(rand() * 30)) * MIN;
      personVisits.push({ id: `pv-${id}-now`, personId: id, zoneId: rounds[0], readerId: readerIn(rounds[0]), enteredAt: entered });
      let left = entered;
      for (let step = 1; step <= 3 + Math.floor(rand() * 3); step++) {
        const zoneId = rounds[step % rounds.length];
        const start = left - (20 + Math.floor(rand() * 70)) * MIN;
        personVisits.push({ id: `pv-${id}-${step}`, personId: id, zoneId, readerId: readerIn(zoneId), enteredAt: start, leftAt: left });
        left = start;
      }
      return { id, facilityId: facilityOf(rounds[0]), name, role: 'staff', detail, tagId: `RFID-S${id.slice(-3)}`, tech: 'rfid', readerId: readerIn(rounds[0]), rounds, floorId: area.floorId, zoneId: rounds[0], ...readerSpot(rounds[0], rand), lastSeenAt: entered, battery: null };
    },
  };

  for (const pack of PACKS) build(pack);
  for (const pack of PACKS) {
    const added = pack.scenario(ctx);
    people.push(...added.people);
    safetyZones.push(...added.safetyZones);
  }

  return { readers: seedReaders(now), assets, movements, audit, workOrders, disposals, people, personVisits, safetyZones };
}

export const LIFECYCLES: readonly Lifecycle[] = ['available', 'in_use', 'maintenance', 'pending_disposal', 'retired'];
