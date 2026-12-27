import { CategorySpec, FacilityPack, PackScenario, SeedContext } from '../workspace/at.pack';
import { AtFloor, Facility, Zone, ZoneKind } from '../workspace/at.model';
import { across, bays, down } from './survey';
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

const OPENINGS = [
  ...bays(5, (offset) => down('dock', 0, 4 + offset, 4)),
  ...bays(5, (offset) => across('dock', 72 + offset, 90, 4)),
  // North side onto the cross aisle; the chilled rooms sit behind doors.
  across('passage', 11, 40, 8), across('double-door', 47, 40, 5, 'lhr-cold'), across('double-door', 79, 40, 5, 'lhr-freezer'), down('double-door', 70, 18, 5, 'lhr-freezer'),
  across('passage', 104, 40, 7), across('passage', 132, 40, 7),
  // South side.
  across('passage', 7, 48, 7), across('passage', 30, 48, 7), across('passage', 53, 48, 7), across('passage', 84, 48, 8), across('passage', 112, 48, 7), across('passage', 126.6, 48, 3.8),
  down('passage', 44, 72, 6), down('passage', 70, 64, 7), across('double-door', 114, 70, 4.4, 'lhr-workshop'), down('door', 126, 82, 2.6, 'lhr-workshop'),
  down('door', 131, 58, 2.6, 'lhr-office'), down('door', 131, 71, 2.6, 'lhr-break'), down('door', 131, 83, 2.6, 'lhr-plant'),
  down('window', 150, 51, 10), down('window', 150, 67, 7),
];

const FLOORS: readonly AtFloor[] = [{ id: 'lahore-dc-g', facilityId: 'lahore-dc', label: 'Warehouse floor', level: 0, width: 150, height: 90, openings: OPENINGS }];

const zone = (id: string, name: string, kind: ZoneKind, x: number, y: number, w: number, h: number): Zone => ({ id, floorId: 'lahore-dc-g', name, kind, x, y, w, h });

// Zone ids carry the site prefix: readers and movements key on them across every facility.
const ZONES: readonly Zone[] = [
  zone('lhr-inbound', 'Inbound Dock', 'receiving', 0, 0, 30, 40),
  zone('lhr-cold', 'Cold Store 2–8 °C', 'storage', 30, 0, 40, 40),
  zone('lhr-freezer', 'Freezer −20 °C', 'storage', 70, 0, 24, 40),
  zone('lhr-rack-a', 'Ambient Racking A', 'storage', 94, 0, 28, 40),
  zone('lhr-rack-b', 'Ambient Racking B', 'storage', 122, 0, 28, 40),
  zone('lhr-aisle', 'Cross Aisle', 'corridor', 0, 40, 150, 8),
  zone('lhr-picking', 'Pick Face', 'picking', 0, 48, 44, 42),
  zone('lhr-packing', 'Packing & Labelling', 'packing', 44, 48, 26, 42),
  zone('lhr-dispatch', 'Dispatch Dock', 'shipping', 70, 48, 36, 42),
  zone('lhr-charging', 'Charging Bay', 'yard', 106, 48, 20, 22),
  zone('lhr-workshop', 'Maintenance Workshop', 'workshop', 106, 70, 20, 20),
  zone('lhr-staff', 'Staff Corridor', 'corridor', 126, 48, 5, 42),
  zone('lhr-office', 'Transport Office', 'office', 131, 48, 19, 16),
  zone('lhr-break', 'Break Room', 'breakroom', 131, 64, 19, 13),
  zone('lhr-plant', 'Control Room', 'server', 131, 77, 19, 13),
];

