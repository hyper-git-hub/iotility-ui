import { CategoryMeta, CategorySpec, FacilityPack, PackScenario, SeedContext } from '../workspace/at.pack';
import { AtFloor, Facility, Zone, ZoneKind } from '../workspace/at.model';
import { across, bays, down } from './survey';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const FACILITY: Facility = {
  id: 'metro',
  name: 'Metro Logistics Hub',
  short: 'Metro Logistics',
  kind: 'warehouse',
  address: 'Industrial Zone I-9, Islamabad',
  timeZone: 'Asia/Karachi',
  zoneLabel: 'PKT · UTC+5',
  currency: 'PKR',
};

/** Doorways as surveyed: six inbound bays on the west wall, five outbound on the south, wide portals for trucks. */
const OPENINGS = [
  ...bays(6, (offset) => down('dock', 0, 4 + offset, 4)),
  ...bays(5, (offset) => across('dock', 110 + offset, 110, 4)),
  // North side onto the main aisle.
  across('passage', 14, 48, 8), across('passage', 44, 48, 6), across('passage', 62, 48, 7), across('passage', 93, 48, 7),
  across('passage', 108, 48, 7), across('passage', 139, 48, 7), across('double-door', 168, 48, 4.4, 'hazmat'),
  down('double-door', 150, 12, 5, 'cold'), down('door', 36, 10, 2.6, 'quality'), across('door', 50, 22, 2.6, 'returns'),
  // South side.
  across('passage', 8, 58, 7), across('passage', 36, 58, 7), across('passage', 62, 58, 7), across('passage', 92, 58, 8),
  across('passage', 121, 58, 8), across('passage', 150, 58, 7), across('passage', 165, 58, 4),
  across('passage', 64, 88, 6), down('passage', 84, 70, 6), down('passage', 84, 96, 6), down('passage', 108, 80, 8),
  across('double-door', 152, 84, 4.4, 'workshop'), down('door', 164, 98, 2.6, 'workshop'),
  down('door', 170, 71, 2.6, 'ops-office'), down('door', 170, 90, 2.6, 'break-room'), down('door', 170, 102, 2.6, 'server-room'),
  // Daylight for the rooms people sit in.
  down('window', 190, 60.5, 6.5), down('window', 190, 70, 6.5), down('window', 190, 82, 9), across('window', 41, 0, 11),
];

const FLOORS: readonly AtFloor[] = [{ id: 'metro-g', facilityId: 'metro', label: 'Warehouse floor', level: 0, width: 190, height: 110, openings: OPENINGS }];

const zone = (floorId: string, id: string, name: string, kind: ZoneKind, x: number, y: number, w: number, h: number): Zone => ({ id, floorId, name, kind, x, y, w, h });

/** Goods flow clockwise: in on the west docks, through storage and picking, out on the south docks. */
const ZONES: readonly Zone[] = [
  zone('metro-g', 'receiving', 'Inbound Dock', 'receiving', 0, 0, 36, 48),
  zone('metro-g', 'quality', 'Quality Control', 'quality', 36, 0, 22, 22),
  zone('metro-g', 'returns', 'Returns', 'quality', 36, 22, 22, 26),
  zone('metro-g', 'storage-a', 'Pallet Racking A', 'storage', 58, 0, 46, 48),
  zone('metro-g', 'storage-b', 'Pallet Racking B', 'storage', 104, 0, 46, 48),
  zone('metro-g', 'cold', 'Cold Store 2–8 °C', 'storage', 150, 0, 40, 28),
  zone('metro-g', 'hazmat', 'Hazmat Store', 'storage', 150, 28, 40, 20),
  zone('metro-g', 'aisle', 'Main Aisle', 'corridor', 0, 48, 190, 10),
  zone('metro-g', 'picking', 'Case Picking', 'picking', 0, 58, 50, 52),
  zone('metro-g', 'packing', 'Packing & Labelling', 'packing', 50, 58, 34, 30),
  zone('metro-g', 'kitting', 'Kitting', 'packing', 50, 88, 34, 22),
  zone('metro-g', 'staging', 'Dispatch Staging', 'shipping', 84, 58, 24, 52),
  zone('metro-g', 'shipping', 'Outbound Dock', 'shipping', 108, 58, 36, 52),
  zone('metro-g', 'yard', 'Forklift Charging', 'yard', 144, 58, 20, 26),
  zone('metro-g', 'workshop', 'Maintenance Workshop', 'workshop', 144, 84, 20, 26),
  zone('metro-g', 'staff-corridor', 'Staff Corridor', 'corridor', 164, 58, 6, 52),
  zone('metro-g', 'ops-office', 'Operations Office', 'office', 170, 58, 20, 20),
  zone('metro-g', 'break-room', 'Break Room', 'breakroom', 170, 78, 20, 18),
  zone('metro-g', 'server-room', 'Server Room', 'server', 170, 96, 20, 14),
];

