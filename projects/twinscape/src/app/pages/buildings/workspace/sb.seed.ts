import {
  Alert,
  AlertThreshold,
  AuditEntry,
  Device,
  DeviceGroup,
  DeviceType,
  Floor,
  ManualOverride,
  NotificationPrefs,
  PortalUser,
  Room,
  RoomKind,
  Rule,
  RuleRun,
} from './sb.model';
import { LIGHT_COLORS } from '../../../shared/ui/light-color/light-color';
import { floorPlanFor } from './sb.floor-plans';
import { campusOf } from './sb.campus';

/**
 * Deterministic dummy data for the demo. Everything is generated from a seed so a reload shows the
 * same building, and the store layers live changes on top. Replace with API calls when they land.
 */

/** Small seeded PRNG (mulberry32) so the demo is stable between reloads. */
export function seeded(seedText: string): () => number {
  let seed = 0;
  for (let i = 0; i < seedText.length; i++) seed = (Math.imul(31, seed) + seedText.charCodeAt(i)) | 0;
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MIN = 60_000;
const HOUR = 60 * MIN;

/** Building metadata the workspace needs beyond the portfolio card. */
export interface BuildingSite {
  readonly slug: string;
  readonly name: string;
  readonly short: string;
  readonly floors: number;
  readonly timeZone: string;
  /** "GST · UTC+4". */
  readonly zoneLabel: string;
  /** Just added: its meters and counters have no history to report yet. */
  readonly commissioning?: boolean;
  /** A home, so the floor plan editor offers house rooms first. */
  readonly residential?: boolean;
  /** A campus's grounds rather than a building: only outdoor meters, and no gas. */
  readonly grounds?: boolean;
}

export const SITES: readonly BuildingSite[] = [
  {
    slug: 'nakheel-a',
    name: 'Nakheel Marina Tower A',
    short: 'Marina Tower A',
    floors: 35,
    timeZone: 'Asia/Dubai',
    zoneLabel: 'GST · UTC+4',
  },
  {
    slug: 'retaj-al-rayyan',
    name: 'Retaj Al Rayyan Tower',
    short: 'Retaj Al Rayyan',
    floors: 10,
    timeZone: 'Asia/Qatar',
    zoneLabel: 'AST · UTC+3',
  },
  // Crescent University: four buildings inside one campus wall (see sb.campus.ts).
  { slug: 'crescent-admin', name: 'Crescent University · Admin & Senate', short: 'Admin & Senate', floors: 2, timeZone: 'Asia/Karachi', zoneLabel: 'PKT · UTC+5' },
  { slug: 'crescent-library', name: 'Crescent University · Central Library', short: 'Central Library', floors: 3, timeZone: 'Asia/Karachi', zoneLabel: 'PKT · UTC+5' },
  { slug: 'crescent-engineering', name: 'Crescent University · Engineering Block', short: 'Engineering Block', floors: 4, timeZone: 'Asia/Karachi', zoneLabel: 'PKT · UTC+5' },
  { slug: 'crescent-hostel', name: 'Crescent University · Student Hostel', short: 'Student Hostel', floors: 5, timeZone: 'Asia/Karachi', zoneLabel: 'PKT · UTC+5' },
];

/** Short building code that starts its device, camera and alert IDs, e.g. "NMT-0001". */
export function siteCode({ slug, name }: Pick<BuildingSite, 'slug' | 'name'>): string {
  if (slug === 'nakheel-a') return 'NMT';
  if (slug === 'retaj-al-rayyan') return 'RAR';
  const onCampus = campusOf(slug)?.buildings.find((building) => building.slug === slug);
  if (onCampus) return onCampus.code;
  const words = name.toUpperCase().match(/[A-Z0-9]+/g) ?? ['SITE'];
  return (words.length > 1 ? words.map((word) => word[0]).join('') : words[0]).slice(0, 3);
}

/** "UTC+4", as it is today in that zone. */
export function zoneOffset(timeZone: string): string {
  const name = new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'shortOffset' }).formatToParts().find((part) => part.type === 'timeZoneName')?.value ?? '';
  return name.replace('GMT', 'UTC');
}