const SPECS: readonly CategorySpec[] = [
  { category: 'pallet', label: 'Pallet', count: 54, zones: ['lhr-cold', 'lhr-rack-a', 'lhr-rack-b', 'lhr-picking', 'lhr-inbound', 'lhr-dispatch', 'lhr-freezer', 'lhr-cold', 'lhr-rack-a'], tech: 'rfid', model: 'EUR-1 1200×800', maker: 'EPAL', cost: 6_500 },
  { category: 'cage', label: 'Roll Cage', count: 10, zones: ['lhr-picking', 'lhr-packing', 'lhr-dispatch'], tech: 'rfid', model: 'RC-4 Nestable', maker: 'Logistiq', cost: 38_000 },
  { category: 'container', label: 'Bulk Container', count: 5, zones: ['lhr-inbound', 'lhr-cold'], tech: 'ble', model: 'IBC 1000 L', maker: 'Schütz', cost: 72_000 },
  {
    category: 'forklift', label: 'Forklift', count: 6, zones: ['lhr-inbound', 'lhr-aisle', 'lhr-charging', 'lhr-rack-a', 'lhr-charging', 'lhr-rack-b'], tech: 'ble', critical: true, model: 'FM-X 14', maker: 'Jungheinrich', cost: 4_900_000,
    names: ['Reach Truck RT-21', 'Reach Truck RT-22', 'Reach Truck RT-23', 'Reach Truck RT-24', 'Counterbalance FL-25', 'Counterbalance FL-26'],
  },
  { category: 'scanner', label: 'Handheld Scanner', count: 9, zones: ['lhr-inbound', 'lhr-picking', 'lhr-packing', 'lhr-dispatch'], tech: 'ble', model: 'MC3300', maker: 'Zebra', cost: 240_000 },
  {
    category: 'tool', label: 'Tool Kit', count: 4, zones: ['lhr-workshop', 'lhr-inbound', 'lhr-workshop', 'lhr-charging'], tech: 'barcode', model: 'GSR 18V kit', maker: 'Bosch', cost: 95_000,
    names: ['Refrigeration Service Kit', 'Dock Leveller Kit', 'Electrical Test Kit', 'Battery Service Kit'],
  },
];

/** A forklift on the pick face, a pallet out of the cold chain, WMS out of step, a scanner gone quiet. */
function scenario(ctx: SeedContext): PackScenario {
  const { now, patch, move, checkout, find } = ctx;
  move('lh-forklift-02', 'lhr-picking'); // keep-out breach
  move('lh-pallet-01', 'lhr-dispatch'); // cold-store pallet left on the dock
  const conflict = find('lh-pallet-07');
  if (conflict?.wms) patch('lh-pallet-07', { wms: { ...conflict.wms, zoneId: 'lhr-rack-a' }, zoneId: 'lhr-packing', floorId: 'lahore-dc-g', ...ctx.pointIn('lhr-packing') });
  patch('lh-scanner-03', { lastSeenAt: now - 3 * HOUR - 5 * MIN });
  patch('lh-scanner-05', { battery: 4, lastSeenAt: now - 2 * DAY - 6 * HOUR }); // dead tag: a disposal candidate
  patch('lh-container-02', { battery: 15 });
  patch('lh-forklift-01', { motion: { state: 'moving', since: now - 21 * MIN } });
  patch('lh-forklift-02', { motion: { state: 'moving', since: now - 4 * MIN } });
  patch('lh-forklift-03', { motion: { state: 'stationary', since: now - 3 * HOUR } });
  patch('lh-forklift-04', { motion: { state: 'moving', since: now - 12 * MIN } });
  patch('lh-forklift-05', { motion: { state: 'stationary', since: now - 5 * HOUR } });
  patch('lh-forklift-06', { motion: { state: 'stationary', since: now - 34 * MIN } });
  checkout('lh-scanner-01', 'Asad Butt', 'Picker', 'Picking', 6, 2);
  checkout('lh-tool-01', 'Zubair Anwar', 'Technician', 'Engineering', 30, -4);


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
      staff('stf-206', 'Sadia Malik', 'Transport Planner', ['lhr-office', 'lhr-break']),
      staff('stf-207', 'Zubair Anwar', 'Maintenance Technician', ['lhr-workshop', 'lhr-charging']),
      staff('stf-208', 'Noman Tariq', 'Dock Loader', ['lhr-dispatch', 'lhr-break']),
      staff('stf-209', 'Iqra Shah', 'Picker', ['lhr-picking', 'lhr-packing']),
    ],
    safetyZones: [
      { id: 'sz-6', facilityId: 'lahore-dc', name: 'No forklifts on the pick face', rule: 'keep-out', zoneIds: ['lhr-picking'], categories: ['forklift'], appliesTo: 'assets', active: true, notify: { recipients: ['Shift supervisor', 'Safety officer'], channels: ['app', 'sms'] } },
      { id: 'sz-7', facilityId: 'lahore-dc', name: 'Freezer: authorised staff only', rule: 'keep-out', zoneIds: ['lhr-freezer'], categories: [], appliesTo: 'people', active: true, notify: { recipients: ['Security desk', 'Warehouse Manager'], channels: ['app', 'email'] } },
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
