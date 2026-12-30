import { DestroyRef, Injectable, WritableSignal, computed, inject, signal } from '@angular/core';
import { secureStorage, Toaster } from '@iotility/shared-ui';
import {
  Alert,
  AlertThreshold,
  AuditCategory,
  AuditEntry,
  CommandRun,
  CommandTarget,
  Device,
  DeviceGroup,
  DeviceState,
  Floor,
  ManualOverride,
  NotificationPrefs,
  PeriodId,
  PortalUser,
  Role,
  Room,
  Rule,
  RuleRun,
  RuleTarget,
} from './sb.model';
import {
  BuildingSite,
  DEFAULT_PREFS,
  DEFAULT_THRESHOLDS,
  SITES,
  alertsFor,
  auditSeed,
  devicesFor,
  floorLightGroup,
  floorLightGroupId,
  floorsFor,
  groupsFor,
  overridesFor,
  roomsFor,
  rulesFor,
  runsFor,
  siteCode,
  usersSeed,
  zoneOffset,
} from './sb.seed';
import { Camera, analyticsCamera, camerasFor } from './sb.cameras';
import { ADDED_BUILDINGS, BUILDING_EDITS, Building, REMOVED_BUILDINGS } from '../buildings.data';
import { FloorPlanStore } from './sb-plan-store';
import { CAMPUSES, Campus, campusCamerasFor, campusOf, campusDevicesFor, campusOfGrounds, campusRoomsFor, groundsCamera, groundsFloor, groundsZone } from './sb.campus';
import { FloorMapMode } from '../../../shared/ui/floor-map/floor-map';
import { liveDevice, liveRoom, planOfFloor } from './sb.plan-live';
import { ChangeLog, loadValue, saveValue } from '../../../shared/state/demo-storage';
import { FloorPlan } from './sb.plans';
import { CampusFigures, liveGroundsDevices, toFloorMapLevels, toFloorMapSite } from './sb-floor-map';

/** Everything the store starts from: the demo portfolio until real APIs replace it. */
interface Dataset {
  rooms: Room[];
  devices: Device[];
  groups: DeviceGroup[];
  alerts: Alert[];
  rules: Rule[];
  runs: RuleRun[];
  overrides: ManualOverride[];
  audit: AuditEntry[];
  users: PortalUser[];
  cameras: Camera[];
}

/** Room lighting summary derived from the room's lights and switches. */
export interface RoomLighting {
  readonly total: number;
  readonly on: number;
  readonly level: number;
}

export interface SiteConfig {
  readonly freshnessMin: number;
  readonly vacancyDefaultSec: number;
  readonly capacityAlerts: boolean;
  /** Floor ids never switched by automation. Exclusions win over overrides and rules. */
  readonly excludedFloors: readonly string[];
}

const LIGHTING = new Set<Device['type']>(['light', 'switch']);
const ROLE_KEY = 'twinscape:demo-role';
const CONTEXT_KEY = 'twinscape:context';

/**
 * The Buildings workspace state: selected building/floor/period, the demo role, the dummy portfolio
 * and the live simulation on top of it (people counts drift, vacancy timers run, commands resolve
 * device by device). Pages read signals from here; when the APIs land this becomes the adapter.
 */
const DEFAULT_SITE_CONFIG: SiteConfig = { freshnessMin: 5, vacancyDefaultSec: 60, capacityAlerts: true, excludedFloors: [] };