export function floorsFor(site: BuildingSite): Floor[] {
  const floors: Floor[] = [{ id: `${site.slug}:G`, buildingSlug: site.slug, label: 'Ground', short: 'G', level: 0 }];
  for (let level = 1; level <= site.floors; level++) {
    floors.push({ id: `${site.slug}:L${level}`, buildingSlug: site.slug, label: `Level ${level}`, short: `L${level}`, level });
  }
  return floors;
}

/** Rooms where people are counted and automation can act. */
export const COUNTED: ReadonlySet<RoomKind> = new Set(['office', 'meeting', 'open-plan', 'lobby', 'pantry', 'focus', 'boardroom', 'living', 'dining', 'kitchen', 'bedroom']);

/** Rough working-day occupancy curve by local hour (0–1). */
export function dayCurve(hour: number): number {
  const curve = [0.02, 0.02, 0.01, 0.01, 0.02, 0.05, 0.15, 0.42, 0.78, 0.92, 0.95, 0.9, 0.7, 0.82, 0.92, 0.86, 0.7, 0.45, 0.22, 0.1, 0.06, 0.04, 0.03, 0.02];
  return curve[Math.max(0, Math.min(23, Math.floor(hour)))];
}

export function localHour(timeZone: string, at = Date.now()): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: 'numeric', minute: 'numeric', hour12: false }).formatToParts(at);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? 0);
  return (hour % 24) + minute / 60;
}

/** Which side of the building its stairs and lifts stand on. */
export const hasSouthCore = (slug: string) => seeded(`core:${slug}`)() < 0.5;

export function roomsFor(site: BuildingSite, floors: readonly Floor[], now: number): Room[] {
  const rand = seeded(`rooms:${site.slug}`);
  const busy = dayCurve(localHour(site.timeZone, now));
  const southCore = hasSouthCore(site.slug);
  const rooms: Room[] = [];
  for (const floor of floors) {
    for (const template of floorPlanFor(floor.level, seeded(`plan:${floor.id}`), southCore)) {
      const counted = COUNTED.has(template.kind);
      const source = !counted ? 'none' : template.kind === 'open-plan' || template.kind === 'lobby' ? 'camera' : 'sensor';
      // A handful of feeds are missing or late, as the acceptance checks require.
      const roll = rand();
      const countStatus = !counted ? 'unavailable' : roll < 0.035 ? 'unavailable' : roll < 0.06 ? 'stale' : 'live';
      const fill = Math.max(0, Math.min(1.15, busy * (0.45 + rand() * 0.75)));
      const empty = template.kind === 'meeting' || template.kind === 'boardroom' || template.kind === 'focus' ? rand() < 0.45 : rand() < 0.12;
      const people = !counted || countStatus === 'unavailable' ? null : empty ? 0 : Math.round(template.capacity * fill);
      rooms.push({
        id: `${floor.id}:${template.key}`,
        buildingSlug: site.slug,
        floorId: floor.id,
        name: template.name,
        kind: template.kind,
        shape: template.shape,
        capacity: template.capacity,
        source,
        automation: counted && template.kind !== 'lobby',
        people,
        countStatus,
        countUpdatedAt: now - (countStatus === 'stale' ? (9 + Math.round(rand() * 30)) * MIN : Math.round(rand() * 40_000)),
        temperature: Math.round((21.2 + rand() * 3.4 + (template.kind === 'server' ? 1.6 : 0)) * 10) / 10,
        humidity: Math.round(38 + rand() * 18),
        co2: Math.round(template.kind === 'server' || template.kind === 'core' ? 420 + rand() * 80 : 450 + fill * 520 + rand() * 260),
        vacantSince: people === 0 ? now - Math.round(rand() * 50_000) : null,
      });
    }
  }
  return rooms;
}

