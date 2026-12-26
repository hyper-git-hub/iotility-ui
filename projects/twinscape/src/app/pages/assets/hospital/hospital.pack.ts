import { CategoryMeta, CategorySpec, FacilityPack, SeedContext, PackScenario } from '../workspace/at.pack';
import { AtFloor, Facility, Zone, ZoneKind } from '../workspace/at.model';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const FACILITY: Facility = {
  id: 'alshifa',
  name: 'Al Shifa Wellness Hospital',
  short: 'Al Shifa Hospital',
  kind: 'hospital',
  address: 'Sector H-8/4, Islamabad',
  timeZone: 'Asia/Karachi',
  zoneLabel: 'PKT · UTC+5',
  currency: 'PKR',
};

const FLOORS: readonly AtFloor[] = [
  { id: 'alshifa-g', facilityId: 'alshifa', label: 'Ground floor', level: 0, width: 100, height: 60 },
  { id: 'alshifa-1', facilityId: 'alshifa', label: 'Level 1', level: 1, width: 100, height: 60 },
];

const zone = (floorId: string, id: string, name: string, kind: ZoneKind, x: number, y: number, w: number, h: number): Zone => ({ id, floorId, name, kind, x, y, w, h });

const ZONES: readonly Zone[] = [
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
];

const SPECS: readonly CategorySpec[] = [
  { category: 'bed', label: 'Bed', count: 14, zones: ['ward-a', 'ward-b', 'icu', 'daycare'], tech: 'ble', model: 'Hill-Rom Progressa', maker: 'Hill-Rom', cost: 1_450_000, serviceEveryDays: 365 },
  { category: 'infusion-pump', label: 'Infusion Pump', count: 12, zones: ['icu', 'ward-a', 'ward-b', 'er'], tech: 'uwb', critical: true, model: 'Alaris GP', maker: 'BD', cost: 420_000, serviceEveryDays: 180 },
  { category: 'ventilator', label: 'Ventilator', count: 5, zones: ['icu', 'ot1', 'ot2'], tech: 'uwb', critical: true, model: 'Hamilton C6', maker: 'Hamilton Medical', cost: 6_800_000, serviceEveryDays: 180 },
  { category: 'defibrillator', label: 'Defibrillator', count: 4, zones: ['er', 'icu', 'ward-a', 'nurses'], tech: 'uwb', critical: true, model: 'LIFEPAK 15', maker: 'Stryker', cost: 2_300_000, serviceEveryDays: 90 },
  { category: 'monitor', label: 'Patient Monitor', count: 10, zones: ['icu', 'er', 'ward-a', 'ward-b', 'ot1'], tech: 'ble', critical: true, model: 'IntelliVue MX450', maker: 'Philips', cost: 1_100_000, serviceEveryDays: 180 },
  { category: 'ultrasound', label: 'Ultrasound', count: 3, zones: ['radiology', 'er'], tech: 'ble', model: 'LOGIQ E10', maker: 'GE HealthCare', cost: 9_500_000, serviceEveryDays: 365 },
  { category: 'wheelchair', label: 'Wheelchair', count: 10, zones: ['lobby', 'er', 'ward-a', 'ward-b', 'daycare'], tech: 'ble', model: 'Action 3', maker: 'Invacare', cost: 85_000, serviceEveryDays: null },
  { category: 'stretcher', label: 'Stretcher', count: 6, zones: ['er', 'lobby', 'radiology'], tech: 'ble', model: 'Prime Series', maker: 'Stryker', cost: 640_000, serviceEveryDays: 365 },
];

export const HOSPITAL_CATEGORIES: Readonly<Record<string, CategoryMeta>> = {
  bed: { label: 'Bed', icon: 'bed' },
  'infusion-pump': { label: 'Infusion pump', icon: 'infusion' },
  ventilator: { label: 'Ventilator', icon: 'lungs' },
  defibrillator: { label: 'Defibrillator', icon: 'heartPulse' },
  monitor: { label: 'Patient monitor', icon: 'monitor' },
  ultrasound: { label: 'Ultrasound', icon: 'ultrasound' },
  wheelchair: { label: 'Wheelchair', icon: 'wheelchair' },
  stretcher: { label: 'Stretcher', icon: 'stretcher' },
};

export const HOSPITAL_RECIPIENTS: readonly string[] = ['Security desk', 'Charge nurse', 'Biomedical team', 'Facility manager'];

const STAFF = ['Bilal Ahmed', 'Ayesha Malik', 'Sana Riaz', 'Imran Qureshi', 'Hina Shah'];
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