function isObject<T extends object>(value: unknown): value is T {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

@Injectable({ providedIn: 'root' })
export class SmartBuildingStore {
  private readonly toast = inject(Toaster);
  private readonly intents = new Map<string, (device: Device) => DeviceState>();
  private readonly started = Date.now();
  private readonly plans = inject(FloorPlanStore);

  /** Dev-only stress datasets (`?data=worst|empty`); production always gets the demo seed. */
  private readonly seed = buildDemo(this.started);

  /** Demo sites keep their own floors; the operator's renames and deletions still apply to them. */
  readonly sites = computed<readonly BuildingSite[]>(() => {
    const removed = new Set(REMOVED_BUILDINGS());
    const edits = BUILDING_EDITS();
    const named = SITES.map((site) => (edits[site.slug] ? { ...site, name: edits[site.slug].name, short: edits[site.slug].name } : site));
    return [...named, ...ADDED_BUILDINGS().map(siteOf)].filter((site) => !removed.has(site.slug));
  });
  /** Every building's floors, and each campus's grounds as its one floor. */
  readonly floors = computed<Readonly<Record<string, readonly Floor[]>>>(() =>
    Object.fromEntries([...this.sites().map((site) => [site.slug, floorsFor(site)]), ...CAMPUSES.map((campus) => [campus.id, [groundsFloor(campus)]])]),
  );

  private readonly roomsState = signal<readonly Room[]>(this.seed.rooms);
  private readonly devicesState = signal<readonly Device[]>(this.seed.devices);
  private readonly groupsState = signal<readonly DeviceGroup[]>(this.seed.groups);
  private readonly alertsState = signal<readonly Alert[]>(this.seed.alerts);
  private readonly rulesState = signal<readonly Rule[]>(this.seed.rules);
  private readonly ruleRunsState = signal<readonly RuleRun[]>(this.seed.runs);
  private readonly overridesState = signal<readonly ManualOverride[]>(this.seed.overrides);
  private readonly auditState = signal<readonly AuditEntry[]>(this.seed.audit);
  private readonly usersState = signal<readonly PortalUser[]>(this.seed.users);
  private readonly commandRunsState = signal<readonly CommandRun[]>([]);
  private readonly camerasState = signal<readonly Camera[]>(this.seed.cameras);

  // What people add, edit and remove is kept across reloads; rooms, readings and run logs stay live.
  private readonly logs = {
    devices: new ChangeLog<Device>('sb-devices', {
      idOf: (device) => device.id,
      editable: ({ updatedAt, state: { reading, ...state }, ...rest }) => ({ ...rest, state }),
      refresh: (device, elapsed) => ({ ...device, updatedAt: device.updatedAt + elapsed }),
    }),
    groups: new ChangeLog<DeviceGroup>('sb-groups', { idOf: (group) => group.id }),
    alerts: new ChangeLog<Alert>('sb-alerts', { idOf: (alert) => alert.id }),
    rules: new ChangeLog<Rule>('sb-rules', { idOf: (rule) => rule.id }),
    overrides: new ChangeLog<ManualOverride>('sb-overrides', { idOf: (override) => override.id }),
    audit: new ChangeLog<AuditEntry>('sb-audit', { idOf: (entry) => entry.id }),
    users: new ChangeLog<PortalUser>('sb-users', { idOf: (user) => user.id }),
    cameras: new ChangeLog<Camera>('sb-cameras', { idOf: (camera) => camera.id }),
  };

  readonly prefs = signal<NotificationPrefs>({ ...DEFAULT_PREFS, ...loadValue('sb-notification-prefs', DEFAULT_PREFS, isObject<NotificationPrefs>) });
  readonly thresholds = signal<readonly AlertThreshold[]>(loadValue<readonly AlertThreshold[]>('sb-thresholds', DEFAULT_THRESHOLDS, Array.isArray));
  readonly siteConfig = signal<SiteConfig>({ ...DEFAULT_SITE_CONFIG, ...loadValue('sb-site-config', DEFAULT_SITE_CONFIG, isObject<SiteConfig>) });

  /** Wall clock, ticking every second, for timers and "x min ago" labels. */
  readonly now = signal(Date.now());

  // ── Context ────────────────────────────────────────────────────────────────────────────────────
  readonly buildingSlug = signal(SITES[0].slug);
  readonly floorId = signal<string>(`${SITES[0].slug}:L12`);
  /** The whole campus around the building is shown, no building open (the Command Center map only). */
  readonly wholeSite = signal(false);
  /** Kept here so the map stays in 3D when the user leaves and comes back. */
  readonly mapMode = signal<FloorMapMode>('2d');
  readonly period = signal<PeriodId>('today');
  readonly role = signal<Role>('admin');
  readonly userName = readUserName();

  private readonly building = computed<BuildingSite>(() => this.sites().find((site) => site.slug === this.buildingSlug()) ?? this.sites()[0]);
  /** The building, or its campus's grounds when they are picked: the grounds keep the building's clock. */
  readonly site = computed<BuildingSite>(() => {
    const building = this.building();
    const campus = this.scopeSlug() === building.slug ? undefined : campusOf(building.slug);
    return campus ? { ...building, slug: campus.id, name: `${campus.name} grounds`, short: 'Campus grounds', floors: 0, grounds: true } : building;
  });
  /** The building, or its campus's grounds when the whole campus is picked: what the building lists show. */
  readonly scopeSlug = computed(() => (this.wholeSite() ? (campusOf(this.buildingSlug())?.id ?? this.buildingSlug()) : this.buildingSlug()));
  readonly siteFloors = computed(() => this.floors()[this.scopeSlug()] ?? []);
  readonly floor = computed(() => this.siteFloors().find((floor) => floor.id === this.floorId()) ?? this.siteFloors()[0]);
  readonly canControl = computed(() => this.role() !== 'viewer');
  readonly isAdmin = computed(() => this.role() === 'admin');

  // ── Scoped views ───────────────────────────────────────────────────────────────────────────────
  readonly rooms = computed(() => this.roomsState().filter((room) => room.buildingSlug === this.scopeSlug()));
  readonly floorRooms = computed(() => this.rooms().filter((room) => room.floorId === this.floorId()));
  readonly devices = computed(() => this.devicesState().filter((device) => device.buildingSlug === this.scopeSlug()));
  readonly groups = computed(() => this.groupsState().filter((group) => group.buildingSlug === this.scopeSlug()));
  readonly alerts = computed(() => this.alertsState().filter((alert) => alert.buildingSlug === this.scopeSlug()).slice().sort((a, b) => b.createdAt - a.createdAt));
  readonly openAlerts = computed(() => this.alerts().filter((alert) => alert.status !== 'resolved'));
  readonly rules = computed(() => this.rulesState().filter((rule) => rule.buildingSlug === this.scopeSlug()));
  readonly ruleRuns = computed(() => {
    const ids = new Set(this.rules().map((rule) => rule.id));
    // Newest first, whatever order runs arrived in.
    return this.ruleRunsState()
      .filter((run) => ids.has(run.ruleId))
      .sort((a, b) => b.at - a.at);
  });
  readonly overrides = computed(() => this.overridesState().filter((item) => item.buildingSlug === this.scopeSlug() && item.expiresAt > this.now()));
  readonly audit = computed(() => this.auditState().slice().sort((a, b) => b.at - a.at));
  readonly users = computed(() => this.usersState());
  readonly commandRuns = this.commandRunsState.asReadonly();

  readonly devicesByRoom = computed(() => {
    const map = new Map<string, Device[]>();
    for (const device of this.devicesState()) {
      if (!device.roomId) continue;
      const list = map.get(device.roomId);
      if (list) list.push(device);
      else map.set(device.roomId, [device]);
    }
    return map;
  });

  /** The building's cameras; analytics cameras follow their occupancy device's connectivity. */
  readonly cameras = computed<readonly Camera[]>(() => {
    const devices = this.deviceById();
    return this.camerasState()
      .filter((camera) => camera.buildingSlug === this.scopeSlug())
      .map((camera) => this.withDevice(camera, devices));
  });

  /**
   * Every building at once, live: people per floor, open alerts and where they are, device and camera
   * health. The portfolio reads this, so it never depends on the workspace's selected building.
   */
  /** The campus around the open building, for every floor map that shows it; null off campus. */
  readonly mapSite = computed(() => {
    const figures = new Map<string, CampusFigures>(
      this.portfolio().map((entry) => [entry.site.slug, { name: entry.site.short, floors: entry.floors.length, levels: toFloorMapLevels(entry.floors), devices: entry.devices, offline: entry.devices - entry.online, alerts: entry.alerts }]),
    );
    return toFloorMapSite(this.buildingSlug(), figures, (campus) => {
      const floorId = groundsFloor(campus).id;
      return { plan: this.planOf(floorId), devices: liveGroundsDevices(this.devicesOn(floorId)) };
    }, this.wholeSite());
  });

  readonly portfolio = computed(() => {
    const rooms = this.roomsState();
    const devices = this.devicesState();
    const deviceById = this.deviceById();
    const alerts = this.alertsState().filter((alert) => alert.status !== 'resolved');
    const cameras = this.camerasState();
    return this.sites().map((site) => {
      const byFloor = new Map<string, { people: number; capacity: number }>();
      for (const room of rooms) {
        if (room.buildingSlug !== site.slug || room.source === 'none' || room.people === null || room.countStatus === 'unavailable') continue;
        const entry = byFloor.get(room.floorId) ?? { people: 0, capacity: 0 };
        entry.people += room.people;
        entry.capacity += room.capacity;
        byFloor.set(room.floorId, entry);
      }
      const siteAlerts = alerts.filter((alert) => alert.buildingSlug === site.slug);
      const alertsByFloor = new Map<string, number>();
      for (const alert of siteAlerts) alertsByFloor.set(alert.floorId, (alertsByFloor.get(alert.floorId) ?? 0) + 1);
      const urgentByFloor = new Map<string, number>();
      for (const alert of siteAlerts) if (alert.severity === 'critical' || alert.severity === 'high') urgentByFloor.set(alert.floorId, (urgentByFloor.get(alert.floorId) ?? 0) + 1);
      const siteDevices = devices.filter((device) => device.buildingSlug === site.slug);
      const siteCameras = cameras.filter((camera) => camera.buildingSlug === site.slug).map((camera) => this.withDevice(camera, deviceById));
      let people = 0;
      let capacity = 0;
      for (const entry of byFloor.values()) {
        people += entry.people;
        capacity += entry.capacity;
      }
      return {
        site,
        floors: (this.floors()[site.slug] ?? []).map((floor) => {
          const entry = byFloor.get(floor.id);
          return { floor, people: entry?.people ?? 0, share: entry?.capacity ? entry.people / entry.capacity : null, alerts: alertsByFloor.get(floor.id) ?? 0, urgent: urgentByFloor.get(floor.id) ?? 0 };
        }),
        people,
        capacity,
        alerts: siteAlerts.length,
        urgent: siteAlerts.filter((alert) => alert.severity === 'critical' || alert.severity === 'high').length,
        devices: siteDevices.length,
        online: siteDevices.filter((device) => device.connectivity === 'online').length,
        cameras: siteCameras.length,
        camerasLive: siteCameras.filter((camera) => camera.status === 'live').length,
      };
    });
  });

  readonly roomById = computed(() => new Map(this.roomsState().map((room) => [room.id, room])));
  /** Every camera by id, campus grounds included, so a feed opens wherever its pin is. */
  readonly cameraById = computed(() => {
    const devices = this.deviceById();
    return new Map(this.camerasState().map((camera) => [camera.id, this.withDevice(camera, devices)]));
  });
  readonly deviceById = computed(() => new Map(this.devicesState().map((device) => [device.id, device])));
  readonly floorById = computed(() => new Map(Object.values(this.floors()).flat().map((floor) => [floor.id, floor])));

  /** Live building summary: the Command Center figures and the sidebar badge read this. */
  readonly summary = computed(() => {
    const rooms = this.rooms();
    const counted = rooms.filter((room) => room.countStatus !== 'unavailable' && room.people !== null);
    const people = counted.reduce((total, room) => total + (room.people ?? 0), 0);
    const capacity = rooms.reduce((total, room) => total + room.capacity, 0);
    const devices = this.devices();
    const online = devices.filter((device) => device.connectivity === 'online').length;
    return {
      people,
      capacity,
      unavailableRooms: rooms.filter((room) => room.countStatus === 'unavailable' && room.source !== 'none').length,
      online,
      offline: devices.length - online,
      total: devices.length,
      alerts: this.openAlerts().length,
      critical: this.openAlerts().filter((alert) => alert.severity === 'critical').length,
    };
  });

  constructor() {
    for (const [floorId, { versions }] of Object.entries(this.plans.records())) if (versions.length) this.applyPlan(floorId, versions[0].plan);
    this.restoreChanges();
    this.restore();
    const destroyRef = inject(DestroyRef);
    const clock = setInterval(() => {
      this.now.set(Date.now());
      this.runVacancyTimers();
    }, 1000);
    const drift = setInterval(() => this.simulate(), 6000);
    destroyRef.onDestroy(() => {
      clearInterval(clock);
      clearInterval(drift);
    });
  }

  // ── Context actions ────────────────────────────────────────────────────────────────────────────
  setBuilding(slug: string): void {
    this.wholeSite.set(false);
    const site = this.sites().find((entry) => entry.slug === slug);
    if (!site || slug === this.buildingSlug()) return;
    this.buildingSlug.set(slug);
    const floors = this.floors()[slug];
    this.floorId.set(floors[site.commissioning ? 0 : Math.min(5, floors.length - 1)].id);
    this.persist();
  }

  setFloor(floorId: string): void {
    const floor = this.floorById().get(floorId);
    if (!floor) return;
    // The grounds belong to the campus, not a building: they open as the whole campus.
    const campus = campusOfGrounds(floorId);
    if (campus) {
      if (campusOf(this.buildingSlug())?.id !== campus.id) this.setBuilding(campus.buildings[0].slug);
      return this.wholeSite.set(true);
    }
    this.wholeSite.set(false);
    if (floor.buildingSlug !== this.buildingSlug()) this.buildingSlug.set(floor.buildingSlug);
    this.floorId.set(floorId);
    this.persist();
  }

  setPeriod(period: PeriodId): void {
    this.period.set(period);
    this.persist();
  }

  setRole(role: Role): void {
    if (role === this.role()) return;
    this.role.set(role);
    try {
      sessionStorage.setItem(ROLE_KEY, role);
    } catch {
      /* ignore */
    }
  }

  /** The live devices on any floor, a campus's grounds included. */
  devicesOn(floorId: string): Device[] {
    return this.devicesState().filter((device) => device.floorId === floorId);
  }

  /** The camera that streams for a device, on any building or campus. */
  cameraOfDevice(deviceId: string): Camera | undefined {
    for (const camera of this.cameraById().values()) if (camera.deviceId === deviceId) return camera;
    return undefined;
  }

  floorLabel(floorId: string): string {
    return this.floorById().get(floorId)?.label ?? '';
  }

  /** "Meeting Room A · Level 5". */
  locationLabel(floorId: string, roomId: string | null): string {
    const room = roomId ? this.roomById().get(roomId) : undefined;
    const floor = this.floorLabel(floorId);
    return room ? `${room.name} · ${floor}` : floor;
  }

  lighting(roomId: string): RoomLighting {
    const lights = (this.devicesByRoom().get(roomId) ?? []).filter((device) => LIGHTING.has(device.type));
    const on = lights.filter((device) => device.state.on);
    const level = on.length ? Math.round(on.reduce((total, device) => total + (device.state.level ?? 100), 0) / on.length) : 0;
    return { total: lights.length, on: on.length, level };
  }

  /** Site settings exclude whole floors from automation. */
  isExcluded(roomId: string): boolean {
    const room = this.roomById().get(roomId);
    return !!room && this.siteConfig().excludedFloors.includes(room.floorId);
  }

  overrideFor(roomId: string): ManualOverride | undefined {
    return this.overrides().find((item) => item.roomId === roomId);
  }

  /** Vacancy delay that applies to a room, or null when no enabled vacancy rule covers it. */
  vacancyDelay(roomId: string): number | null {
    const rule = this.rules().find((entry) => entry.enabled && entry.trigger.kind === 'occupancy' && entry.trigger.event === 'vacancy' && this.ruleCovers(entry.target, roomId));
    return rule && rule.trigger.kind === 'occupancy' ? rule.trigger.delaySec : null;
  }

  rulesForRoom(roomId: string): Rule[] {
    return this.rules().filter((rule) => this.ruleCovers(rule.target, roomId));
  }

  /** Rooms a rule target reaches (a group reaches the rooms of its devices). */
  ruleCovers(target: RuleTarget, roomId: string): boolean {
    const room = this.roomById().get(roomId);
    if (!room) return false;
    switch (target.kind) {
      case 'room':
        return target.id === roomId;
      case 'floor':
        return target.id === room.floorId;
      case 'device':
        return this.deviceById().get(target.id)?.roomId === roomId;
      case 'group': {
        const group = this.groupsState().find((entry) => entry.id === target.id);
        const byId = this.deviceById();
        return !!group?.deviceIds.some((id) => byId.get(id)?.roomId === roomId);
      }
    }
  }

  // ── Commands ───────────────────────────────────────────────────────────────────────────────────
  /**
   * Sends one command to many devices. Each device resolves on its own: confirmed when it
   * acknowledges, failed when it rejects, unconfirmed when it stays silent (offline).
   */
  sendCommand(label: string, deviceIds: readonly string[], next: (device: Device) => DeviceState, actor = this.userName): CommandRun | null {
    if (actor === this.userName && !this.canControl()) {
      this.toast.danger('Viewers can’t send commands', 'Ask an administrator for operator access to this location.');
      return null;
    }
    const byId = this.deviceById();
    const devices = deviceIds.map((id) => byId.get(id)).filter((device): device is Device => !!device && device.control !== null);
    if (!devices.length) return null;
    const run: CommandRun = {
      id: `cmd-${Date.now()}-${Math.round(Math.random() * 1000)}`,
      label,
      startedAt: Date.now(),
      targets: devices.map((device) => ({
        deviceId: device.id,
        deviceName: device.name,
        location: this.locationLabel(device.floorId, device.roomId),
        outcome: 'pending',
      })),
    };
    this.commandRunsState.update((runs) => [run, ...runs].slice(0, 20));
    this.intents.set(run.id, next);

    let remaining = devices.length;
    devices.forEach((device, index) => {
      const offline = device.connectivity === 'offline';
      const rejected = !offline && devices.length > 3 && Math.random() < 0.05;
      const delay = offline ? 2600 + Math.random() * 600 : 280 + Math.min(index, 24) * 45 + Math.random() * 700;
      setTimeout(() => {
        const outcome = offline ? 'unconfirmed' : rejected ? 'failed' : 'confirmed';
        const detail = offline ? 'No acknowledgement — device offline' : rejected ? 'Device rejected the command' : undefined;
        if (outcome === 'confirmed') this.patchDevice(device.id, { state: next(device), updatedAt: Date.now() });
        this.resolveTarget(run.id, device.id, outcome, detail);
        if (--remaining === 0) this.finishRun(run.id, actor);
      }, delay);
    });
    return run;
  }

  setLights(deviceIds: readonly string[], on: boolean, label: string, actor?: string): CommandRun | null {
    return this.sendCommand(label, deviceIds, (device) => ({ ...device.state, on, level: device.type === 'light' ? (on ? device.state.level || 80 : 0) : undefined }), actor);
  }

  setLevel(deviceId: string, level: number): CommandRun | null {
    const device = this.deviceById().get(deviceId);
    return this.sendCommand(`${device?.name ?? 'Light'} → ${level}%`, [deviceId], (current) => ({ ...current.state, on: level > 0, level }));
  }

  setSetpoint(deviceIds: readonly string[], setpoint: number, label: string): CommandRun | null {
    return this.sendCommand(label, deviceIds, (device) => ({ ...device.state, setpoint }));
  }

  roomLightIds(roomId: string): string[] {
    return (this.devicesByRoom().get(roomId) ?? []).filter((device) => LIGHTING.has(device.type)).map((device) => device.id);
  }

  /** Re-sends a command's intent to the devices that failed or never answered. */
  retryCommand(runId: string): CommandRun | null {
    const run = this.commandRunsState().find((entry) => entry.id === runId);
    const next = this.intents.get(runId);
    if (!run || !next) return null;
    const ids = run.targets.filter((target) => target.outcome === 'failed' || target.outcome === 'unconfirmed').map((target) => target.deviceId);
    return this.sendCommand(`${run.label} (retry)`, ids, next);
  }

  // ── Groups ─────────────────────────────────────────────────────────────────────────────────────
  saveGroup(group: DeviceGroup): void {
    const exists = this.groupsState().some((entry) => entry.id === group.id);
    this.groupsState.update((groups) => (exists ? groups.map((entry) => (entry.id === group.id ? group : entry)) : [group, ...groups]));
    this.log('settings', exists ? 'Group updated' : 'Group created', group.name, `${group.deviceIds.length} devices`);
    this.toast.success(exists ? 'Group saved' : 'Group created', `${group.name} · ${group.deviceIds.length} devices`);
  }

  deleteGroup(id: string): void {
    const group = this.groupsState().find((entry) => entry.id === id);
    if (!group) return;
    this.groupsState.update((groups) => groups.filter((entry) => entry.id !== id));
    this.log('settings', 'Group deleted', group.name);
    this.toast.info('Group deleted', group.name);
  }

  private resolveTarget(runId: string, deviceId: string, outcome: CommandTarget['outcome'], detail?: string): void {
    this.commandRunsState.update((runs) =>
      runs.map((run) =>
        run.id !== runId ? run : { ...run, targets: run.targets.map((target) => (target.deviceId === deviceId ? { ...target, outcome, detail } : target)) },
      ),
    );
  }

  private finishRun(runId: string, actor: string): void {
    const run = this.commandRunsState().find((entry) => entry.id === runId);
    if (!run) return;
    const confirmed = run.targets.filter((target) => target.outcome === 'confirmed').length;
    const failed = run.targets.filter((target) => target.outcome === 'failed').length;
    const unconfirmed = run.targets.filter((target) => target.outcome === 'unconfirmed').length;
    const outcome = [`${confirmed} confirmed`, failed ? `${failed} failed` : '', unconfirmed ? `${unconfirmed} unconfirmed` : ''].filter(Boolean).join(' · ');
    this.log('command', run.label, run.targets.length === 1 ? run.targets[0].deviceName : `${run.targets.length} devices`, outcome, actor);
  }

  // ── Overrides ──────────────────────────────────────────────────────────────────────────────────
  addOverride(roomId: string, state: 'on' | 'off', minutes: number): void {
    const room = this.roomById().get(roomId);
    if (!room || !this.canControl()) return;
    const label = `${room.name}, ${this.floorLabel(room.floorId)}`;
    this.overridesState.update((list) => [
      ...list.filter((item) => item.roomId !== roomId),
      { id: `ovr-${Date.now()}`, buildingSlug: room.buildingSlug, targetLabel: label, roomId, state, setBy: this.userName, setAt: Date.now(), expiresAt: Date.now() + minutes * 60_000 },
    ]);
    this.setLights(this.roomLightIds(roomId), state === 'on', `Manual override · lights ${state} for ${minutes >= 60 ? `${minutes / 60} h` : `${minutes} min`}`);
    this.patchRoom(roomId, { vacantSince: null });
  }

  clearOverride(id: string): void {
    const item = this.overridesState().find((entry) => entry.id === id);
    if (!item || !this.canControl()) return;
    this.overridesState.update((list) => list.filter((entry) => entry.id !== id));
    this.log('command', 'Ended manual override', item.targetLabel);
  }

  // ── Rules ──────────────────────────────────────────────────────────────────────────────────────
  saveRule(rule: Rule): void {
    const exists = this.rulesState().some((entry) => entry.id === rule.id);
    this.rulesState.update((list) => (exists ? list.map((entry) => (entry.id === rule.id ? rule : entry)) : [rule, ...list]));
    this.log('rule', exists ? 'Edited rule' : 'Created rule', rule.name);
  }

  toggleRule(id: string, enabled: boolean): void {
    const rule = this.rulesState().find((entry) => entry.id === id);
    if (!rule) return;
    this.rulesState.update((list) => list.map((entry) => (entry.id === id ? { ...entry, enabled, updatedAt: Date.now() } : entry)));
    this.log('rule', enabled ? 'Enabled rule' : 'Disabled rule', rule.name);
  }

  deleteRule(id: string): void {
    const rule = this.rulesState().find((entry) => entry.id === id);
    if (!rule) return;
    this.rulesState.update((list) => list.filter((entry) => entry.id !== id));
    this.log('rule', 'Deleted rule', rule.name);
  }

  /** Runs a rule now (from its menu): reports what it changed, as the scheduler would. */
  runRuleNow(id: string): void {
    const rule = this.rulesState().find((entry) => entry.id === id);
    if (!rule || !this.canControl()) return;
    const rooms = this.rooms().filter((room) => this.ruleCovers(rule.target, room.id));
    const occupied = rooms.filter((room) => (room.people ?? 0) > 0 || room.countStatus !== 'live');
    const allowed = rooms.filter((room) => !this.isExcluded(room.id));
    const excluded = rooms.length - allowed.length;
    const eligible = rule.action.kind === 'lights-off' ? allowed.filter((room) => !occupied.includes(room) && !this.overrideFor(room.id)) : allowed;
    const ids = eligible.flatMap((room) => (rule.action.kind === 'setpoint' ? (this.devicesByRoom().get(room.id) ?? []).filter((d) => d.type === 'thermostat').map((d) => d.id) : this.roomLightIds(room.id)));
    const kept = allowed.length - eligible.length;
    if (rule.action.kind === 'setpoint') this.setSetpoint(ids, rule.action.value ?? 22, `Rule · ${rule.name}`);
    else this.setLights(ids, rule.action.kind === 'lights-on', `Rule · ${rule.name}`);
    const summary =
      rule.action.kind === 'lights-off'
        ? `${ids.length} lights off in ${eligible.length} empty rooms${kept ? ` · ${kept} occupied or unverified rooms kept on` : ''}`
        : `${ids.length} devices updated`;
    const note = excluded ? ` · ${excluded} excluded ${excluded === 1 ? 'room' : 'rooms'} skipped` : '';
    this.addRun(rule.id, ids.length ? (kept || excluded ? 'partial' : 'success') : 'skipped', (ids.length ? summary : 'Nothing to change') + note);
  }

  // ── Alerts ─────────────────────────────────────────────────────────────────────────────────────
  acknowledge(id: string, note?: string): void {
    this.updateAlert(id, (alert) => ({ ...alert, status: 'acknowledged', owner: alert.owner ?? this.userName }), 'Acknowledged', note);
  }

  assign(id: string, owner: string): void {
    this.updateAlert(id, (alert) => ({ ...alert, owner }), `Assigned to ${owner}`);
  }

  resolve(id: string, note?: string): void {
    this.updateAlert(id, (alert) => ({ ...alert, status: 'resolved', owner: alert.owner ?? this.userName }), 'Resolved', note);
  }

  private updateAlert(id: string, change: (alert: Alert) => Alert, action: string, note?: string): void {
    if (!this.canControl()) {
      this.toast.danger('Viewers can’t change alerts', 'You have read access to this location.');
      return;
    }
    const alert = this.alertsState().find((entry) => entry.id === id);
    if (!alert) return;
    const event = { at: Date.now(), actor: this.userName, action, note: note?.trim() || undefined };
    this.alertsState.update((list) => list.map((entry) => (entry.id === id ? { ...change(entry), history: [...entry.history, event] } : entry)));
    this.log('alert', action, alert.title);
  }

  // ── Users & settings ───────────────────────────────────────────────────────────────────────────
  inviteUser(name: string, email: string, role: Role, locations: string[]): void {
    this.usersState.update((list) => [...list, { id: `u${Date.now()}`, name, email, role, locations, lastActive: null, status: 'invited' }]);
    this.log('permission', `Invited as ${role}`, name);
  }

  changeUserRole(id: string, role: Role): void {
    const user = this.usersState().find((entry) => entry.id === id);
    if (!user || user.role === role) return;
    this.usersState.update((list) => list.map((entry) => (entry.id === id ? { ...entry, role } : entry)));
    this.log('permission', `Changed role ${user.role} → ${role}`, user.name);
  }

  setUserLocations(id: string, locations: string[]): void {
    const user = this.usersState().find((entry) => entry.id === id);
    if (!user) return;
    this.usersState.update((list) => list.map((entry) => (entry.id === id ? { ...entry, locations } : entry)));
    this.log('permission', 'Changed location access', user.name);
  }

  removeUser(id: string): void {
    const user = this.usersState().find((entry) => entry.id === id);
    if (!user) return;
    this.usersState.update((list) => list.filter((entry) => entry.id !== id));
    this.log('permission', 'Removed user', user.name);
  }

  savePrefs(prefs: NotificationPrefs): void {
    this.prefs.set(prefs);
    this.log('settings', 'Updated personal notification preferences', this.userName);
  }

  saveThresholds(thresholds: readonly AlertThreshold[]): void {
    this.thresholds.set(thresholds);
    this.log('settings', 'Updated alert thresholds', `${thresholds.length} rules`);
  }

  saveSiteConfig(config: SiteConfig): void {
    this.siteConfig.set(config);
    this.log('settings', 'Updated site configuration', this.site().name);
  }

  log(category: AuditCategory, action: string, target: string, outcome?: string, actor = this.userName): void {
    const role = actor === this.userName ? this.role() : 'operator';
    this.auditState.update((list) => [{ id: `a${Date.now()}${Math.random()}`, at: Date.now(), actor, role, category, action, target, outcome }, ...list].slice(0, 200));
  }

  /** Turns a camera's continuous recording on or off; logged like any other command. */
  setRecording(cameraId: string, on: boolean): void {
    const camera = this.camerasState().find((entry) => entry.id === cameraId);
    if (!camera || camera.kind !== 'security' || camera.recording === on || !this.canControl()) return;
    this.camerasState.update((list) => list.map((entry) => (entry.id === cameraId ? { ...entry, recording: on } : entry)));
    this.log('command', on ? 'Started recording' : 'Stopped recording', `${camera.name} (${camera.id})`);
    if (on) this.toast.success('Recording started', camera.name);
    else this.toast.warning('Recording stopped', `${camera.name} is live only until recording is turned back on.`);
  }

  // ── Floor plans ────────────────────────────────────────────────────────────────────────────────
  /** The floor as it is live now, in the form the editor works on. */
  planOf(floorId: string): FloorPlan {
    return planOfFloor(
      this.roomsState().filter((room) => room.floorId === floorId),
      this.devicesOn(floorId),
    );
  }

  /** Makes a plan live on every page. The plan it replaces stays available as an earlier version. */
  publishPlan(floorId: string, plan: FloorPlan): boolean {
    const floor = this.floorById().get(floorId);
    if (!floor || !this.isAdmin()) return false;
    const before = this.planOf(floorId);
    this.applyPlan(floorId, plan);
    this.plans.addVersion(floorId, plan, this.userName, before.rooms.length ? before : undefined);
    this.log('settings', 'Published floor plan', `${this.site().name}, ${floor.label}`, `${plan.rooms.length} rooms · ${plan.devices.length} devices`);
    return true;
  }

  private applyPlan(floorId: string, plan: FloorPlan): void {
    const floor = this.floorById().get(floorId);
    if (!floor) return;
    const now = Date.now();
    const known = this.deviceById();
    const devices = plan.devices.map((device) => liveDevice(device, floor, known.get(device.id), now));
    const rooms = plan.rooms.map((room) => liveRoom(room, floor, plan.devices, this.roomById().get(room.id), now));
    this.roomsState.update((list) => [...list.filter((room) => room.floorId !== floorId), ...rooms]);
    this.devicesState.update((list) => [...list.filter((device) => device.floorId !== floorId), ...devices]);
    this.dropStaleReferences();
    this.syncLightGroup(floor, devices);
    const campus = campusOfGrounds(floorId);
    if (campus) this.syncGroundsCameras(campus, plan, devices, now);
    else this.syncAnalyticsCameras(floor, rooms, devices, now);
  }

  /** Outdoor cameras keep their feed; a camera newly placed on the grounds gets one. */
  private syncGroundsCameras(campus: Campus, plan: FloorPlan, devices: readonly Device[], now: number): void {
    const floorId = groundsFloor(campus).id;
    const current = new Map(this.camerasState().flatMap((camera) => (camera.deviceId ? [[camera.deviceId, camera] as const] : [])));
    const cameras = devices
      .filter((device) => device.type === 'occupancy-camera')
      .map((device) => {
        const zone = groundsZone(plan.rooms, device.roomId) ?? campus.name;
        const known = current.get(device.id);
        return known ? { ...known, name: device.name, zone } : groundsCamera(campus, device, zone, `${device.id}-CAM`, now);
      });
    this.camerasState.update((list) => [...list.filter((camera) => camera.floorId !== floorId), ...cameras]);
  }

  /** Groups, overrides, alerts and cameras must not point at rooms or devices a new plan removed. */
  private dropStaleReferences(): void {
    const rooms = this.roomById();
    const devices = this.deviceById();
    this.groupsState.update((list) => list.map((group) => (group.deviceIds.every((id) => devices.has(id)) ? group : { ...group, deviceIds: group.deviceIds.filter((id) => devices.has(id)) })));
    this.overridesState.update((list) => list.filter((item) => !item.roomId || rooms.has(item.roomId)));
    this.alertsState.update((list) =>
      list.map((alert) => {
        const roomId = alert.roomId && rooms.has(alert.roomId) ? alert.roomId : null;
        const deviceId = alert.deviceId && devices.has(alert.deviceId) ? alert.deviceId : null;
        return roomId === alert.roomId && deviceId === alert.deviceId ? alert : { ...alert, roomId, deviceId };
      }),
    );
    this.camerasState.update((list) =>
      list.filter((camera) => !camera.deviceId || devices.has(camera.deviceId)).map((camera) => (camera.roomId && !rooms.has(camera.roomId) ? { ...camera, roomId: null } : camera)),
    );
  }

  /** New lights join the floor's lighting group, which is made for floors that had none. */
  private syncLightGroup(floor: Floor, devices: readonly Device[]): void {
    const id = floorLightGroupId(floor);
    const lights = devices.filter((device) => device.groupIds.includes(id)).map((device) => device.id);
    if (!lights.length) return;
    this.groupsState.update((list) =>
      list.some((group) => group.id === id)
        ? list.map((group) => (group.id === id ? { ...group, deviceIds: [...new Set([...group.deviceIds, ...lights])] } : group))
        : [...list, floorLightGroup(floor, lights)],
    );
  }

  private syncAnalyticsCameras(floor: Floor, rooms: readonly Room[], devices: readonly Device[], now: number): void {
    const current = new Map(this.camerasState().flatMap((camera) => (camera.deviceId ? [[camera.deviceId, camera.id] as const] : [])));
    const cameras = devices.flatMap((device) => {
      const room = device.type === 'occupancy-camera' ? rooms.find((entry) => entry.id === device.roomId) : undefined;
      return room ? [analyticsCamera(current.get(device.id) ?? `${device.id}-CAM`, floor, room, device, now)] : [];
    });
    const placed = new Set(cameras.map((camera) => camera.deviceId));
    const kept = this.camerasState().filter((camera) => camera.floorId !== floor.id || !camera.deviceId);
    if (placed.size || kept.length !== this.camerasState().length) this.camerasState.set([...kept, ...cameras]);
  }

  // ── Simulation ─────────────────────────────────────────────────────────────────────────────────
  /** People drift a little every few seconds; a few rooms empty out or fill up, which drives the rules. */
  private simulate(): void {
    const now = Date.now();
    const freshnessMs = this.siteConfig().freshnessMin * 60_000;
    const arrivals: Room[] = [];
    this.roomsState.update((rooms) =>
      rooms.map((room) => {
        if (room.countStatus === 'unavailable' || room.people === null) return room;
        if (room.countStatus === 'stale') return now - room.countUpdatedAt > freshnessMs ? room : { ...room, countStatus: 'live' };
        const roll = Math.random();
        if (roll > 0.22) return { ...room, countUpdatedAt: now };
        const small = room.capacity <= 14;
        let people = room.people;
        if (small) people = people === 0 ? (Math.random() < 0.3 ? 1 + Math.floor(Math.random() * 3) : 0) : Math.random() < 0.28 ? 0 : people + (Math.random() < 0.5 ? -1 : 1);
        else people = people + Math.round((Math.random() - 0.5) * 4);
        // Rooms rarely go over capacity; when they do it is by a clear margin, which raises an alert.
        const ceiling = Math.random() < 0.02 ? Math.ceil(room.capacity * 1.35) : room.capacity;
        people = Math.max(0, Math.min(ceiling, people));
        const vacantSince = people === 0 ? (room.people === 0 ? room.vacantSince : now) : null;
        if (room.people === 0 && people > 0) arrivals.push(room);
        const co2 = Math.round(Math.max(420, Math.min(1500, room.co2 + (people / Math.max(1, room.capacity) - 0.4) * 60 + (Math.random() - 0.5) * 40)));
        return { ...room, people, vacantSince, countUpdatedAt: now, co2 };
      }),
    );
    this.syncCounters();
    for (const room of arrivals) this.handleArrival(room.id);
    this.checkCapacity();
  }

  /** Occupancy sensors and cameras mirror their room's latest count. */
  private syncCounters(): void {
    const rooms = this.roomById();
    this.devicesState.update((devices) =>
      devices.map((device) => {
        if (device.type !== 'occupancy-camera' && device.type !== 'occupancy-sensor') return device;
        const room = rooms.get(device.roomId ?? '');
        if (!room || room.people === null || device.state.reading === room.people) return device;
        return { ...device, state: { ...device.state, reading: room.people }, updatedAt: room.countUpdatedAt };
      }),
    );
  }

  private handleArrival(roomId: string): void {
    const rule = this.rules().find((entry) => entry.enabled && entry.trigger.kind === 'occupancy' && entry.trigger.event === 'arrival' && this.ruleCovers(entry.target, roomId));
    const room = this.roomById().get(roomId);
    if (!rule || !room || this.isExcluded(roomId) || this.overrideFor(roomId) || this.lighting(roomId).on > 0) return;
    const ids = this.roomLightIds(roomId);
    if (!ids.length) return;
    this.setLights(ids, true, `Rule · ${rule.name}`, 'Automation');
    this.addRun(rule.id, 'success', `${room.name}: count 0 → ${room.people} — ${ids.length} lights on`);
  }

  /**
   * Vacancy rule: a valid count at zero starts a timer; after the delay the room's lights switch off.
   * Missing or late counts pause it (the timer resets), and a manual override always wins.
   */
  private runVacancyTimers(): void {
    const now = Date.now();
    for (const room of this.rooms()) {
      if (room.vacantSince === null) continue;
      if (room.countStatus !== 'live' || room.people !== 0) {
        this.patchRoom(room.id, { vacantSince: null });
        continue;
      }
      const delay = this.vacancyDelay(room.id);
      if (delay === null || !room.automation || this.isExcluded(room.id) || this.overrideFor(room.id)) continue;
      if (now - room.vacantSince < delay * 1000) continue;
      const lit = (this.devicesByRoom().get(room.id) ?? []).filter((device) => LIGHTING.has(device.type) && device.state.on);
      this.patchRoom(room.id, { vacantSince: null });
      if (!lit.length) continue;
      const rule = this.rules().find((entry) => entry.enabled && entry.trigger.kind === 'occupancy' && entry.trigger.event === 'vacancy' && this.ruleCovers(entry.target, room.id));
      this.setLights(lit.map((device) => device.id), false, `Rule · ${rule?.name ?? 'Vacancy'}`, 'Automation');
      if (rule) this.addRun(rule.id, 'success', `${room.name}: empty ${delay}s — ${lit.length} ${lit.length === 1 ? 'light' : 'lights'} off`);
    }
  }

  private checkCapacity(): void {
    if (!this.siteConfig().capacityAlerts) return;
    const open = new Set(this.alertsState().filter((alert) => alert.category === 'occupancy' && alert.status !== 'resolved').map((alert) => alert.roomId));
    for (const room of this.rooms()) {
      if (room.people === null || room.capacity === 0 || room.people < room.capacity * 1.15 || room.people <= room.capacity || open.has(room.id)) continue;
      if (room.kind === 'corridor' || room.kind === 'core') continue;
      const alert: Alert = {
        id: `${siteCode(this.site())}-AL-${String(Date.now()).slice(-5)}`,
        severity: 'medium',
        category: 'occupancy',
        title: `Over capacity — ${room.name}`,
        detail: `${room.people} people counted against a configured capacity of ${room.capacity}.`,
        buildingSlug: room.buildingSlug,
        floorId: room.floorId,
        roomId: room.id,
        deviceId: (this.devicesByRoom().get(room.id) ?? []).find((device) => device.type === 'occupancy-camera' || device.type === 'occupancy-sensor')?.id ?? null,
        source: room.source === 'camera' ? 'Camera analytics' : 'People counter',
        createdAt: Date.now(),
        owner: null,
        status: 'active',
        history: [{ at: Date.now(), actor: room.source === 'camera' ? 'Camera analytics' : 'People counter', action: 'Raised' }],
      };
      this.alertsState.update((list) => [alert, ...list]);
      this.toast.warning(alert.title, `${this.floorLabel(room.floorId)} · ${room.people}/${room.capacity} people`);
      return; // one new alert per tick keeps the feed calm
    }
  }

  private addRun(ruleId: string, outcome: RuleRun['outcome'], summary: string): void {
    this.ruleRunsState.update((runs) => [{ id: `run-${Date.now()}-${Math.random()}`, ruleId, at: Date.now(), outcome, summary }, ...runs].slice(0, 300));
  }

  private patchRoom(id: string, patch: Partial<Room>): void {
    this.roomsState.update((rooms) => rooms.map((room) => (room.id === id ? { ...room, ...patch } : room)));
  }

  private withDevice(camera: Camera, devices: ReadonlyMap<string, Device>): Camera {
    const device = camera.deviceId ? devices.get(camera.deviceId) : undefined;
    if (!device) return camera;
    const status = device.connectivity === 'online' ? 'live' : 'offline';
    return status === camera.status ? camera : { ...camera, status, lastFrameAt: status === 'live' ? Date.now() : device.updatedAt };
  }

  private patchDevice(id: string, patch: Partial<Device>): void {
    this.devicesState.update((devices) => devices.map((device) => (device.id === id ? { ...device, ...patch } : device)));
  }

  private persist(): void {
    try {
      sessionStorage.setItem(CONTEXT_KEY, JSON.stringify({ building: this.buildingSlug(), floor: this.floorId(), period: this.period() }));
    } catch {
      /* ignore */
    }
  }

  /** Lays saved changes over the seed once published floor plans are in, then keeps saving them. */
  private restoreChanges(): void {
    this.keep(this.logs.devices, this.devicesState);
    this.keep(this.logs.groups, this.groupsState);
    this.keep(this.logs.alerts, this.alertsState);
    this.keep(this.logs.rules, this.rulesState);
    this.keep(this.logs.overrides, this.overridesState);
    this.keep(this.logs.audit, this.auditState);
    this.keep(this.logs.users, this.usersState);
    this.keep(this.logs.cameras, this.camerasState);
    saveValue('sb-notification-prefs', this.prefs);
    saveValue('sb-thresholds', this.thresholds);
    saveValue('sb-site-config', this.siteConfig);
  }

  private keep<T>(log: ChangeLog<T>, state: WritableSignal<readonly T[]>): void {
    state.set(log.overlay(state()));
    log.watch(state);
  }

  private restore(): void {
    try {
      const saved = JSON.parse(sessionStorage.getItem(CONTEXT_KEY) || '{}') as { building?: string; floor?: string; period?: PeriodId };
      if (saved.building && this.sites().some((site) => site.slug === saved.building)) this.buildingSlug.set(saved.building);
      if (saved.floor && this.floorById().get(saved.floor)?.buildingSlug === this.buildingSlug()) this.floorId.set(saved.floor);
      if (saved.period) this.period.set(saved.period);
      const role = sessionStorage.getItem(ROLE_KEY) as Role | null;
      if (role === 'admin' || role === 'operator' || role === 'viewer') this.role.set(role);
    } catch {
      /* ignore */
    }
  }
}

/** A building from the Add building form; its ground floor counts as one of its floors. */
function siteOf(building: Building): BuildingSite {
  const timeZone = building.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return { slug: building.slug, name: building.name, short: building.name, floors: building.floors - 1, timeZone, zoneLabel: zoneOffset(timeZone), commissioning: true, residential: building.type === 'residential' };
}

function readUserName(): string {
  try {
    const user = JSON.parse(secureStorage.get('user') || '{}') as { username?: string; first_name?: string; last_name?: string };
    return user.username?.trim() || [user.first_name, user.last_name].filter(Boolean).join(' ') || 'You';
  } catch {
    return 'You';
  }
}

/** The standard demo portfolio, built once per session from the seed functions. */
function buildDemo(now: number): Dataset {
  const floors = Object.fromEntries(SITES.map((site) => [site.slug, floorsFor(site)]));
  const rooms = SITES.flatMap((site) => roomsFor(site, floors[site.slug], now));
  const bySite = <T extends { buildingSlug: string }>(list: readonly T[], slug: string) => list.filter((item) => item.buildingSlug === slug);
  const devices = SITES.flatMap((site) => devicesFor(site, floors[site.slug], bySite(rooms, site.slug), now));
  const outdoor = CAMPUSES.flatMap((campus) => campusDevicesFor(campus, now));
  const grounds = CAMPUSES.flatMap((campus) => campusRoomsFor(campus, now));
  const groups = SITES.flatMap((site) => groupsFor(site, floors[site.slug], bySite(devices, site.slug), bySite(rooms, site.slug)));
  const alerts = SITES.flatMap((site) => alertsFor(site, floors[site.slug], bySite(rooms, site.slug), bySite(devices, site.slug), now));
  const rules = SITES.flatMap((site) => rulesFor(site, floors[site.slug], bySite(rooms, site.slug), now));
  return {
    rooms: [...rooms, ...grounds],
    devices: [...devices, ...outdoor],
    groups,
    alerts,
    rules,
    runs: runsFor(rules, now),
    overrides: overridesFor(rooms, now),
    audit: auditSeed(now),
    users: usersSeed(now),
    cameras: [
      ...SITES.flatMap((site) => camerasFor(site, floors[site.slug], bySite(rooms, site.slug), bySite(devices, site.slug), now)),
      ...CAMPUSES.flatMap((campus) => campusCamerasFor(campus, now)),
    ],
  };
}