const VENDORS: Record<DeviceType, readonly string[]> = {
  'electricity-meter': ['Schneider PM5560', 'Siemens PAC3200'],
  'water-meter': ['Kamstrup flowIQ', 'Itron Cyble'],
  'gas-meter': ['Elster BK-G4'],
  switch: ['Lutron RA3 Switch', 'Shelly Pro 2'],
  light: ['Philips Hue Panel', 'Signify Interact', 'Lutron Ketra'],
  socket: ['Schneider Wiser Socket', 'Shelly Plug S'],
  thermostat: ['Honeywell T10', 'Siemens RDG200'],
  'occupancy-camera': ['Hikvision DeepinView', 'Axis P3265'],
  'occupancy-sensor': ['Butlr Heatic 2', 'Density Open'],
  'fire-detector': ['Notifier FSP-951', 'Siemens OOH740'],
  'air-quality': ['Awair Omni', 'Airthings Space Pro'],
};

const DEVICE_LABEL: Record<DeviceType, string> = {
  'electricity-meter': 'Electricity meter',
  'water-meter': 'Water meter',
  'gas-meter': 'Gas meter',
  switch: 'Smart switch',
  light: 'Light',
  socket: 'Smart socket',
  thermostat: 'Thermostat',
  'occupancy-camera': 'Occupancy camera',
  'occupancy-sensor': 'People counter',
  'fire-detector': 'Fire detector',
  'air-quality': 'Air quality sensor',
};

/** Front-of-house and meeting spaces have colour-changing lights; everywhere else they are plain. */
const COLOR_LIGHT_ROOMS: ReadonlySet<RoomKind> = new Set(['lobby', 'boardroom', 'meeting']);
const SOCKET_ROOMS: ReadonlySet<RoomKind> = new Set(['office', 'pantry', 'lobby', 'open-plan']);

export function deviceTypeLabel(type: DeviceType): string {
  return DEVICE_LABEL[type];
}

export function devicesFor(site: BuildingSite, floors: readonly Floor[], rooms: readonly Room[], now: number): Device[] {
  const rand = seeded(`devices:${site.slug}`);
  const devices: Device[] = [];
  let serial = 1;
  const pick = (type: DeviceType) => VENDORS[type][Math.floor(rand() * VENDORS[type].length)];
  const add = (type: DeviceType, floor: Floor, room: Room | null, name: string, state: Device['state'], control: Device['control'], groupIds: string[] = []) => {
    const offline = rand() < 0.032;
    devices.push({
      id: `${siteCode(site)}-${String(serial++).padStart(4, '0')}`,
      name,
      type,
      vendor: pick(type),
      buildingSlug: site.slug,
      floorId: floor.id,
      roomId: room?.id ?? null,
      groupIds,
      connectivity: offline ? 'offline' : 'online',
      state,
      updatedAt: now - (offline ? (2 + Math.round(rand() * 20)) * HOUR : Math.round(rand() * 120_000)),
      control,
    });
  };

  for (const floor of floors) {
    const floorRooms = rooms.filter((room) => room.floorId === floor.id);
    const lightGroup = floorLightGroupId(floor);
    add('electricity-meter', floor, null, `${floor.short} Main Distribution Board`, { reading: Math.round(80 + rand() * 120), unit: 'kWh' }, null);
    if (floor.level % 5 === 0) add('water-meter', floor, null, `${floor.short} Riser Water Meter`, { reading: Math.round(2 + rand() * 9), unit: 'm³' }, null);
    if (floor.level === 0) add('gas-meter', floor, null, 'Kitchen Gas Meter', { reading: Math.round(14 + rand() * 20), unit: 'm³' }, null);

    for (const room of floorRooms) {
      if (room.kind === 'corridor' || room.kind === 'core') {
        add('light', floor, room, `${floor.short} ${room.name} Lights`, { on: true, level: 60 }, 'dimmer', [lightGroup]);
        continue;
      }
      const lit = room.people === null ? rand() < 0.6 : room.people > 0 || rand() < 0.35;
      const color = COLOR_LIGHT_ROOMS.has(room.kind) ? LIGHT_COLORS[Math.floor(rand() * LIGHT_COLORS.length)].hex : undefined;
      const lightCount = room.kind === 'open-plan' ? 2 : 1;
      for (let i = 0; i < lightCount; i++) {
        const level = lit ? 60 + Math.round(rand() * 40) : 0;
        add('light', floor, room, `${room.name} ${lightCount > 1 ? `Panel ${i + 1}` : 'Lights'}`, { on: lit, level, color }, 'dimmer', [lightGroup]);
      }
      if (room.kind === 'meeting' || room.kind === 'boardroom' || room.kind === 'pantry') {
        add('switch', floor, room, `${room.name} Switch`, { on: lit }, 'toggle', [lightGroup]);
      }
      if (room.kind !== 'restroom' && room.kind !== 'server') {
        add('thermostat', floor, room, `${room.name} Thermostat`, { setpoint: 22 + (rand() < 0.3 ? 1 : 0), temperature: room.temperature }, 'setpoint');
      }
      if (room.source === 'camera') add('occupancy-camera', floor, room, `${room.name} Camera`, { reading: room.people ?? undefined, unit: 'people' }, null);
      if (room.source === 'sensor') add('occupancy-sensor', floor, room, `${room.name} Counter`, { reading: room.people ?? undefined, unit: 'people' }, null);
      if (room.kind !== 'restroom') add('fire-detector', floor, room, `${room.name} Smoke Detector`, { alarm: false }, null);
      if (room.kind === 'open-plan' || room.kind === 'meeting' || room.kind === 'boardroom' || room.kind === 'server') {
        add('air-quality', floor, room, `${room.name} Air Sensor`, { reading: room.co2, unit: 'ppm' }, null);
      }
    }
  }
  // After everything else, so existing device ids and readings stay as they were.
  for (const floor of floors) {
    for (const room of rooms.filter((entry) => entry.floorId === floor.id && SOCKET_ROOMS.has(entry.kind))) {
      add('socket', floor, room, `${room.name} Socket`, { on: rand() < 0.7 }, 'toggle');
    }
  }
  // Cameras whose feed is missing are the reason those rooms read "Unavailable".
  return devices.map((device) => {
    const room = rooms.find((entry) => entry.id === device.roomId);
    if (room?.countStatus === 'unavailable' && (device.type === 'occupancy-camera' || device.type === 'occupancy-sensor')) {
      return { ...device, connectivity: 'offline', updatedAt: now - 3 * HOUR, state: { unit: 'people' } };
    }
    return device;
  });
}