/** The cases every rule should show: zone breaches, offline tags, low batteries, overdue returns. */
function scenario(ctx: SeedContext): PackScenario {
  const { now, patch, move, checkout, order } = ctx;
  move('hs-ventilator-04', 'ward-b'); // keep-in breach: ventilators stay in ICU and theatres
  move('hs-wheelchair-03', 'ot1'); // keep-out breach: no wheelchairs in theatres
  patch('hs-infusion-pump-07', { lastSeenAt: now - 3 * HOUR - 12 * MIN }); // offline
  patch('hs-monitor-06', { lastSeenAt: now - 5 * HOUR }); // offline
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
  patch('hs-wheelchair-10', { lifecycle: 'retired', zoneId: 'store', floorId: 'alshifa-g', ...ctx.pointIn('store') });

  order('hs-infusion-pump-09', 'corrective', 'Occlusion alarm fires at normal pressure', 'in-progress', 1, 'Biomed — Kamal Raza');
  order('hs-bed-11', 'corrective', 'Head-section actuator jammed', 'scheduled', 2, 'Biomed — Kamal Raza');
  order('hs-defibrillator-02', 'preventive', 'Quarterly energy delivery test', 'scheduled', -6, 'Biomed — Nadia Iqbal');
  order('hs-ventilator-02', 'calibration', 'Flow sensor calibration', 'scheduled', 8, 'Hamilton field service');
  order('hs-monitor-01', 'preventive', 'Six-monthly safety check', 'done', -20, 'Biomed — Nadia Iqbal', { completedAt: now - 19 * DAY, cost: 4_500 });
  order('hs-bed-02', 'corrective', 'Replaced castor brake', 'done', -41, 'Biomed — Kamal Raza', { completedAt: now - 40 * DAY, cost: 12_000 });

  ctx.dispose(
    { id: 'dp-1', assetId: 'hs-stretcher-06', reason: 'Frame cracked beyond repair; failed load test', method: 'scrap', requestedBy: 'Kamal Raza', requestedAt: now - 2 * DAY, status: 'requested' },
    { actor: 'Kamal Raza', action: 'disposal', detail: 'Disposal requested: scrap', at: now - 2 * DAY },
  );
  ctx.dispose(
    { id: 'dp-2', assetId: 'hs-wheelchair-10', reason: 'End of life, replaced under 2025 plan', method: 'donate', requestedBy: 'Sana Riaz', requestedAt: now - 30 * DAY, status: 'completed', decidedBy: 'Ali Mujtaba', decidedAt: now - 28 * DAY, completedAt: now - 21 * DAY, recovered: 0 },
    { actor: 'Ali Mujtaba', action: 'retired', detail: 'Donated and retired', at: now - 21 * DAY },
  );

  const { person, staff } = ctx;
  return {
    people: [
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
    ],
    safetyZones: [
      { id: 'sz-1', facilityId: 'alshifa', name: 'Ventilators stay in critical areas', rule: 'keep-in', zoneIds: ['icu', 'ot1', 'ot2', 'biomed'], categories: ['ventilator'], appliesTo: 'assets', active: true, notify: { recipients: ['Biomedical team', 'Charge nurse'], channels: ['app', 'sms'] } },
      { id: 'sz-2', facilityId: 'alshifa', name: 'No wheelchairs in theatres', rule: 'keep-out', zoneIds: ['ot1', 'ot2'], categories: ['wheelchair', 'stretcher'], appliesTo: 'assets', active: true, notify: { recipients: ['Charge nurse'], channels: ['app'] } },
      { id: 'sz-3', facilityId: 'alshifa', name: 'Pharmacy restricted', rule: 'keep-out', zoneIds: ['pharmacy'], categories: [], appliesTo: 'people', active: true, notify: { recipients: ['Security desk', 'Charge nurse'], channels: ['app', 'sms', 'email'] } },
    ],
  };
}

/** Hospital: clinical equipment, patient wristbands and staff badges. */
export const HOSPITAL_PACK: FacilityPack = {
  facility: FACILITY,
  floors: FLOORS,
  zones: ZONES,
  prefix: 'hs',
  numberBase: 1040,
  specs: SPECS,
  categories: HOSPITAL_CATEGORIES,
  notifyRecipients: HOSPITAL_RECIPIENTS,
  ownerOf: (zoneId) => DEPARTMENTS[zoneId] ?? 'Biomedical',
  readerTech: (z) => (z.kind === 'icu' || z.kind === 'theatre' ? 'uwb' : 'ble'),
  offlineReaders: { ot2: 47 },
  scenario,
};