const SPECS: readonly CategorySpec[] = [
  { category: 'pallet', label: 'Pallet', count: 72, zones: ['storage-a', 'storage-b', 'storage-a', 'storage-b', 'receiving', 'shipping', 'staging', 'picking', 'cold', 'packing', 'storage-b', 'returns'], tech: 'rfid', model: 'EUR-1 1200×800', maker: 'EPAL', cost: 6_500 },
  { category: 'cage', label: 'Roll Cage', count: 14, zones: ['picking', 'packing', 'shipping', 'staging', 'kitting'], tech: 'rfid', model: 'RC-4 Nestable', maker: 'Logistiq', cost: 38_000 },
  { category: 'container', label: 'Bulk Container', count: 8, zones: ['receiving', 'storage-a', 'storage-b', 'hazmat'], tech: 'ble', model: 'IBC 1000 L', maker: 'Schütz', cost: 72_000 },
  {
    category: 'forklift', label: 'Forklift', count: 8, zones: ['receiving', 'aisle', 'shipping', 'yard', 'storage-a', 'storage-b', 'staging', 'yard'], tech: 'ble', critical: true, model: 'RX20-16', maker: 'STILL', cost: 5_400_000,
    names: ['Counterbalance FL-01', 'Counterbalance FL-02', 'Counterbalance FL-03', 'Counterbalance FL-04', 'Reach Truck RT-05', 'Reach Truck RT-06', 'Reach Truck RT-07', 'Reach Truck RT-08'],
  },
  { category: 'scanner', label: 'Handheld Scanner', count: 12, zones: ['receiving', 'picking', 'packing', 'shipping', 'quality', 'returns', 'kitting'], tech: 'ble', model: 'TC52', maker: 'Zebra', cost: 260_000 },
  {
    category: 'tool', label: 'Tool Kit', count: 6, zones: ['workshop', 'receiving', 'workshop', 'yard'], tech: 'barcode', model: 'GSR 18V kit', maker: 'Bosch', cost: 95_000,
    names: ['Drill Driver Kit', 'Dock Leveller Kit', 'Electrical Test Kit', 'Battery Service Kit', 'Racking Repair Kit', 'Pallet Strapping Kit'],
  },
];

export const WAREHOUSE_CATEGORIES: Readonly<Record<string, CategoryMeta>> = {
  pallet: { label: 'Pallet', icon: 'pallet' },
  cage: { label: 'Roll cage', icon: 'rollCage' },
  container: { label: 'Container', icon: 'container' },
  forklift: { label: 'Forklift', icon: 'forklift' },
  scanner: { label: 'Handheld scanner', icon: 'scanner' },
  tool: { label: 'Tool kit', icon: 'wrench' },
};

export const WAREHOUSE_RECIPIENTS: readonly string[] = ['Security desk', 'Shift supervisor', 'Safety officer', 'Warehouse Manager'];