/** Every light and switch on one floor, as a group that rules and commands can target. */
export function floorLightGroup(floor: Floor, deviceIds: readonly string[]): DeviceGroup {
  return {
    id: floorLightGroupId(floor),
    name: `${floor.label === 'Ground' ? 'Ground Floor' : `Floor ${floor.level}`} Lights`,
    buildingSlug: floor.buildingSlug,
    description: 'Every light and switch on the floor',
    deviceIds,
    automationApproved: floor.level !== 0,
  };
}

export const floorLightGroupId = (floor: Floor) => `${floor.buildingSlug}:grp:lights:${floor.short}`;

export function groupsFor(site: BuildingSite, floors: readonly Floor[], devices: readonly Device[], rooms: readonly Room[]): DeviceGroup[] {
  const groups: DeviceGroup[] = [];
  for (const floor of floors.slice(0, 9)) {
    const id = floorLightGroupId(floor);
    groups.push(floorLightGroup(floor, devices.filter((device) => device.groupIds.includes(id)).map((device) => device.id)));
  }
  const meetingIds = rooms.filter((room) => room.kind === 'meeting' || room.kind === 'boardroom').map((room) => room.id);
  groups.push({
    id: `${site.slug}:grp:meeting-lights`,
    name: 'Meeting Room Lighting',
    buildingSlug: site.slug,
    description: 'Lights and switches in every meeting and board room',
    deviceIds: devices.filter((device) => (device.type === 'light' || device.type === 'switch') && meetingIds.includes(device.roomId ?? '')).map((device) => device.id),
    automationApproved: true,
  });
  const lobby = rooms.filter((room) => room.kind === 'lobby').map((room) => room.id);
  groups.push({
    id: `${site.slug}:grp:lobby`,
    name: 'Lobby & Reception',
    buildingSlug: site.slug,
    description: 'Front-of-house lighting, kept out of automation',
    deviceIds: devices.filter((device) => device.type === 'light' && lobby.includes(device.roomId ?? '')).map((device) => device.id),
    automationApproved: false,
  });
  const north = new Set(rooms.filter((room) => room.shape.y + room.shape.h / 2 < 280).map((room) => room.id));
  groups.push({
    id: `${site.slug}:grp:thermostats-north`,
    name: 'North Wing Thermostats',
    buildingSlug: site.slug,
    description: 'Thermostats on the north side of the lower floors',
    deviceIds: devices
      .filter((device) => device.type === 'thermostat' && north.has(device.roomId ?? '') && floors.slice(0, 6).some((floor) => floor.id === device.floorId))
      .map((device) => device.id),
    automationApproved: true,
  });
  // Group ids written onto devices for the groups made after generation.
  return groups;
}

