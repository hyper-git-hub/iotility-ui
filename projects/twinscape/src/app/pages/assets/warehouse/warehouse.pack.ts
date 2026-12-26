import { CategoryMeta, CategorySpec, FacilityPack, PackScenario, SeedContext } from '../workspace/at.pack';
import { AtFloor, Facility, Zone, ZoneKind } from '../workspace/at.model';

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

const FLOORS: readonly AtFloor[] = [{ id: 'metro-g', facilityId: 'metro', label: 'Warehouse floor', level: 0, width: 120, height: 70 }];

const zone = (floorId: string, id: string, name: string, kind: ZoneKind, x: number, y: number, w: number, h: number): Zone => ({ id, floorId, name, kind, x, y, w, h });

const ZONES: readonly Zone[] = [
  zone('metro-g', 'receiving', 'Receiving Dock', 'receiving', 0, 0, 30, 30),
  zone('metro-g', 'storage-a', 'Storage A', 'storage', 30, 0, 45, 30),
  zone('metro-g', 'storage-b', 'Storage B', 'storage', 75, 0, 45, 30),
  zone('metro-g', 'aisle', 'Main Aisle', 'corridor', 0, 30, 120, 8),
  zone('metro-g', 'picking', 'Picking', 'picking', 0, 38, 35, 32),
  zone('metro-g', 'packing', 'Packing', 'packing', 35, 38, 30, 32),
  zone('metro-g', 'shipping', 'Shipping Dock', 'shipping', 65, 38, 30, 32),
  zone('metro-g', 'yard', 'Yard', 'yard', 95, 38, 25, 32),
];

const SPECS: readonly CategorySpec[] = [
  { category: 'pallet', label: 'Pallet', count: 30, zones: ['storage-a', 'storage-b', 'picking', 'packing', 'receiving', 'shipping'], tech: 'rfid', model: 'EUR-1 1200×800', maker: 'EPAL', cost: 6_500, serviceEveryDays: null },
  { category: 'cage', label: 'Roll Cage', count: 8, zones: ['picking', 'packing', 'shipping'], tech: 'rfid', model: 'RC-4 Nestable', maker: 'Logistiq', cost: 38_000, serviceEveryDays: null },
  { category: 'container', label: 'Bulk Container', count: 4, zones: ['receiving', 'storage-a', 'storage-b'], tech: 'ble', model: 'IBC 1000 L', maker: 'Schütz', cost: 72_000, serviceEveryDays: 365 },
  { category: 'forklift', label: 'Forklift', count: 4, zones: ['receiving', 'aisle', 'shipping', 'yard'], tech: 'ble', critical: true, model: 'RX20-16', maker: 'STILL', cost: 5_400_000, serviceEveryDays: 90 },
  { category: 'scanner', label: 'Handheld Scanner', count: 6, zones: ['receiving', 'picking', 'packing', 'shipping'], tech: 'ble', model: 'TC52', maker: 'Zebra', cost: 260_000, serviceEveryDays: null },
  { category: 'tool', label: 'Tool Kit', count: 4, zones: ['yard', 'receiving'], tech: 'barcode', model: 'Maintenance kit M2', maker: 'Bosch', cost: 95_000, serviceEveryDays: null },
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
  const { now, patch, move, checkout, order, find } = ctx;
  move('wh-pallet-03', 'storage-b');
  const conflict = find('wh-pallet-08');
  if (conflict?.wms) patch('wh-pallet-08', { wms: { ...conflict.wms, zoneId: 'storage-a' }, zoneId: 'packing', floorId: 'metro-g', ...ctx.pointIn('packing') });
  const second = find('wh-pallet-14');
  if (second?.wms) patch('wh-pallet-14', { wms: { ...second.wms, zoneId: 'shipping' } });
  patch('wh-forklift-02', { battery: 12 });
  patch('wh-scanner-05', { lastSeenAt: now - 2 * HOUR - 40 * MIN });
  patch('wh-scanner-06', { lastSeenAt: now - 3 * DAY - 4 * HOUR }); // long gone: a disposal candidate
  patch('wh-forklift-04', { lifecycle: 'maintenance', lastServiceAt: now - 95 * DAY });
  // Ignition: two at work, one idling on a flat battery, the one in the workshop switched off.
  const shift = now - new Date(now).setHours(6, 0, 0, 0);
  patch('wh-forklift-01', { power: { state: 'moving', since: now - 38 * MIN, onMsToday: Math.max(0, shift - 50 * MIN) } });
  patch('wh-forklift-02', { power: { state: 'idle', since: now - 12 * MIN, onMsToday: Math.max(0, shift - 2 * HOUR) } });
  patch('wh-forklift-03', { power: { state: 'moving', since: now - 7 * MIN, onMsToday: Math.max(0, shift - 3 * HOUR) } });
  patch('wh-forklift-04', { power: { state: 'off', since: now - 26 * HOUR, onMsToday: 0 } });
  checkout('wh-scanner-01', 'Faisal Khan', 'Picker', 'Picking', 9, -1);
  checkout('wh-tool-02', 'Kamran Ali', 'Technician', 'Maintenance', 26, 22);

  order('wh-forklift-04', 'corrective', 'Hydraulic leak on mast', 'in-progress', 0, 'STILL service desk');
  order('wh-forklift-01', 'preventive', '250-hour service', 'scheduled', 5, 'Kamran Ali');
  order('wh-container-02', 'preventive', 'Annual pressure test', 'done', -60, 'Kamran Ali', { completedAt: now - 58 * DAY, cost: 7_800 });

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
    ],
    safetyZones: [
      { id: 'sz-4', facilityId: 'metro', name: 'Forklifts off packing floor', rule: 'keep-out', zoneIds: ['packing'], categories: ['forklift'], appliesTo: 'assets', active: true, notify: { recipients: ['Shift supervisor', 'Safety officer'], channels: ['app', 'sms'] } },
      { id: 'sz-5', facilityId: 'metro', name: 'Yard: authorised staff only', rule: 'keep-out', zoneIds: ['yard'], categories: [], appliesTo: 'people', active: true, notify: { recipients: ['Security desk', 'Shift supervisor'], channels: ['app', 'sms'] } },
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
