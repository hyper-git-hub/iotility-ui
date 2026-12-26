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
  TrackingTech,
  WorkOrder,
  Zone,
  ZoneKind,
} from './at.model';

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

export const FACILITIES: readonly Facility[] = [
  {
    id: 'alshifa',
    name: 'Al Shifa Wellness Hospital',
    short: 'Al Shifa Hospital',
    kind: 'hospital',
    address: 'Sector H-8/4, Islamabad',
    timeZone: 'Asia/Karachi',
    zoneLabel: 'PKT · UTC+5',
    currency: 'PKR',
  },
  {
    id: 'metro',
    name: 'Metro Logistics Hub',
    short: 'Metro Logistics',
    kind: 'warehouse',
    address: 'Industrial Zone I-9, Islamabad',
    timeZone: 'Asia/Karachi',
    zoneLabel: 'PKT · UTC+5',
    currency: 'PKR',
  },
];

export const FLOORS: readonly AtFloor[] = [
  { id: 'alshifa-g', facilityId: 'alshifa', label: 'Ground floor', level: 0, width: 100, height: 60 },
  { id: 'alshifa-1', facilityId: 'alshifa', label: 'Level 1', level: 1, width: 100, height: 60 },
  { id: 'metro-g', facilityId: 'metro', label: 'Warehouse floor', level: 0, width: 120, height: 70 },
];

const zone = (floorId: string, id: string, name: string, kind: ZoneKind, x: number, y: number, w: number, h: number): Zone => ({
  id,
  floorId,
  name,
  kind,
  x,
  y,
  w,
  h,
});

export const ZONES: readonly Zone[] = [
  zone('alshifa-g', 'er', 'Emergency', 'emergency', 0, 0, 30, 26),
  zone('alshifa-g', 'radiology', 'Radiology', 'imaging', 30, 0, 24, 26),
  zone('alshifa-g', 'pharmacy', 'Pharmacy', 'pharmacy', 54, 0, 20, 26),
  zone('alshifa-g', 'store', 'Central Store', 'store', 74, 0, 26, 26),
  zone('alshifa-g', 'corridor-g', 'Main Corridor', 'corridor', 0, 26, 100, 8),
  zone('alshifa-g', 'lobby', 'Reception & Lobby', 'reception', 0, 34, 40, 26),
  zone('alshifa-g', 'biomed', 'Biomed Workshop', 'workshop', 40, 34, 30, 26),
  zone('alshifa-g', 'daycare', 'Day Care', 'ward', 70, 34, 30, 26),
  zone('alshifa-1', 'icu', 'ICU', 'icu', 0, 0, 36, 26),
  zone('alshifa-1', 'ot1', 'Theatre 1', 'theatre', 36, 0, 22, 26),
  zone('alshifa-1', 'ot2', 'Theatre 2', 'theatre', 58, 0, 22, 26),
  zone('alshifa-1', 'nurses', 'Nurse Station', 'reception', 80, 0, 20, 26),
  zone('alshifa-1', 'corridor-1', 'Level 1 Corridor', 'corridor', 0, 26, 100, 8),
  zone('alshifa-1', 'ward-a', 'Ward A', 'ward', 0, 34, 50, 26),
  zone('alshifa-1', 'ward-b', 'Ward B', 'ward', 50, 34, 50, 26),
  zone('metro-g', 'receiving', 'Receiving Dock', 'receiving', 0, 0, 30, 30),
  zone('metro-g', 'store-nutriva', 'Storage A', 'storage', 30, 0, 45, 30),
  zone('metro-g', 'store-urban', 'Storage B', 'storage', 75, 0, 45, 30),
  zone('metro-g', 'aisle', 'Main Aisle', 'corridor', 0, 30, 120, 8),
  zone('metro-g', 'picking', 'Picking', 'picking', 0, 38, 35, 32),
  zone('metro-g', 'packing', 'Packing', 'packing', 35, 38, 30, 32),
  zone('metro-g', 'shipping', 'Shipping Dock', 'shipping', 65, 38, 30, 32),
  zone('metro-g', 'yard', 'Equipment Yard', 'yard', 95, 38, 25, 32),
];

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
  return ZONES.filter((item) => !PASSAGE.has(item.kind)).map((item) => {
    const tech: TrackingTech = item.floorId === 'metro-g' ? (item.kind === 'receiving' || item.kind === 'shipping' ? 'rfid' : 'ble') : item.kind === 'icu' || item.kind === 'theatre' ? 'uwb' : 'ble';
    const offline = item.id === 'ot2' || item.id === 'yard';
    return {
      id: `rdr-${item.id}`,
      floorId: item.floorId,
      zoneId: item.id,
      name: `${tech === 'rfid' ? 'RFID gate' : tech === 'uwb' ? 'UWB anchor' : 'BLE gateway'} · ${item.name}`,
      tech,
      x: item.x + item.w - 3,
      y: item.y + 3,
      online: !offline,
      lastHeartbeatAt: offline ? now - (item.id === 'ot2' ? 47 : 190) * MIN : now - 20_000,
    };
  });
}