export const PEOPLE = ['Aisha Rahman', 'Omar Haddad', 'Priya Nair', 'Daniel Costa', 'Lina Farouk', 'Yusuf Ali'];

export function alertsFor(site: BuildingSite, floors: readonly Floor[], rooms: readonly Room[], devices: readonly Device[], now: number): Alert[] {
  const at = (minutesAgo: number) => now - minutesAgo * MIN;
  const room = (floorShort: string, kind: RoomKind) => rooms.find((entry) => entry.floorId === `${site.slug}:${floorShort}` && entry.kind === kind) ?? null;
  const deviceIn = (roomId: string | undefined, type: Device['type']) => devices.find((device) => device.roomId === roomId && device.type === type) ?? null;
  const floorId = (short: string) => floors.find((floor) => floor.short === short)?.id ?? floors[0].id;
  const a = site.slug === 'nakheel-a';
  const list: Array<Omit<Alert, 'id' | 'buildingSlug'>> = [];

  const smoke = room(a ? 'L8' : 'L4', 'pantry');
  list.push({
    severity: 'critical',
    category: 'fire',
    title: 'Smoke detected — Pantry',
    detail: 'Optical smoke detector in alarm. Fire panel has the event; evacuation control stays with the fire system.',
    floorId: smoke?.floorId ?? floorId('L8'),
    roomId: smoke?.id ?? null,
    deviceId: deviceIn(smoke?.id, 'fire-detector')?.id ?? null,
    source: a ? 'Notifier fire panel' : 'Siemens Cerberus panel',
    createdAt: at(4),
    owner: null,
    status: 'active',
    history: [{ at: at(4), actor: 'Fire integration', action: 'Raised' }],
  });
  const leak = room(a ? 'L8' : 'L6', 'core');
  list.push({
    severity: 'high',
    category: 'leak',
    title: 'Water leak — riser core',
    detail: 'Leak cable reports moisture beside the riser. Flow on the floor meter is 3× its usual night rate.',
    floorId: leak?.floorId ?? floorId('L8'),
    roomId: leak?.id ?? null,
    deviceId: null,
    source: a ? 'L8 Riser Water Meter' : 'L6 leak cable',
    createdAt: at(38),
    owner: 'Omar Haddad',
    status: 'acknowledged',
    history: [
      { at: at(38), actor: 'Water meter', action: 'Raised' },
      { at: at(31), actor: 'Omar Haddad', action: 'Acknowledged', note: 'Plumber on the way' },
    ],
  });
  const stuffy = room(a ? 'L12' : 'L3', 'boardroom');
  list.push({
    severity: 'medium',
    category: 'air',
    title: 'Poor air quality — Board Room',
    detail: 'CO₂ above 1,200 ppm for 15 minutes while the room is in use.',
    floorId: stuffy?.floorId ?? floorId('L12'),
    roomId: stuffy?.id ?? null,
    deviceId: deviceIn(stuffy?.id, 'air-quality')?.id ?? null,
    source: 'Air quality sensor',
    createdAt: at(17),
    owner: null,
    status: 'active',
    history: [{ at: at(17), actor: 'Air quality sensor', action: 'Raised' }],
  });
  const crowded = room(a ? 'L5' : 'L2', 'meeting');
  list.push({
    severity: 'medium',
    category: 'occupancy',
    title: `Over capacity — ${crowded?.name ?? 'Meeting room'}`,
    detail: `${(crowded?.capacity ?? 8) + 3} people counted against a configured capacity of ${crowded?.capacity ?? 8}.`,
    floorId: crowded?.floorId ?? floorId('L5'),
    roomId: crowded?.id ?? null,
    deviceId: deviceIn(crowded?.id, 'occupancy-sensor')?.id ?? null,
    source: 'People counter',
    createdAt: at(9),
    owner: null,
    status: 'active',
    history: [{ at: at(9), actor: 'People counter', action: 'Raised' }],
  });
  const offline = devices.find((device) => device.connectivity === 'offline' && device.type === 'occupancy-camera');
  if (offline) {
    list.push({
      severity: 'low',
      category: 'outage',
      title: `Device offline — ${offline.name}`,
      detail: 'No heartbeat for over 2 hours. Occupancy actions in this room are paused until the feed returns.',
      floorId: offline.floorId,
      roomId: offline.roomId,
      deviceId: offline.id,
      source: offline.vendor,
      createdAt: at(146),
      owner: 'Priya Nair',
      status: 'acknowledged',
      history: [
        { at: at(146), actor: 'Device monitor', action: 'Raised' },
        { at: at(120), actor: 'Priya Nair', action: 'Assigned to Priya Nair' },
      ],
    });
  }
  list.push({
    severity: 'medium',
    category: 'utility',
    title: 'Abnormal electricity use — Level 3',
    detail: 'Night-time base load 42% above the 30-day average.',
    floorId: floorId('L3'),
    roomId: null,
    deviceId: devices.find((device) => device.floorId === floorId('L3') && device.type === 'electricity-meter')?.id ?? null,
    source: 'L3 Main Distribution Board',
    createdAt: at(260),
    owner: null,
    status: 'active',
    history: [{ at: at(260), actor: 'Utility analytics', action: 'Raised' }],
  });
  list.push({
    severity: 'low',
    category: 'air',
    title: 'Humidity high — Server Room',
    detail: 'Relative humidity 61% for 40 minutes.',
    floorId: floorId('L2'),
    roomId: room('L2', 'server')?.id ?? null,
    deviceId: deviceIn(room('L2', 'server')?.id, 'air-quality')?.id ?? null,
    source: 'Air quality sensor',
    createdAt: at(1440 + 220),
    owner: 'Daniel Costa',
    status: 'resolved',
    history: [
      { at: at(1440 + 220), actor: 'Air quality sensor', action: 'Raised' },
      { at: at(1440 + 200), actor: 'Daniel Costa', action: 'Acknowledged' },
      { at: at(1440 + 90), actor: 'Daniel Costa', action: 'Resolved', note: 'CRAC unit filter replaced' },
    ],
  });
  list.push({
    severity: 'high',
    category: 'outage',
    title: 'Gateway offline — Level 1',
    detail: '14 devices stopped reporting together; the floor gateway lost power.',
    floorId: floorId('L1'),
    roomId: null,
    deviceId: null,
    source: 'BACnet gateway',
    createdAt: at(1440 * 2 + 60),
    owner: 'Omar Haddad',
    status: 'resolved',
    history: [
      { at: at(1440 * 2 + 60), actor: 'Device monitor', action: 'Raised' },
      { at: at(1440 * 2 + 30), actor: 'Omar Haddad', action: 'Resolved', note: 'UPS breaker reset' },
    ],
  });
  return list.map((alert, index) => ({ ...alert, id: `${a ? 'NMT' : 'RAR'}-AL-${String(2400 + index * 7).padStart(5, '0')}`, buildingSlug: site.slug }));
}

