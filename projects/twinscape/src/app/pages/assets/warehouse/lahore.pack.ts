import { CategorySpec, FacilityPack, PackScenario, SeedContext } from '../workspace/at.pack';
import { AtFloor, Facility, Zone, ZoneKind } from '../workspace/at.model';
import { WAREHOUSE_CATEGORIES, WAREHOUSE_RECIPIENTS } from './warehouse.pack';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const FACILITY: Facility = {
  id: 'lahore-dc',
  name: 'Lahore Distribution Centre',
  short: 'Lahore DC',
  kind: 'warehouse',
  address: 'Sundar Industrial Estate, Lahore',
  timeZone: 'Asia/Karachi',
  zoneLabel: 'PKT · UTC+5',
  currency: 'PKR',
};

const FLOORS: readonly AtFloor[] = [{ id: 'lahore-dc-g', facilityId: 'lahore-dc', label: 'Warehouse floor', level: 0, width: 110, height: 70 }];

const zone = (id: string, name: string, kind: ZoneKind, x: number, y: number, w: number, h: number): Zone => ({ id, floorId: 'lahore-dc-g', name, kind, x, y, w, h });

// Zone ids carry the site prefix: readers and movements key on them across every facility.
const ZONES: readonly Zone[] = [
  zone('lhr-inbound', 'Inbound Dock', 'receiving', 0, 0, 25, 28),
  zone('lhr-cold', 'Cold Store', 'storage', 25, 0, 30, 28),
  zone('lhr-rack-a', 'Rack Aisle A', 'storage', 55, 0, 30, 28),
  zone('lhr-rack-b', 'Rack Aisle B', 'storage', 85, 0, 25, 28),
  zone('lhr-aisle', 'Cross Aisle', 'corridor', 0, 28, 110, 8),
  zone('lhr-picking', 'Pick Face', 'picking', 0, 36, 35, 34),
  zone('lhr-packing', 'Packing', 'packing', 35, 36, 25, 34),
  zone('lhr-dispatch', 'Dispatch Dock', 'shipping', 60, 36, 30, 34),
  zone('lhr-charging', 'Charging Bay', 'yard', 90, 36, 20, 34),
];

const SPECS: readonly CategorySpec[] = [
  { category: 'pallet', label: 'Pallet', count: 24, zones: ['lhr-cold', 'lhr-rack-a', 'lhr-rack-b', 'lhr-picking', 'lhr-inbound', 'lhr-dispatch'], tech: 'rfid', model: 'EUR-1 1200×800', maker: 'EPAL', cost: 6_500, serviceEveryDays: null },
  { category: 'cage', label: 'Roll Cage', count: 6, zones: ['lhr-picking', 'lhr-packing', 'lhr-dispatch'], tech: 'rfid', model: 'RC-4 Nestable', maker: 'Logistiq', cost: 38_000, serviceEveryDays: null },
  { category: 'container', label: 'Bulk Container', count: 3, zones: ['lhr-inbound', 'lhr-cold'], tech: 'ble', model: 'IBC 1000 L', maker: 'Schütz', cost: 72_000, serviceEveryDays: 365 },
  { category: 'forklift', label: 'Forklift', count: 3, zones: ['lhr-inbound', 'lhr-aisle', 'lhr-charging'], tech: 'ble', critical: true, model: 'FM-X 14', maker: 'Jungheinrich', cost: 4_900_000, serviceEveryDays: 90 },
  { category: 'scanner', label: 'Handheld Scanner', count: 5, zones: ['lhr-inbound', 'lhr-picking', 'lhr-packing', 'lhr-dispatch'], tech: 'ble', model: 'MC3300', maker: 'Zebra', cost: 240_000, serviceEveryDays: null },
  { category: 'tool', label: 'Tool Kit', count: 3, zones: ['lhr-charging', 'lhr-inbound'], tech: 'barcode', model: 'Maintenance kit M2', maker: 'Bosch', cost: 95_000, serviceEveryDays: null },
];