interface CategorySpec {
  readonly category: string;
  readonly label: string;
  readonly count: number;
  readonly zones: readonly string[];
  readonly tech: TrackingTech;
  readonly critical?: boolean;
  readonly model: string;
  readonly maker: string;
  readonly cost: number;
  readonly serviceEveryDays: number | null;
}

const HOSPITAL: readonly CategorySpec[] = [
  { category: 'bed', label: 'Bed', count: 14, zones: ['ward-a', 'ward-b', 'icu', 'daycare'], tech: 'ble', model: 'Hill-Rom Progressa', maker: 'Hill-Rom', cost: 1_450_000, serviceEveryDays: 365 },
  { category: 'infusion-pump', label: 'Infusion Pump', count: 12, zones: ['icu', 'ward-a', 'ward-b', 'er'], tech: 'uwb', critical: true, model: 'Alaris GP', maker: 'BD', cost: 420_000, serviceEveryDays: 180 },
  { category: 'ventilator', label: 'Ventilator', count: 5, zones: ['icu', 'ot1', 'ot2'], tech: 'uwb', critical: true, model: 'Hamilton C6', maker: 'Hamilton Medical', cost: 6_800_000, serviceEveryDays: 180 },
  { category: 'defibrillator', label: 'Defibrillator', count: 4, zones: ['er', 'icu', 'ward-a', 'nurses'], tech: 'uwb', critical: true, model: 'LIFEPAK 15', maker: 'Stryker', cost: 2_300_000, serviceEveryDays: 90 },
  { category: 'monitor', label: 'Patient Monitor', count: 10, zones: ['icu', 'er', 'ward-a', 'ward-b', 'ot1'], tech: 'ble', critical: true, model: 'IntelliVue MX450', maker: 'Philips', cost: 1_100_000, serviceEveryDays: 180 },
  { category: 'ultrasound', label: 'Ultrasound', count: 3, zones: ['radiology', 'er'], tech: 'ble', model: 'LOGIQ E10', maker: 'GE HealthCare', cost: 9_500_000, serviceEveryDays: 365 },
  { category: 'wheelchair', label: 'Wheelchair', count: 10, zones: ['lobby', 'er', 'ward-a', 'ward-b', 'daycare'], tech: 'ble', model: 'Action 3', maker: 'Invacare', cost: 85_000, serviceEveryDays: null },
  { category: 'stretcher', label: 'Stretcher', count: 6, zones: ['er', 'lobby', 'radiology'], tech: 'ble', model: 'Prime Series', maker: 'Stryker', cost: 640_000, serviceEveryDays: 365 },
];