export function rulesFor(site: BuildingSite, floors: readonly Floor[], rooms: readonly Room[], now: number): Rule[] {
  const by = 'Aisha Rahman';
  const meeting = rooms.find((room) => room.floorId === floors[5]?.id && room.kind === 'meeting');
  const l2 = floors.find((floor) => floor.level === 2);
  return [
    {
      id: `${site.slug}:rule:break`,
      name: 'Afternoon break lights-off',
      buildingSlug: site.slug,
      enabled: true,
      trigger: { kind: 'schedule', time: '14:00', days: [0, 1, 2, 3, 4] },
      conditions: ['Only rooms confirmed empty', 'Occupied rooms keep their lighting'],
      action: { kind: 'lights-off' },
      target: { kind: 'group', id: `${site.slug}:grp:lights:L2`, label: 'Floor 2 Lights' },
      createdBy: by,
      updatedAt: now - 6 * 24 * HOUR,
    },
    {
      id: `${site.slug}:rule:vacancy`,
      name: 'Vacancy shut-off — meeting rooms',
      buildingSlug: site.slug,
      enabled: true,
      trigger: { kind: 'occupancy', event: 'vacancy', delaySec: 60 },
      conditions: ['Count must be live', 'Timer resets when someone returns'],
      action: { kind: 'lights-off' },
      target: { kind: 'group', id: `${site.slug}:grp:meeting-lights`, label: 'Meeting Room Lighting' },
      createdBy: by,
      updatedAt: now - 3 * 24 * HOUR,
    },
    {
      id: `${site.slug}:rule:arrival`,
      name: 'Arrival lights-on',
      buildingSlug: site.slug,
      enabled: true,
      trigger: { kind: 'occupancy', event: 'arrival', delaySec: 0 },
      conditions: ['Between 07:00 and 20:00'],
      action: { kind: 'lights-on' },
      target: { kind: 'room', id: meeting?.id ?? '', label: meeting ? `${meeting.name}, ${floors[5].label}` : 'Meeting room' },
      createdBy: 'Omar Haddad',
      updatedAt: now - 26 * HOUR,
    },
    {
      id: `${site.slug}:rule:precool`,
      name: 'Morning pre-cool',
      buildingSlug: site.slug,
      enabled: false,
      trigger: { kind: 'schedule', time: '07:15', days: [0, 1, 2, 3, 4] },
      conditions: [],
      action: { kind: 'setpoint', value: 22 },
      target: { kind: 'group', id: `${site.slug}:grp:thermostats-north`, label: 'North Wing Thermostats' },
      createdBy: 'Omar Haddad',
      updatedAt: now - 11 * 24 * HOUR,
    },
    {
      id: `${site.slug}:rule:night`,
      name: 'After-hours sweep',
      buildingSlug: site.slug,
      enabled: true,
      trigger: { kind: 'schedule', time: '21:30', days: [0, 1, 2, 3, 4, 5, 6] },
      conditions: ['Only rooms confirmed empty'],
      action: { kind: 'lights-off' },
      target: { kind: 'floor', id: l2?.id ?? floors[0].id, label: l2?.label ?? 'Level 2' },
      createdBy: by,
      updatedAt: now - 14 * 24 * HOUR,
    },
  ];
}