/** A pallet put away in the wrong storage, WMS out of step, a forklift running flat. */
function scenario(ctx: SeedContext): PackScenario {
  const { now, patch, move, checkout, find } = ctx;
  move('wh-pallet-03', 'storage-b');
  const conflict = find('wh-pallet-08');
  if (conflict?.wms) patch('wh-pallet-08', { wms: { ...conflict.wms, zoneId: 'storage-a' }, zoneId: 'packing', floorId: 'metro-g', ...ctx.pointIn('packing') });
  const second = find('wh-pallet-14');
  if (second?.wms) patch('wh-pallet-14', { wms: { ...second.wms, zoneId: 'shipping' } });
  patch('wh-forklift-02', { battery: 12 });
  patch('wh-scanner-05', { lastSeenAt: now - 2 * HOUR - 40 * MIN });
  patch('wh-scanner-06', { lastSeenAt: now - 3 * DAY - 4 * HOUR }); // long gone: a disposal candidate
  // Motion from the forklifts' tags: half on the move, half parked.
  patch('wh-forklift-01', { motion: { state: 'moving', since: now - 38 * MIN } });
  patch('wh-forklift-02', { motion: { state: 'stationary', since: now - 12 * MIN } });
  patch('wh-forklift-03', { motion: { state: 'moving', since: now - 7 * MIN } });
  patch('wh-forklift-04', { motion: { state: 'stationary', since: now - 26 * HOUR } });
  patch('wh-forklift-05', { motion: { state: 'moving', since: now - 16 * MIN } });
  patch('wh-forklift-06', { motion: { state: 'stationary', since: now - 41 * MIN } });
  patch('wh-forklift-07', { motion: { state: 'moving', since: now - 3 * MIN } });
  patch('wh-forklift-08', { motion: { state: 'stationary', since: now - 2 * HOUR } });
  checkout('wh-scanner-01', 'Faisal Khan', 'Picker', 'Picking', 9, -1);
  checkout('wh-tool-02', 'Kamran Ali', 'Technician', 'Engineering', 26, 22);


  // The demo's retired scanner, so the disposal workflow has a finished case.
  patch('wh-scanner-04', { lifecycle: 'retired' });
  ctx.dispose(
    { id: 'dp-wh-1', assetId: 'wh-scanner-04', reason: 'End of life: screen cracked, replaced with new unit', method: 'scrap', requestedBy: 'Kamran Ali', requestedAt: now - 18 * DAY, status: 'completed', decidedBy: 'Imran Sheikh', decidedAt: now - 17 * DAY, completedAt: now - 16 * DAY, recovered: 0 },
    { actor: 'Imran Sheikh', action: 'retired', detail: 'Scrapped and retired', at: now - 16 * DAY },
  );

  const { staff } = ctx;
  return {
    people: [
      staff('stf-101', 'Kamran Ali', 'Shift Supervisor', ['receiving', 'aisle', 'shipping']),
      staff('stf-102', 'Faisal Khan', 'Picker', ['picking', 'storage-a', 'storage-b']),
      staff('stf-103', 'Nadia Hussain', 'Packer', ['packing', 'picking']),
      staff('stf-104', 'Tariq Mehmood', 'Forklift Operator', ['receiving', 'aisle', 'shipping']),
      staff('stf-105', 'Saima Iqbal', 'Dock Loader', ['shipping', 'receiving']),
      staff('stf-106', 'Javed Akram', 'Security Guard', ['aisle', 'receiving', 'shipping']),
      staff('stf-107', 'Hina Qureshi', 'Quality Inspector', ['quality', 'returns', 'receiving']),
      staff('stf-108', 'Bilal Ahmed', 'Returns Clerk', ['returns', 'quality']),
      staff('stf-109', 'Usman Raza', 'Reach Truck (Forklift) Operator', ['storage-a', 'storage-b', 'aisle']),
      staff('stf-110', 'Ayesha Siddiqui', 'Operations Planner', ['ops-office', 'break-room']),
      staff('stf-111', 'Imran Sheikh', 'Warehouse Manager', ['ops-office', 'aisle', 'shipping']),
      staff('stf-112', 'Rabia Noor', 'Kitting Operator', ['kitting', 'packing', 'break-room']),
      staff('stf-113', 'Adeel Mirza', 'Maintenance Technician', ['workshop', 'yard']),
      staff('stf-114', 'Waqas Haider', 'Picker', ['picking', 'packing', 'break-room']),
    ],
    safetyZones: [
      { id: 'sz-4', facilityId: 'metro', name: 'Forklifts off packing floor', rule: 'keep-out', zoneIds: ['packing'], categories: ['forklift'], appliesTo: 'assets', active: true, notify: { recipients: ['Shift supervisor', 'Safety officer'], channels: ['app', 'sms'] } },
      { id: 'sz-5', facilityId: 'metro', name: 'Hazmat Store: authorised staff only', rule: 'keep-out', zoneIds: ['hazmat'], categories: [], appliesTo: 'people', active: true, notify: { recipients: ['Security desk', 'Shift supervisor'], channels: ['app', 'sms'] } },
    ],
  };
}

/** Warehouse: pallets, forklifts and zone-compliance tracking. */
export const WAREHOUSE_PACK: FacilityPack = {
  facility: FACILITY,
  floors: FLOORS,
  zones: ZONES,
  prefix: 'wh',
  numberBase: 1040,
  specs: SPECS,
  categories: WAREHOUSE_CATEGORIES,
  notifyRecipients: WAREHOUSE_RECIPIENTS,
  ownerOf: () => 'Metro Logistics',
  readerTech: (z) => (z.kind === 'receiving' || z.kind === 'shipping' ? 'rfid' : 'ble'),
  offlineReaders: { yard: 190 },
  scenario,
};