const WAREHOUSE: readonly CategorySpec[] = [
  { category: 'pallet', label: 'Pallet', count: 30, zones: ['store-nutriva', 'store-urban', 'picking', 'packing', 'receiving', 'shipping'], tech: 'rfid', model: 'EUR-1 1200×800', maker: 'EPAL', cost: 6_500, serviceEveryDays: null },
  { category: 'cage', label: 'Roll Cage', count: 8, zones: ['picking', 'packing', 'shipping'], tech: 'rfid', model: 'RC-4 Nestable', maker: 'Logistiq', cost: 38_000, serviceEveryDays: null },
  { category: 'container', label: 'Bulk Container', count: 4, zones: ['receiving', 'store-nutriva', 'store-urban'], tech: 'ble', model: 'IBC 1000 L', maker: 'Schütz', cost: 72_000, serviceEveryDays: 365 },
  { category: 'forklift', label: 'Forklift', count: 4, zones: ['receiving', 'aisle', 'shipping', 'yard'], tech: 'ble', critical: true, model: 'RX20-16', maker: 'STILL', cost: 5_400_000, serviceEveryDays: 90 },
  { category: 'scanner', label: 'Scanner', count: 6, zones: ['receiving', 'picking', 'packing', 'shipping'], tech: 'ble', model: 'TC52', maker: 'Zebra', cost: 260_000, serviceEveryDays: null },
  { category: 'tool', label: 'Tool Kit', count: 4, zones: ['yard', 'receiving'], tech: 'barcode', model: 'Maintenance kit M2', maker: 'Bosch', cost: 95_000, serviceEveryDays: null },
];