export function runsFor(rules: readonly Rule[], now: number): RuleRun[] {
  const rand = seeded('runs');
  const runs: RuleRun[] = [];
  for (const rule of rules) {
    for (let i = 0; i < 4; i++) {
      const outcome = !rule.enabled ? 'skipped' : rand() < 0.12 ? 'partial' : 'success';
      const summary =
        rule.trigger.kind === 'schedule'
          ? outcome === 'partial'
            ? 'Switched off 11 of 12 lights · 1 unconfirmed'
            : outcome === 'skipped'
              ? 'Rule disabled'
              : `Switched off ${6 + Math.round(rand() * 8)} lights · ${Math.round(rand() * 3)} occupied rooms kept on`
          : rule.trigger.event === 'vacancy'
            ? `Room empty ${rule.trigger.delaySec}s — ${2 + Math.round(rand() * 2)} lights off`
            : 'Count 0 → 1 — lights on';
      runs.push({ id: `${rule.id}:run:${i}`, ruleId: rule.id, at: now - (i * 24 + Math.round(rand() * 6)) * HOUR - 40 * MIN, outcome, summary });
    }
  }
  return runs.sort((left, right) => right.at - left.at);
}

export function overridesFor(rooms: readonly Room[], now: number): ManualOverride[] {
  const board = rooms.find((room) => room.kind === 'boardroom' && room.floorId.endsWith(':L12')) ?? rooms.find((room) => room.kind === 'boardroom');
  if (!board) return [];
  return [
    {
      id: 'ovr-1',
      buildingSlug: board.buildingSlug,
      targetLabel: `${board.name}, Level ${board.floorId.split(':L')[1] ?? ''}`,
      roomId: board.id,
      state: 'on',
      setBy: 'Lina Farouk',
      setAt: now - 25 * MIN,
      expiresAt: now + 95 * MIN,
    },
  ];
}