/** A forklift on the pick face, a pallet out of the cold chain, WMS out of step, a scanner gone quiet. */
function scenario(ctx: SeedContext): PackScenario {
  const { now, patch, move, checkout, order, find } = ctx;
  move('lh-forklift-02', 'lhr-picking'); // keep-out breach
  move('lh-pallet-01', 'lhr-dispatch'); // cold-store pallet left on the dock
  const conflict = find('lh-pallet-07');
  if (conflict?.wms) patch('lh-pallet-07', { wms: { ...conflict.wms, zoneId: 'lhr-rack-a' }, zoneId: 'lhr-packing', floorId: 'lahore-dc-g', ...ctx.pointIn('lhr-packing') });
  patch('lh-scanner-03', { lastSeenAt: now - 3 * HOUR - 5 * MIN });
  patch('lh-scanner-05', { battery: 4, lastSeenAt: now - 2 * DAY - 6 * HOUR }); // dead tag: a disposal candidate
  patch('lh-container-02', { battery: 15 });
  const shift = now - new Date(now).setHours(6, 0, 0, 0);
  patch('lh-forklift-01', { power: { state: 'moving', since: now - 21 * MIN, onMsToday: Math.max(0, shift - 70 * MIN) } });
  patch('lh-forklift-02', { power: { state: 'moving', since: now - 4 * MIN, onMsToday: Math.max(0, shift - 2 * HOUR) } });
  patch('lh-forklift-03', { power: { state: 'off', since: now - 3 * HOUR, onMsToday: Math.max(0, shift - 4 * HOUR) } });
  checkout('lh-scanner-01', 'Asad Butt', 'Picker', 'Picking', 6, 2);
  checkout('lh-tool-01', 'Zubair Anwar', 'Technician', 'Maintenance', 30, -4);

  order('lh-forklift-03', 'preventive', '500-hour service', 'scheduled', 3, 'Jungheinrich service');
  order('lh-container-01', 'calibration', 'Temperature probe calibration', 'scheduled', -2, 'Zubair Anwar');
  order('lh-forklift-01', 'corrective', 'Replaced fork tip', 'done', -25, 'Zubair Anwar', { completedAt: now - 24 * DAY, cost: 18_000 });

  patch('lh-cage-06', { lifecycle: 'pending_disposal' });
  ctx.dispose(
    { id: 'dp-lh-1', assetId: 'lh-cage-06', reason: 'Damaged beyond use: base frame bent', method: 'recycle', requestedBy: 'Zubair Anwar', requestedAt: now - 3 * DAY, status: 'requested' },
    { actor: 'Zubair Anwar', action: 'disposal', detail: 'Disposal requested: recycle', at: now - 3 * DAY },
  );

  const { staff } = ctx;
  return {
    people: [
      staff('stf-201', 'Rehan Javed', 'Shift Supervisor', ['lhr-inbound', 'lhr-aisle', 'lhr-dispatch']),
      staff('stf-202', 'Asad Butt', 'Picker', ['lhr-picking', 'lhr-rack-a', 'lhr-rack-b']),
      staff('stf-203', 'Mariam Ilyas', 'Packer', ['lhr-packing', 'lhr-picking']),
      staff('stf-204', 'Shahid Nawaz', 'Forklift Operator', ['lhr-inbound', 'lhr-aisle', 'lhr-charging']),
      staff('stf-205', 'Hamza Riaz', 'Cold Store Operator', ['lhr-cold', 'lhr-inbound']),
    ],
    safetyZones: [
      { id: 'sz-6', facilityId: 'lahore-dc', name: 'No forklifts on the pick face', rule: 'keep-out', zoneIds: ['lhr-picking'], categories: ['forklift'], appliesTo: 'assets', active: true, notify: { recipients: ['Shift supervisor', 'Safety officer'], channels: ['app', 'sms'] } },
      { id: 'sz-7', facilityId: 'lahore-dc', name: 'Cold Store: authorised staff only', rule: 'keep-out', zoneIds: ['lhr-cold'], categories: [], appliesTo: 'people', active: true, notify: { recipients: ['Security desk', 'Warehouse Manager'], channels: ['app', 'email'] } },
    ],
  };
}

/** Second warehouse: a cold-chain distribution centre. */
export const LAHORE_PACK: FacilityPack = {
  facility: FACILITY,
  floors: FLOORS,
  zones: ZONES,
  prefix: 'lh',
  numberBase: 2040,
  specs: SPECS,
  categories: WAREHOUSE_CATEGORIES,
  notifyRecipients: WAREHOUSE_RECIPIENTS,
  ownerOf: () => 'Lahore DC',
  readerTech: (z) => (z.kind === 'receiving' || z.kind === 'shipping' ? 'rfid' : 'ble'),
  offlineReaders: { 'lhr-charging': 75 },
  scenario,
};