const STAFF = ['Bilal Ahmed', 'Ayesha Malik', 'Sana Riaz', 'Imran Qureshi', 'Hina Shah', 'Usman Tariq'];
const DEPARTMENTS: Readonly<Record<string, string>> = {
  er: 'Emergency',
  icu: 'Critical Care',
  'ward-a': 'Medicine',
  'ward-b': 'Surgery',
  daycare: 'Day Care',
  radiology: 'Radiology',
  lobby: 'Patient Services',
  nurses: 'Nursing',
  ot1: 'Theatres',
  ot2: 'Theatres',
};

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

  const build = (facility: Facility, specs: readonly CategorySpec[], prefix: string) => {
    let n = 0;
    for (const spec of specs) {
      for (let i = 1; i <= spec.count; i++) {
        n++;
        const zoneId = spec.zones[(i - 1) % spec.zones.length];
        const area = zoneById.get(zoneId)!;
        const point = pointIn(zoneId, rand);
        const purchasedAt = now - (200 + Math.floor(rand() * 1800)) * DAY;
        const id = `${prefix}-${spec.category}-${String(i).padStart(2, '0')}`;
        const lastService = spec.serviceEveryDays ? now - Math.floor(rand() * spec.serviceEveryDays) * DAY : null;
        assets.push({
          id,
          facilityId: facility.id,
          name: spec.category === 'pallet' ? `Pallet P-${1040 + i}` : `${spec.label} ${String(i).padStart(2, '0')}`,
          category: spec.category,
          tagId: `${spec.tech.toUpperCase()}-${(4096 + n * 37).toString(16).toUpperCase()}`,
          tech: spec.tech,
          serial: `${spec.maker.slice(0, 3).toUpperCase()}${100000 + Math.floor(rand() * 899999)}`,
          model: spec.model,
          manufacturer: spec.maker,
          owner: facility.kind === 'hospital' ? (DEPARTMENTS[zoneId] ?? 'Biomedical') : 'Metro Logistics',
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
      }
    }
  };
  build(FACILITIES[0], HOSPITAL, 'hs');
  build(FACILITIES[1], WAREHOUSE, 'wh');

  const patch = (id: string, changes: Partial<Asset>) => {
    const index = assets.findIndex((asset) => asset.id === id);
    if (index >= 0) assets[index] = { ...assets[index], ...changes } as Asset;
  };
  const move = (id: string, zoneId: string) => {
    const area = zoneById.get(zoneId)!;
    patch(id, { zoneId, floorId: area.floorId, ...pointIn(zoneId, rand) });
  };
  const checkout = (id: string, holder: string, role: string, department: string, hoursAgo: number, dueInHours: number, note?: string) => {
    patch(id, { lifecycle: 'in_use', custody: { holder, holderRole: role, department, issuedBy: 'Sana Riaz', issuedAt: now - hoursAgo * HOUR, dueAt: now + dueInHours * HOUR, note } });
    audit.push({ id: `au-${id}-co`, assetId: id, at: now - hoursAgo * HOUR, actor: 'Sana Riaz', action: 'checked-out', detail: `Checked out to ${holder} (${department})` });
  };

  // Hospital: the cases every rule should show.
  move('hs-ventilator-04', 'ward-b'); // keep-in breach: ventilators stay in ICU and theatres
  move('hs-wheelchair-03', 'ot1'); // keep-out breach: no wheelchairs in theatres
  patch('hs-infusion-pump-07', { lastSeenAt: now - 3 * HOUR - 12 * MIN }); // missing
  patch('hs-monitor-06', { lastSeenAt: now - 5 * HOUR }); // missing
  patch('hs-wheelchair-08', { lastSeenAt: now - 22 * MIN }); // uncertain
  patch('hs-infusion-pump-02', { battery: 9 });
  patch('hs-defibrillator-03', { battery: 14 });
  patch('hs-monitor-02', { battery: 17 });
  checkout('hs-infusion-pump-01', 'Bilal Ahmed', 'Staff Nurse', 'Critical Care', 30, -6, 'Post-op observation, bed 12');
  checkout('hs-wheelchair-01', 'Hina Shah', 'Porter', 'Patient Services', 5, 3);
  checkout('hs-ultrasound-02', 'Dr. Ayesha Malik', 'Consultant', 'Emergency', 50, -26);
  checkout('hs-monitor-04', 'Imran Qureshi', 'Charge Nurse', 'Surgery', 12, 36);
  patch('hs-defibrillator-02', { lastServiceAt: now - 96 * DAY }); // service overdue
  patch('hs-ventilator-02', { lastServiceAt: now - 172 * DAY }); // service due soon
  patch('hs-bed-05', { warrantyUntil: now + 12 * DAY });
  patch('hs-ultrasound-01', { warrantyUntil: now + 25 * DAY });
  for (const id of ['hs-infusion-pump-09', 'hs-bed-11']) {
    move(id, 'biomed');
    patch(id, { lifecycle: 'maintenance' });
  }
  patch('hs-stretcher-06', { lifecycle: 'pending_disposal' });
  patch('hs-wheelchair-10', { lifecycle: 'retired', zoneId: 'store', floorId: 'alshifa-g', ...pointIn('store', rand) });

  // Warehouse: a pallet put away in the wrong storage, WMS out of step, a forklift running flat.
  move('wh-pallet-03', 'store-urban');
  const conflict = assets.find((asset) => asset.id === 'wh-pallet-08');
  if (conflict?.wms) patch('wh-pallet-08', { wms: { ...conflict.wms, zoneId: 'store-nutriva' }, zoneId: 'packing', floorId: 'metro-g', ...pointIn('packing', rand) });
  const second = assets.find((asset) => asset.id === 'wh-pallet-14');
  if (second?.wms) patch('wh-pallet-14', { wms: { ...second.wms, zoneId: 'shipping' } });
  patch('wh-forklift-02', { battery: 12 });
  patch('wh-scanner-05', { lastSeenAt: now - 2 * HOUR - 40 * MIN });
  patch('wh-forklift-04', { lifecycle: 'maintenance', lastServiceAt: now - 95 * DAY });
  // Ignition: two at work, one idling on a flat battery, the one in the workshop switched off.
  const shift = now - new Date(now).setHours(6, 0, 0, 0);
  patch('wh-forklift-01', { power: { state: 'moving', since: now - 38 * MIN, onMsToday: Math.max(0, shift - 50 * MIN) } });
  patch('wh-forklift-02', { power: { state: 'idle', since: now - 12 * MIN, onMsToday: Math.max(0, shift - 2 * HOUR) } });
  patch('wh-forklift-03', { power: { state: 'moving', since: now - 7 * MIN, onMsToday: Math.max(0, shift - 3 * HOUR) } });
  patch('wh-forklift-04', { power: { state: 'off', since: now - 26 * HOUR, onMsToday: 0 } });
  checkout('wh-scanner-01', 'Faisal Khan', 'Picker', 'Picking', 9, -1);
  checkout('wh-tool-02', 'Kamran Ali', 'Technician', 'Maintenance', 26, 22);

  // Work orders: open jobs for assets in maintenance, preventive jobs ahead, and some history.
  const order = (assetId: string, kind: WorkOrder['kind'], title: string, status: WorkOrder['status'], dueInDays: number, assignee: string, extra: Partial<WorkOrder> = {}): void => {
    workOrders.push({ id: `wo-${workOrders.length + 1}`, assetId, kind, title, status, dueAt: now + dueInDays * DAY, assignee, createdAt: now - 6 * DAY, ...extra });
  };
  order('hs-infusion-pump-09', 'corrective', 'Occlusion alarm fires at normal pressure', 'in-progress', 1, 'Biomed — Kamal Raza');
  order('hs-bed-11', 'corrective', 'Head-section actuator jammed', 'scheduled', 2, 'Biomed — Kamal Raza');
  order('hs-defibrillator-02', 'preventive', 'Quarterly energy delivery test', 'scheduled', -6, 'Biomed — Nadia Iqbal');
  order('hs-ventilator-02', 'calibration', 'Flow sensor calibration', 'scheduled', 8, 'Hamilton field service');
  order('hs-monitor-01', 'preventive', 'Six-monthly safety check', 'done', -20, 'Biomed — Nadia Iqbal', { completedAt: now - 19 * DAY, cost: 4_500 });
  order('hs-bed-02', 'corrective', 'Replaced castor brake', 'done', -41, 'Biomed — Kamal Raza', { completedAt: now - 40 * DAY, cost: 12_000 });
  order('wh-forklift-04', 'corrective', 'Hydraulic leak on mast', 'in-progress', 0, 'STILL service desk');
  order('wh-forklift-01', 'preventive', '250-hour service', 'scheduled', 5, 'Kamran Ali');
  order('wh-container-02', 'preventive', 'Annual pressure test', 'done', -60, 'Kamran Ali', { completedAt: now - 58 * DAY, cost: 7_800 });

  disposals.push(
    { id: 'dp-1', assetId: 'hs-stretcher-06', reason: 'Frame cracked beyond repair; failed load test', method: 'scrap', requestedBy: 'Kamal Raza', requestedAt: now - 2 * DAY, status: 'requested' },
    { id: 'dp-2', assetId: 'hs-wheelchair-10', reason: 'End of life, replaced under 2025 plan', method: 'donate', requestedBy: 'Sana Riaz', requestedAt: now - 30 * DAY, status: 'completed', decidedBy: 'Ali Mujtaba', decidedAt: now - 28 * DAY, completedAt: now - 21 * DAY, recovered: 0 },
  );
  audit.push(
    { id: 'au-dp-1', assetId: 'hs-stretcher-06', at: now - 2 * DAY, actor: 'Kamal Raza', action: 'disposal', detail: 'Disposal requested: scrap' },
    { id: 'au-dp-2', assetId: 'hs-wheelchair-10', at: now - 21 * DAY, actor: 'Ali Mujtaba', action: 'retired', detail: 'Donated and retired' },
  );

  const facilityOf = (zoneId: string) => FLOORS.find((floor) => floor.id === zoneById.get(zoneId)!.floorId)!.facilityId;
  const person = (id: string, name: string, role: Person['role'], detail: string, zoneId: string, allowed?: string[], contact?: string, battery = 80): Person => {
    const area = zoneById.get(zoneId)!;
    return { id, facilityId: facilityOf(zoneId), name, role, detail, tagId: `UWB-P${id.slice(-3)}`, tech: 'uwb', floorId: area.floorId, zoneId, ...pointIn(zoneId, rand), lastSeenAt: now - 30_000, battery, allowedZoneIds: allowed, contact };
  };
  // Staff badges are passive RFID: they sit where a doorway reader last read them, with no battery.
  const personVisits: PersonVisit[] = [];
  const staff = (id: string, name: string, detail: string, rounds: string[]): Person => {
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
    const at = entered;
    return { id, facilityId: facilityOf(rounds[0]), name, role: 'staff', detail, tagId: `RFID-S${id.slice(-3)}`, tech: 'rfid', readerId: readerIn(rounds[0]), rounds, floorId: area.floorId, zoneId: rounds[0], ...readerSpot(rounds[0], rand), lastSeenAt: at, battery: null };
  };
  const people: Person[] = [
    person('pat-001', 'M. Farooq', 'patient', 'ICU · Bed 3', 'icu', ['icu']),
    person('pat-002', 'Zainab Bibi', 'patient', 'Ward A · Bed 7 · dementia care', 'corridor-1', ['ward-a'], 'Son — 0300 555 0142'),
    person('pat-003', 'Rashid Mehmood', 'patient', 'Ward A · Bed 2', 'ward-a', ['ward-a', 'corridor-1']),
    person('pat-004', 'Nasreen Akhtar', 'patient', 'Ward B · Bed 5 · post-op', 'ward-b', ['ward-b']),
    person('pat-005', 'Ahmed Raza', 'patient', 'Day Care · Chair 4', 'daycare', ['daycare', 'radiology', 'corridor-g']),
    person('pat-006', 'Child — Aliya (6)', 'patient', 'Ward B · Paediatric bay', 'ward-b', ['ward-b'], 'Mother — 0321 555 0199', 18),
    staff('stf-001', STAFF[0], 'Staff Nurse', ['icu', 'nurses', 'corridor-1']),
    staff('stf-002', STAFF[1], 'Consultant', ['er', 'radiology', 'corridor-g']),
    staff('stf-003', STAFF[2], 'Ward Clerk', ['nurses', 'ward-a']),
    staff('stf-004', STAFF[3], 'Charge Nurse', ['ward-b', 'nurses', 'corridor-1']),
    staff('stf-005', STAFF[4], 'Porter', ['lobby', 'corridor-g', 'er', 'store']),
    staff('stf-101', 'Kamran Ali', 'Shift Supervisor', ['receiving', 'aisle', 'shipping']),
    staff('stf-102', 'Faisal Khan', 'Picker', ['picking', 'store-nutriva', 'store-urban']),
    staff('stf-103', 'Nadia Hussain', 'Packer', ['packing', 'picking']),
    staff('stf-104', 'Tariq Mehmood', 'Forklift Driver', ['receiving', 'aisle', 'shipping']),
    staff('stf-105', 'Saima Iqbal', 'Dock Loader', ['shipping', 'receiving']),
    staff('stf-106', 'Javed Akram', 'Security Guard', ['aisle', 'receiving', 'shipping']),
  ];

  const safetyZones: SafetyZone[] = [
    { id: 'sz-1', facilityId: 'alshifa', name: 'Ventilators stay in critical areas', rule: 'keep-in', zoneIds: ['icu', 'ot1', 'ot2', 'biomed'], categories: ['ventilator'], appliesTo: 'assets', active: true, notify: { recipients: ['Biomedical team', 'Charge nurse'], channels: ['app', 'sms'] } },
    { id: 'sz-2', facilityId: 'alshifa', name: 'No wheelchairs in theatres', rule: 'keep-out', zoneIds: ['ot1', 'ot2'], categories: ['wheelchair', 'stretcher'], appliesTo: 'assets', active: true, notify: { recipients: ['Charge nurse'], channels: ['app'] } },
    { id: 'sz-3', facilityId: 'alshifa', name: 'Pharmacy restricted', rule: 'keep-out', zoneIds: ['pharmacy'], categories: [], appliesTo: 'people', active: true, notify: { recipients: ['Security desk', 'Charge nurse'], channels: ['app', 'sms', 'email'] } },
    { id: 'sz-4', facilityId: 'metro', name: 'Forklifts off packing floor', rule: 'keep-out', zoneIds: ['packing'], categories: ['forklift'], appliesTo: 'assets', active: true, notify: { recipients: ['Shift supervisor', 'Safety officer'], channels: ['app', 'sms'] } },
    { id: 'sz-5', facilityId: 'metro', name: 'Equipment Yard: authorised staff only', rule: 'keep-out', zoneIds: ['yard'], categories: [], appliesTo: 'people', active: true, notify: { recipients: ['Security desk', 'Shift supervisor'], channels: ['app', 'sms'] } },
  ];

  return { readers: seedReaders(now), assets, movements, audit, workOrders, disposals, people, personVisits, safetyZones };
}

export const LIFECYCLES: readonly Lifecycle[] = ['available', 'in_use', 'maintenance', 'pending_disposal', 'retired'];