export function usersSeed(now: number): PortalUser[] {
  return [
    { id: 'u1', name: 'Aisha Rahman', email: 'aisha.rahman@nakheel.example', role: 'admin', locations: ['all'], lastActive: now - 4 * MIN, status: 'active' },
    { id: 'u2', name: 'Omar Haddad', email: 'omar.haddad@nakheel.example', role: 'operator', locations: ['nakheel-a'], lastActive: now - 12 * MIN, status: 'active' },
    { id: 'u3', name: 'Priya Nair', email: 'priya.nair@retaj.example', role: 'operator', locations: ['retaj-al-rayyan', 'nakheel-a'], lastActive: now - 2 * HOUR, status: 'active' },
    { id: 'u4', name: 'Daniel Costa', email: 'daniel.costa@nakheel.example', role: 'operator', locations: ['nakheel-a'], lastActive: now - 26 * HOUR, status: 'active' },
    { id: 'u5', name: 'Lina Farouk', email: 'lina.farouk@nakheel.example', role: 'viewer', locations: ['nakheel-a'], lastActive: now - 3 * 24 * HOUR, status: 'active' },
    { id: 'u6', name: 'Yusuf Ali', email: 'yusuf.ali@retaj.example', role: 'viewer', locations: ['retaj-al-rayyan'], lastActive: null, status: 'invited' },
  ];
}

export function auditSeed(now: number): AuditEntry[] {
  return [
    { id: 'a1', at: now - 25 * MIN, actor: 'Lina Farouk', role: 'operator', category: 'command', action: 'Manual override · lights on for 2 h', target: 'Board Room, Level 12', outcome: 'Confirmed' },
    { id: 'a2', at: now - 31 * MIN, actor: 'Omar Haddad', role: 'operator', category: 'alert', action: 'Acknowledged alert', target: 'Water leak — riser core' },
    { id: 'a3', at: now - 2 * HOUR, actor: 'Aisha Rahman', role: 'admin', category: 'rule', action: 'Changed vacancy delay 90 s → 60 s', target: 'Vacancy shut-off — meeting rooms' },
    { id: 'a4', at: now - 5 * HOUR, actor: 'Omar Haddad', role: 'operator', category: 'command', action: 'Group off', target: 'Floor 3 Lights', outcome: '17 confirmed · 1 unconfirmed' },
    { id: 'a5', at: now - 26 * HOUR, actor: 'Aisha Rahman', role: 'admin', category: 'permission', action: 'Changed role Operator → Viewer', target: 'Lina Farouk' },
    { id: 'a6', at: now - 2 * 24 * HOUR, actor: 'Aisha Rahman', role: 'admin', category: 'settings', action: 'Set camera freshness threshold to 5 min', target: 'Site configuration' },
  ];
}

export const DEFAULT_PREFS: NotificationPrefs = {
  email: true,
  sms: false,
  push: true,
  minSeverity: 'medium',
  quietHours: true,
  quietFrom: '22:00',
  quietTo: '07:00',
  digest: 'daily',
};

export const DEFAULT_THRESHOLDS: readonly AlertThreshold[] = [
  { id: 'co2', label: 'CO₂ above', unit: 'ppm', value: 1200, severity: 'medium', channels: ['push', 'email'], recipients: ['Facility operators'] },
  { id: 'humidity', label: 'Humidity above', unit: '%', value: 60, severity: 'low', channels: ['email'], recipients: ['Facility operators'] },
  { id: 'capacity', label: 'Occupancy above capacity by', unit: '%', value: 0, severity: 'medium', channels: ['push'], recipients: ['Floor wardens'] },
  { id: 'electricity', label: 'Electricity above 30-day average by', unit: '%', value: 35, severity: 'medium', channels: ['email'], recipients: ['Energy manager'] },
  { id: 'offline', label: 'Device silent for', unit: 'min', value: 30, severity: 'low', channels: ['email'], recipients: ['Facility operators'] },
  { id: 'fire', label: 'Fire panel event', unit: '', value: 0, severity: 'critical', channels: ['push', 'sms', 'email'], recipients: ['Everyone on site', 'Security desk'] },
];
