import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { FloorMapMode } from '../../../shared/ui/floor-map/floor-map';
import {
  AlertAssignment,
  AlertDecision,
  Asset,
  AssetMotion,
  AtAlert,
  AtRole,
  AuditAction,
  AuditEntry,
  Connectivity,
  Custody,
  Disposal,
  DisposalMethod,
  AtFloor,
  Facility,
  FacilityKind,
  Movement,
  Person,
  PersonVisit,
  Reader,
  SafetyZone,
  Thresholds,
  TrackingTech,
  WorkOrder,
  WorkOrderKind,
  Zone,
} from './at.model';
import { sharedZoneAlerts } from './at-proximity';
import { ACTIVE_KINDS, FACILITIES, FLOORS, ZONES, readerIn, readerSpot, seed } from './at.seed';
import { CATEGORIES, DAY, TECH, isVehicle } from './at.format';
import { zoneOffset } from '../../buildings/workspace/sb.seed';
import { ChangeLog, loadValue, saveValue } from '../../../shared/state/demo-storage';

const MIN = 60_000;
const TICK_MS = 5000;

/**
 * A badge moves only when a doorway reader reads it in a new zone: now and then a member of staff
 * goes to another of their usual zones, and rarely strays to any zone on the floor.
 */
function nextZone(person: Person, zones: ReadonlyMap<string, Zone>): Zone | undefined {
  if (Math.random() >= 0.03) return undefined;
  const stray = Math.random() < 0.12;
  const pool = stray
    ? [...zones.values()].filter((zone) => zone.floorId === person.floorId).map((zone) => zone.id)
    : (person.rounds ?? []);
  const options = pool.filter((id) => id !== person.zoneId);
  return options.length ? zones.get(options[Math.floor(Math.random() * options.length)]) : undefined;
}

/** One tick of a vehicle tag's motion: now and then a driver stops or sets off; one in the workshop stays put. */
function nextMotion(motion: AssetMotion, usable: boolean, now: number): AssetMotion {
  const state = !usable ? 'stationary' : Math.random() < 0.04 ? (motion.state === 'moving' ? 'stationary' : 'moving') : motion.state;
  return state === motion.state ? motion : { state, since: now };
}

/** A tag with no motion report of its own counts as moving this long after it changes zone. */
const MOVING_WINDOW = 3 * 60_000;

const USER: Readonly<Record<AtRole, string>> = { admin: 'Ali Mujtaba', manager: 'Sana Riaz', viewer: 'Guest viewer' };

/** What the Add facility form provides. */
export interface ReaderDraft {
  readonly name: string;
  readonly tech: TrackingTech;
  readonly zoneId: string;
}

export interface BadgeDraft {
  readonly name: string;
  /** Job title, e.g. "Forklift operator". */
  readonly detail: string;
  readonly tagId: string;
  /** Usual zones; the first is where they start. */
  readonly zoneIds: readonly string[];
}

export interface FacilityDraft {
  readonly name: string;
  readonly short: string;
  readonly kind: FacilityKind;
  readonly address: string;
  readonly timeZone: string;
  readonly floors: number;
}

interface AddedFacilities {
  readonly facilities: readonly Facility[];
  readonly floors: readonly AtFloor[];
}

const ADDED_FACILITIES_KEY = 'twinscape:added-facilities';

function loadAddedFacilities(): AddedFacilities {
  try {
    const parsed = JSON.parse(localStorage.getItem(ADDED_FACILITIES_KEY) ?? 'null') as AddedFacilities | null;
    return parsed && Array.isArray(parsed.facilities) && Array.isArray(parsed.floors) ? parsed : { facilities: [], floors: [] };
  } catch {
    return { facilities: [], floors: [] };
  }
}

/** One facility's slice of the demo state. */
interface FacilityScope {
  readonly floors: ReadonlySet<string>;
  readonly zones: ReadonlyMap<string, Zone>;
  readonly assets: readonly Asset[];
  readonly activeAssets: readonly Asset[];
  readonly people: readonly Person[];
  readonly readers: readonly Reader[];
  readonly safetyZones: readonly SafetyZone[];
}

/** What the registry form and the CSV import provide; the store fills in tracking state. */
export interface AssetDraft {
  readonly name: string;
  readonly category: string;
  readonly tagId: string;
  readonly tech: Asset['tech'];
  readonly serial: string;
  readonly model: string;
  readonly manufacturer: string;
  readonly owner: string;
  readonly homeZoneId: string;
  readonly critical: boolean;
  readonly cost: number;
  readonly purchasedAt: number;
  readonly warrantyUntil: number;
  readonly serviceEveryDays: number | null;
}

export interface CheckoutDraft {
  readonly holder: string;
  readonly holderRole: string;
  readonly department: string;
  readonly dueAt: number;
  readonly note?: string;
}

export interface ImportResult {
  readonly added: number;
  readonly skipped: readonly string[];
}

/**
 * Indoor Asset Tracker state for the demo: facilities, their zones, readers and tags, the asset
 * lifecycle (custody, maintenance, disposal) and the alert rules evaluated over all of it. Tags move
 * on their own every few seconds so the map and "last seen" stay live. Every change is written to the
 * asset's audit trail with the acting user.
 */
function breachedRules(asset: Asset, rules: readonly SafetyZone[]): SafetyZone[] {
  return rules.filter((rule) => {
    if (!rule.active || rule.appliesTo !== 'assets' || (rule.categories.length && !rule.categories.includes(asset.category))) return false;
    const inside = rule.zoneIds.includes(asset.zoneId);
    return rule.rule === 'keep-in' ? !inside : inside;
  });
}

function isThresholds(value: unknown): value is Thresholds {
  const keys: (keyof Thresholds)[] = ['uncertainAfterMin', 'missingAfterMin', 'batteryLowPct', 'serviceDueDays', 'warrantyDays'];
  return typeof value === 'object' && value !== null && keys.every((key) => typeof (value as Record<string, unknown>)[key] === 'number');
}

@Injectable({ providedIn: 'root' })
export class AssetStore {
  private readonly started = Date.now();
  private readonly data = seed(this.started);

  /** Facilities the operator added: saved in the browser, each with empty floors ready for zones. */
  private readonly added = signal<AddedFacilities>(loadAddedFacilities());
  readonly facilities = computed<readonly Facility[]>(() => [...FACILITIES, ...this.added().facilities.filter((item) => ACTIVE_KINDS.has(item.kind))]);
  private readonly allFloors = computed<readonly AtFloor[]>(() => [...FLOORS, ...this.added().floors]);
  readonly facilityId = signal(FACILITIES[0].id);
  readonly role = signal<AtRole>('admin');
  readonly now = signal(this.started);
  /** Plan or 3D, shared by every map in the tracker and kept while moving between pages. */
  readonly mapMode = signal<FloorMapMode>('2d');

  // What people add, edit and remove is kept across reloads; the live simulation is not (see ChangeLog).
  private readonly logs = {
    assets: new ChangeLog<Asset>('at-assets', {
      idOf: (asset) => asset.id,
      editable: ({ x, y, zoneId, floorId, lastSeenAt, motion, ...rest }) => rest,
      refresh: (asset, elapsed) => ({ ...asset, lastSeenAt: asset.lastSeenAt + elapsed, motion: asset.motion && { ...asset.motion, since: asset.motion.since === null ? null : asset.motion.since + elapsed } }),
    }),
    readers: new ChangeLog<Reader>('at-readers', {
      idOf: (reader) => reader.id,
      editable: ({ lastHeartbeatAt, ...rest }) => rest,
      refresh: (reader, elapsed) => ({ ...reader, lastHeartbeatAt: reader.lastHeartbeatAt + elapsed }),
    }),
    people: new ChangeLog<Person>('at-people', {
      idOf: (person) => person.id,
      editable: ({ x, y, zoneId, floorId, readerId, lastSeenAt, ...rest }) => rest,
      refresh: (person, elapsed) => ({ ...person, lastSeenAt: person.lastSeenAt + elapsed }),
    }),
    audit: new ChangeLog<AuditEntry>('at-audit', { idOf: (entry) => entry.id }),
    orders: new ChangeLog<WorkOrder>('at-work-orders', { idOf: (order) => order.id }),
    disposals: new ChangeLog<Disposal>('at-disposals', { idOf: (disposal) => disposal.id }),
    safety: new ChangeLog<SafetyZone>('at-safety-zones', { idOf: (zone) => zone.id }),
  };

  private readonly assetsState = signal(this.logs.assets.overlay(this.data.assets));
  private readonly readersState = signal(this.logs.readers.overlay(this.data.readers));
  private readonly peopleState = signal(this.logs.people.overlay(this.data.people));
  private readonly visitsState = signal(this.data.personVisits);
  private readonly movementsState = signal(this.data.movements);
  private readonly auditState = signal(this.logs.audit.overlay(this.data.audit));
  private readonly ordersState = signal(this.logs.orders.overlay(this.data.workOrders));
  private readonly disposalsState = signal(this.logs.disposals.overlay(this.data.disposals));
  private readonly safetyState = signal(this.logs.safety.overlay(this.data.safetyZones));
  private readonly decisions = signal<ReadonlyMap<string, AlertDecision>>(new Map(loadValue<[string, AlertDecision][]>('at-alert-decisions', [], Array.isArray)));
  private readonly assignments = signal<ReadonlyMap<string, AlertAssignment>>(new Map(loadValue<[string, AlertAssignment][]>('at-alert-assignments', [], Array.isArray)));
  private readonly floorByFacility = signal<Readonly<Record<string, string>>>({});

  readonly thresholds = signal<Thresholds>(loadValue('at-thresholds', { uncertainAfterMin: 15, missingAfterMin: 120, batteryLowPct: 20, serviceDueDays: 14, warrantyDays: 30 }, isThresholds));

  readonly userName = computed(() => USER[this.role()]);
  readonly canManage = computed(() => this.role() !== 'viewer');
  readonly isAdmin = computed(() => this.role() === 'admin');

  readonly facility = computed<Facility>(() => this.facilities().find((item) => item.id === this.facilityId()) ?? FACILITIES[0]);
  readonly kind = computed(() => this.facility().kind);
  readonly categories = computed(() => CATEGORIES[this.kind()]);
  readonly floors = computed(() => this.allFloors().filter((floor) => floor.facilityId === this.facilityId()));
  readonly floorId = computed(() => this.floorByFacility()[this.facilityId()] ?? this.floors()[0]?.id ?? '');
  readonly floor = computed(() => this.floors().find((floor) => floor.id === this.floorId()) ?? this.floors()[0]);
  readonly zones = computed(() => {
    const floors = new Set(this.floors().map((floor) => floor.id));
    return ZONES.filter((zone) => floors.has(zone.floorId));
  });
  readonly zoneById = computed(() => new Map(this.zones().map((zone) => [zone.id, zone])));

  readonly assets = computed(() => this.assetsState().filter((asset) => asset.facilityId === this.facilityId()));
  readonly assetById = computed(() => new Map(this.assets().map((asset) => [asset.id, asset])));
  /** Assets the tracker still expects to see; retired and pending-disposal stock is out of the count. */
  readonly activeAssets = computed(() => this.assets().filter((asset) => asset.lifecycle !== 'retired' && asset.lifecycle !== 'pending_disposal'));
  readonly readers = computed(() => {
    const floors = new Set(this.floors().map((floor) => floor.id));
    return this.readersState().filter((reader) => floors.has(reader.floorId));
  });
  readonly people = computed(() => this.peopleState().filter((person) => person.facilityId === this.facilityId()));
  /** A person's stays today, latest first, from the readers that saw them move. */
  visitsFor(personId: string): readonly PersonVisit[] {
    const midnight = new Date(this.now()).setHours(0, 0, 0, 0);
    return this.visitsState()
      .filter((visit) => visit.personId === personId && (visit.leftAt ?? Infinity) >= midnight)
      .sort((a, b) => b.enteredAt - a.enteredAt);
  }
  readonly workOrders = computed(() => {
    const ids = this.assetById();
    return this.ordersState().filter((order) => ids.has(order.assetId));
  });
  readonly disposals = computed(() => {
    const ids = this.assetById();
    return this.disposalsState().filter((item) => ids.has(item.assetId));
  });
  /** The facility's audit trail, newest first: custody history, reports and the activity feed read it. */
  readonly auditLog = computed(() => {
    const ids = this.assetById();
    return this.auditState()
      .filter((entry) => ids.has(entry.assetId))
      .sort((a, b) => b.at - a.at);
  });
  readonly movements = computed(() => {
    const ids = this.assetById();
    return this.movementsState().filter((move) => ids.has(move.assetId));
  });
  /** When each asset last changed zone. */
  private readonly lastMoveAt = computed(() => {
    const at = new Map<string, number>();
    for (const move of this.movementsState()) at.set(move.assetId, Math.max(at.get(move.assetId) ?? 0, move.at));
    return at;
  });

  /**
   * Moving or stationary: what a vehicle's tag reports, or for any other tag, moving for a few minutes
   * after it changed zone and stationary since then.
   */
  motion(asset: Asset): AssetMotion {
    if (asset.motion) return asset.motion;
    const moved = this.lastMoveAt().get(asset.id) ?? null;
    return moved !== null && this.now() - moved < MOVING_WINDOW ? { state: 'moving', since: moved } : { state: 'stationary', since: moved };
  }
  readonly safetyZones = computed(() => this.safetyState().filter((item) => item.facilityId === this.facilityId()));
  /** Every tag in use across facilities: a physical tag can be on only one asset. */
  readonly allTags = computed(() => this.assetsState().map((asset) => ({ id: asset.id, tag: asset.tagId.toLowerCase() })));

  constructor() {
    this.logs.assets.watch(this.assetsState);
    this.logs.readers.watch(this.readersState);
    this.logs.people.watch(this.peopleState);
    this.logs.audit.watch(this.auditState);
    this.logs.orders.watch(this.ordersState);
    this.logs.disposals.watch(this.disposalsState);
    this.logs.safety.watch(this.safetyState);
    saveValue('at-alert-decisions', this.decisions, (map) => [...map]);
    saveValue('at-alert-assignments', this.assignments, (map) => [...map]);
    saveValue('at-thresholds', this.thresholds);
    const clock = setInterval(() => this.tick(), TICK_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(clock));
  }

  // ── Reads ──────────────────────────────────────────────────────────────────────────────────────

  /** Live tags drop to uncertain, then missing, as their last read ages; passive tags are never "missing" between scans. */
  connectivity(asset: Asset): Connectivity {
    const age = (this.now() - asset.lastSeenAt) / MIN;
    const limits = this.thresholds();
    if (!TECH[asset.tech].live && age < 7 * 24 * 60) return 'online';
    if (age >= limits.missingAfterMin) return 'missing';
    return age >= limits.uncertainAfterMin ? 'uncertain' : 'online';
  }

  /** Safety rules this asset is breaking now, e.g. a forklift inside a keep-out zone. */
  breaches(asset: Asset): readonly SafetyZone[] {
    return breachedRules(asset, this.safetyZones());
  }

  /** WMS has the asset in another zone than the one it is read in. */
  wmsConflict(asset: Asset): boolean {
    return !!asset.wms && asset.wms.zoneId !== asset.zoneId;
  }

  zoneName(zoneId: string | null | undefined): string {
    return (zoneId && this.zoneById().get(zoneId)?.name) || '—';
  }

  locationLabel(asset: Pick<Asset, 'floorId' | 'zoneId'>): string {
    const floor = this.floors().find((item) => item.id === asset.floorId);
    return `${this.zoneName(asset.zoneId)}${floor && this.floors().length > 1 ? ` · ${floor.label}` : ''}`;
  }

  nextServiceAt(asset: Asset): number | null {
    return asset.serviceEveryDays && asset.lastServiceAt ? asset.lastServiceAt + asset.serviceEveryDays * DAY : null;
  }

  movementsFor(assetId: string): Movement[] {
    return this.movementsState()
      .filter((move) => move.assetId === assetId)
      .sort((a, b) => b.at - a.at);
  }

  auditFor(assetId: string): AuditEntry[] {
    return this.auditState()
      .filter((entry) => entry.assetId === assetId)
      .sort((a, b) => b.at - a.at);
  }

  ordersFor(assetId: string): WorkOrder[] {
    return this.ordersState()
      .filter((order) => order.assetId === assetId)
      .sort((a, b) => b.dueAt - a.dueAt);
  }

  disposalFor(assetId: string): Disposal | undefined {
    return this.disposalsState().find((item) => item.assetId === assetId && item.status !== 'rejected');
  }

  // ── Alerts ─────────────────────────────────────────────────────────────────────────────────────

  /** One facility's stock and setup, for the rules and the portfolio (the rest of the store is the open facility's). */
  private scopeOf(facilityId: string): FacilityScope {
    const floors = new Set(this.allFloors().filter((floor) => floor.facilityId === facilityId).map((floor) => floor.id));
    const assets = this.assetsState().filter((asset) => asset.facilityId === facilityId);
    return {
      floors,
      zones: new Map(ZONES.filter((zone) => floors.has(zone.floorId)).map((zone) => [zone.id, zone])),
      assets,
      activeAssets: assets.filter((asset) => asset.lifecycle !== 'retired' && asset.lifecycle !== 'pending_disposal'),
      people: this.peopleState().filter((person) => person.facilityId === facilityId),
      readers: this.readersState().filter((reader) => floors.has(reader.floorId)),
      safetyZones: this.safetyState().filter((item) => item.facilityId === facilityId),
    };
  }

  /** Every rule evaluated over the open facility; an alert lasts while its condition holds. */
  private readonly raised = computed(() => this.raise(this.scopeOf(this.facilityId())));

  private raise(scope: FacilityScope): Omit<AtAlert, 'status' | 'handledBy' | 'note'>[] {
    const now = this.now();
    const limits = this.thresholds();
    const zones = scope.zones;
    const zoneName = (zoneId: string | null | undefined) => (zoneId && zones.get(zoneId)?.name) || '—';
    const out: Omit<AtAlert, 'status' | 'handledBy' | 'note'>[] = [];
    const lastMove = new Map<string, number>();
    for (const move of this.movementsState()) lastMove.set(move.assetId, Math.max(lastMove.get(move.assetId) ?? 0, move.at));

    for (const asset of scope.activeAssets) {
      const arrived = lastMove.get(asset.id) ?? asset.lastSeenAt;
      const state = this.connectivity(asset);
      if (state === 'missing') {
        out.push({ id: `missing:${asset.id}`, kind: 'missing', severity: asset.critical ? 'critical' : 'high', title: `${asset.name} offline`, detail: `Last read in ${zoneName(asset.zoneId)}`, createdAt: asset.lastSeenAt + limits.missingAfterMin * MIN, assetId: asset.id, zoneId: asset.zoneId });
      }
      if (asset.battery !== null && asset.battery <= limits.batteryLowPct) {
        out.push({ id: `battery:${asset.id}`, kind: 'battery', severity: asset.critical ? 'medium' : 'low', title: `${asset.name} tag battery ${asset.battery}%`, detail: `Replace tag ${asset.tagId} before it stops reporting`, createdAt: asset.lastSeenAt, assetId: asset.id, zoneId: asset.zoneId });
      }
      if (asset.custody && asset.custody.dueAt < now) {
        out.push({ id: `overdue:${asset.id}`, kind: 'overdue', severity: asset.critical ? 'high' : 'medium', title: `${asset.name} not returned`, detail: `Checked out to ${asset.custody.holder} (${asset.custody.department})`, createdAt: asset.custody.dueAt, assetId: asset.id, zoneId: asset.zoneId });
      }
      const next = this.nextServiceAt(asset);
      if (next !== null && asset.lifecycle !== 'maintenance' && next - now <= limits.serviceDueDays * DAY) {
        out.push({ id: `service:${asset.id}`, kind: 'service', severity: next < now ? (asset.critical ? 'high' : 'medium') : 'low', title: `${asset.name} ${next < now ? 'service overdue' : 'service due'}`, detail: `Every ${asset.serviceEveryDays} days`, createdAt: next - limits.serviceDueDays * DAY, assetId: asset.id });
      }
      if (asset.warrantyUntil > now && asset.warrantyUntil - now <= limits.warrantyDays * DAY) {
        out.push({ id: `warranty:${asset.id}`, kind: 'warranty', severity: 'low', title: `${asset.name} warranty ends soon`, detail: `${asset.manufacturer} ${asset.model}`, createdAt: asset.warrantyUntil - limits.warrantyDays * DAY, assetId: asset.id });
      }
      if (asset.wms && this.wmsConflict(asset)) {
        out.push({ id: `wms:${asset.id}`, kind: 'wms', severity: 'medium', title: `${asset.name} not where WMS says`, detail: `WMS ${asset.wms.code} (${zoneName(asset.wms.zoneId)}) · seen in ${zoneName(asset.zoneId)}`, createdAt: Math.max(asset.wms.syncedAt, arrived), assetId: asset.id, zoneId: asset.zoneId });
      }
      for (const rule of breachedRules(asset, scope.safetyZones)) {
        out.push({ id: `geofence:${rule.id}:${asset.id}`, kind: 'geofence', severity: asset.critical ? 'critical' : 'high', title: `${asset.name} ${rule.rule === 'keep-in' ? 'left its zone' : 'entered a restricted zone'}`, detail: `${rule.name} · now in ${zoneName(asset.zoneId)}`, createdAt: arrived, assetId: asset.id, zoneId: asset.zoneId, ruleId: rule.id });
      }
    }

    // A moving forklift sharing a work zone with people on foot (zone-level, as BLE locates).
    out.push(...sharedZoneAlerts(scope.activeAssets.filter(isVehicle), scope.people, zones, (vehicle) => lastMove.get(vehicle.id) ?? 0));

    for (const person of scope.people) {
      if (person.role === 'patient' && person.allowedZoneIds && !person.allowedZoneIds.includes(person.zoneId)) {
        out.push({ id: `wander:${person.id}`, kind: 'wander', severity: 'critical', title: `${person.name} left the safe area`, detail: `${person.detail} · now in ${zoneName(person.zoneId)}`, createdAt: person.lastSeenAt - 4 * MIN, personId: person.id, zoneId: person.zoneId });
      }
      for (const rule of scope.safetyZones) {
        if (rule.active && rule.appliesTo === 'people' && rule.rule === 'keep-out' && rule.zoneIds.includes(person.zoneId)) {
          out.push({ id: `geofence:${rule.id}:${person.id}`, kind: 'geofence', severity: 'high', title: `${person.name} in a restricted area`, detail: rule.name, createdAt: person.lastSeenAt, personId: person.id, zoneId: person.zoneId, ruleId: rule.id });
        }
      }
      if (person.battery !== null && person.battery <= limits.batteryLowPct) {
        out.push({ id: `battery:${person.id}`, kind: 'battery', severity: 'medium', title: `${person.name} wristband battery ${person.battery}%`, detail: 'Swap the band at the nurse station', createdAt: person.lastSeenAt, personId: person.id, zoneId: person.zoneId });
      }
    }

    for (const reader of scope.readers) {
      if (!reader.online) {
        out.push({ id: `reader:${reader.id}`, kind: 'reader', severity: 'medium', title: `${reader.name} offline`, detail: `Tags in ${zoneName(reader.zoneId)} can't be located`, createdAt: reader.lastHeartbeatAt, zoneId: reader.zoneId });
      }
    }
    return out;
  }

  readonly alerts = computed<AtAlert[]>(() => this.decided(this.raised()));

  /** Raised alerts with the operators' decisions on them, open first, most severe first. */
  private decided(raised: readonly Omit<AtAlert, 'status' | 'handledBy' | 'note' | 'assignee'>[]): AtAlert[] {
    const decisions = this.decisions();
    const assignments = this.assignments();
    const now = this.now();
    const order = { critical: 0, high: 1, medium: 2, low: 3 };
    return raised
      .map((alert) => {
        const decision = decisions.get(alert.id);
        // A decision only covers the occurrence it was made on; a later one opens again.
        const current = decision && decision.at >= alert.createdAt && !(decision.until && decision.until < now) ? decision : undefined;
        const assigned = assignments.get(alert.id);
        const assignee = assigned && assigned.at >= alert.createdAt ? assigned.to : undefined;
        return { ...alert, status: current?.status ?? 'open', handledBy: current?.by, note: current?.note, assignee } satisfies AtAlert;
      })
      .sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || order[a.severity] - order[b.severity] || b.createdAt - a.createdAt);
  }
  readonly openAlerts = computed(() => this.alerts().filter((alert) => alert.status === 'open'));

  readonly summary = computed(() => {
    const assets = this.activeAssets();
    const states = assets.map((asset) => this.connectivity(asset));
    const now = this.now();
    return {
      total: assets.length,
      inUse: assets.filter((asset) => asset.lifecycle === 'in_use').length,
      available: assets.filter((asset) => asset.lifecycle === 'available').length,
      maintenance: assets.filter((asset) => asset.lifecycle === 'maintenance').length,
      missing: states.filter((state) => state === 'missing').length,
      uncertain: states.filter((state) => state === 'uncertain').length,
      checkedOut: assets.filter((asset) => asset.custody).length,
      overdue: assets.filter((asset) => asset.custody && asset.custody.dueAt < now).length,
      alerts: this.openAlerts().length,
      critical: this.openAlerts().filter((alert) => alert.severity === 'critical').length,
      readersOffline: this.readers().filter((reader) => !reader.online).length,
    };
  });

  /** Every facility at a glance, for the portfolio: stock, tag health, coverage and what is open. */
  readonly portfolio = computed(() =>
    this.facilities().map((facility) => {
      const scope = this.scopeOf(facility.id);
      const assets = scope.activeAssets;
      const offline = assets.filter((asset) => this.connectivity(asset) === 'missing').length;
      const open = this.decided(this.raise(scope)).filter((alert) => alert.status === 'open');
      const now = this.now();
      return {
        facility,
        floors: scope.floors.size,
        zones: scope.zones.size,
        assets: assets.length,
        critical: assets.filter((asset) => asset.critical).length,
        inUse: assets.filter((asset) => asset.lifecycle === 'in_use').length,
        maintenance: assets.filter((asset) => asset.lifecycle === 'maintenance').length,
        offline,
        people: scope.people.length,
        readers: scope.readers.length,
        readersOnline: scope.readers.filter((reader) => reader.online).length,
        serviceDue: assets.filter((asset) => {
          const next = this.nextServiceAt(asset);
          return next !== null && asset.lifecycle !== 'maintenance' && next - now <= this.thresholds().serviceDueDays * DAY;
        }).length,
        alerts: open.length,
        urgent: open.filter((alert) => alert.severity === 'critical' || alert.severity === 'high').length,
      };
    }),
  );

  /** Every facility's active stock, zones, readers and open alerts, for views across facilities (the dashboard). */
  readonly estate = computed(() =>
    this.facilities().map((facility) => {
      const scope = this.scopeOf(facility.id);
      return {
        facility,
        assets: scope.activeAssets,
        zones: scope.zones,
        readers: scope.readers,
        alerts: this.decided(this.raise(scope)).filter((alert) => alert.status === 'open'),
      };
    }),
  );
  /** Zone moves across every facility; `movements` is the open facility's. */
  readonly allMovements = this.movementsState.asReadonly();

  // ── Context ────────────────────────────────────────────────────────────────────────────────────

  setFacility(id: string): void {
    if (this.facilities().some((item) => item.id === id)) this.facilityId.set(id);
  }

  /** Registers a facility with its floors (no zones yet) and returns it. */
  addFacility(draft: FacilityDraft): Facility {
    const base = draft.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'facility';
    let id = base;
    for (let n = 2; this.facilities().some((item) => item.id === id); n += 1) id = `${base}-${n}`;
    const facility: Facility = {
      id,
      name: draft.name.trim(),
      short: draft.short.trim() || draft.name.trim(),
      kind: draft.kind,
      address: draft.address.trim(),
      timeZone: draft.timeZone,
      zoneLabel: zoneOffset(draft.timeZone),
      currency: 'PKR',
    };
    const floors: AtFloor[] = Array.from({ length: draft.floors }, (_, level) => ({ id: `${id}-${level}`, facilityId: id, label: level === 0 ? 'Ground floor' : `Level ${level}`, level, width: 100, height: 60 }));
    this.added.update((state) => ({ facilities: [...state.facilities, facility], floors: [...state.floors, ...floors] }));
    try {
      localStorage.setItem(ADDED_FACILITIES_KEY, JSON.stringify(this.added()));
    } catch {
      /* storage full or blocked: the facility still lives for this session */
    }
    return facility;
  }

  setFloor(id: string): void {
    if (this.floors().some((floor) => floor.id === id)) this.floorByFacility.update((map) => ({ ...map, [this.facilityId()]: id }));
  }

  setRole(role: AtRole): void {
    this.role.set(role);
  }

  // ── Registry ───────────────────────────────────────────────────────────────────────────────────

  addAsset(draft: AssetDraft): Asset {
    const zone = this.zoneById().get(draft.homeZoneId) ?? this.zones()[0];
    const asset: Asset = {
      ...draft,
      id: `${this.facilityId()}-${Date.now().toString(36)}-${Math.round(Math.random() * 1e4)}`,
      facilityId: this.facilityId(),
      floorId: zone.floorId,
      zoneId: zone.id,
      homeZoneId: zone.id,
      x: zone.x + zone.w / 2,
      y: zone.y + zone.h / 2,
      lastSeenAt: Date.now(),
      battery: TECH[draft.tech].live ? 100 : null,
      lifecycle: 'available',
      lastServiceAt: draft.serviceEveryDays ? Date.now() : null,
    };
    this.assetsState.update((list) => [asset, ...list]);
    this.log(asset.id, 'created', `Registered with tag ${asset.tagId}`);
    return asset;
  }

  updateAsset(id: string, draft: AssetDraft): void {
    this.patch(id, { ...draft });
    this.log(id, 'edited', 'Details updated');
  }

  /** Bulk import: rows with a duplicate tag or an unknown zone are skipped and reported, never half-added. */
  importAssets(rows: readonly AssetDraft[]): ImportResult {
    const tags = new Set(this.assetsState().map((asset) => asset.tagId.toLowerCase()));
    const skipped: string[] = [];
    let added = 0;
    for (const row of rows) {
      const key = row.tagId.toLowerCase();
      if (!row.name || !row.tagId) skipped.push(`${row.name || 'Unnamed'}: name and tag are required`);
      else if (tags.has(key)) skipped.push(`${row.name}: tag ${row.tagId} is already registered`);
      else if (!this.zoneById().has(row.homeZoneId)) skipped.push(`${row.name}: unknown zone`);
      else {
        tags.add(key);
        this.addAsset(row);
        added++;
      }
    }
    return { added, skipped };
  }

  // ── Custody ────────────────────────────────────────────────────────────────────────────────────

  checkOut(id: string, draft: CheckoutDraft): void {
    const custody: Custody = { ...draft, issuedBy: this.userName(), issuedAt: Date.now() };
    this.patch(id, { custody, lifecycle: 'in_use' });
    this.log(id, 'checked-out', `Checked out to ${draft.holder} (${draft.department})`);
  }

  checkIn(id: string, condition: 'good' | 'needs-repair'): void {
    const asset = this.assetById().get(id);
    if (!asset?.custody) return;
    this.patch(id, { custody: undefined, lifecycle: condition === 'good' ? 'available' : 'maintenance' });
    this.log(id, 'checked-in', `Returned by ${asset.custody.holder}${condition === 'needs-repair' ? ' · reported faulty' : ''}`);
    if (condition === 'needs-repair') this.createWorkOrder(id, 'corrective', `Reported faulty on return by ${asset.custody.holder}`, Date.now() + DAY, 'Unassigned');
  }

  extendDue(id: string, dueAt: number): void {
    const asset = this.assetById().get(id);
    if (!asset?.custody) return;
    this.patch(id, { custody: { ...asset.custody, dueAt } });
    this.log(id, 'checked-out', `Return date moved`);
  }

  // ── Maintenance ────────────────────────────────────────────────────────────────────────────────

  createWorkOrder(assetId: string, kind: WorkOrderKind, title: string, dueAt: number, assignee: string): WorkOrder {
    const order: WorkOrder = { id: `wo-${Date.now().toString(36)}`, assetId, kind, title, status: 'scheduled', dueAt, assignee, createdAt: Date.now() };
    this.ordersState.update((list) => [order, ...list]);
    this.log(assetId, 'maintenance', `${title} scheduled`);
    return order;
  }

  /** Starting work takes the asset out of service (and back from whoever held it). */
  startWorkOrder(id: string): void {
    const order = this.updateOrder(id, { status: 'in-progress' });
    if (!order) return;
    this.patch(order.assetId, { lifecycle: 'maintenance', custody: undefined });
    this.log(order.assetId, 'maintenance', `Work started: ${order.title}`);
  }

  completeWorkOrder(id: string, note: string, cost: number): void {
    const order = this.updateOrder(id, { status: 'done', completedAt: Date.now(), note, cost });
    if (!order) return;
    const others = this.ordersState().some((item) => item.assetId === order.assetId && item.id !== id && item.status === 'in-progress');
    this.patch(order.assetId, { lastServiceAt: Date.now(), ...(others ? {} : { lifecycle: 'available' as const }) });
    this.log(order.assetId, 'serviced', `${order.title} completed${note ? ` · ${note}` : ''}`);
  }

  cancelWorkOrder(id: string): void {
    const order = this.updateOrder(id, { status: 'cancelled' });
    if (order) this.log(order.assetId, 'maintenance', `Work cancelled: ${order.title}`);
  }

  // ── Disposal ───────────────────────────────────────────────────────────────────────────────────

  requestDisposal(assetId: string, reason: string, method: DisposalMethod): void {
    const item: Disposal = { id: `dp-${Date.now().toString(36)}`, assetId, reason, method, requestedBy: this.userName(), requestedAt: Date.now(), status: 'requested' };
    this.disposalsState.update((list) => [item, ...list]);
    this.patch(assetId, { lifecycle: 'pending_disposal', custody: undefined });
    this.log(assetId, 'disposal', `Disposal requested: ${reason}`);
  }

  /** Separation of duties: whoever requested a disposal can't approve it. */
  canDecide(item: Disposal): boolean {
    return this.isAdmin() && item.status === 'requested' && item.requestedBy !== this.userName();
  }

  decideDisposal(id: string, approve: boolean): void {
    const item = this.disposalsState().find((entry) => entry.id === id);
    if (!item || !this.canDecide(item)) return;
    this.disposalsState.update((list) => list.map((entry) => (entry.id === id ? { ...entry, status: approve ? 'approved' : 'rejected', decidedBy: this.userName(), decidedAt: Date.now() } : entry)));
    if (!approve) this.patch(item.assetId, { lifecycle: 'available' });
    this.log(item.assetId, 'disposal', approve ? 'Disposal approved' : 'Disposal rejected · back in service');
  }

  completeDisposal(id: string, recovered: number): void {
    const item = this.disposalsState().find((entry) => entry.id === id);
    if (!item || item.status !== 'approved') return;
    this.disposalsState.update((list) => list.map((entry) => (entry.id === id ? { ...entry, status: 'completed', completedAt: Date.now(), recovered } : entry)));
    this.patch(item.assetId, { lifecycle: 'retired' });
    this.log(item.assetId, 'retired', `Disposed (${item.method}) and retired; tag released`);
  }

  // ── Alerts, zones, settings ────────────────────────────────────────────────────────────────────

  acknowledge(id: string, note?: string, snoozeMinutes?: number): void {
    this.decide(id, { status: 'acknowledged', by: this.userName(), at: Date.now(), note, until: snoozeMinutes ? Date.now() + snoozeMinutes * MIN : undefined });
  }

  /** Hand an alert to someone (or take it back with null); it applies to this occurrence. */
  assign(id: string, to: string | null): void {
    this.assignments.update((map) => {
      const next = new Map(map);
      if (to) next.set(id, { to, by: this.userName(), at: Date.now() });
      else next.delete(id);
      return next;
    });
  }

  /** Who alerts can be handed to: the facility's staff, and the person using the app. */
  readonly assignees = computed(() => {
    const staff = this.people().filter((person) => person.role === 'staff');
    const me = this.userName();
    return [{ id: me, label: me, description: 'You' }, ...staff.filter((person) => person.name !== me).map((person) => ({ id: person.name, label: person.name, description: person.detail }))];
  });

  resolve(id: string, note?: string): void {
    this.decide(id, { status: 'resolved', by: this.userName(), at: Date.now(), note });
  }

  saveSafetyZone(zone: Omit<SafetyZone, 'facilityId' | 'id'> & { id?: string }): void {
    const value: SafetyZone = { ...zone, id: zone.id ?? `sz-${Date.now().toString(36)}`, facilityId: this.facilityId() };
    this.safetyState.update((list) => (list.some((item) => item.id === value.id) ? list.map((item) => (item.id === value.id ? value : item)) : [...list, value]));
  }

  toggleSafetyZone(id: string): void {
    this.safetyState.update((list) => list.map((item) => (item.id === id ? { ...item, active: !item.active } : item)));
  }

  removeSafetyZone(id: string): void {
    this.safetyState.update((list) => list.filter((item) => item.id !== id));
  }

  /** Add a reader, or move/rename one; it sits at its zone's corner, where installers mount them. */
  saveReader(draft: ReaderDraft, id?: string): Reader {
    const zone = this.zoneById().get(draft.zoneId);
    if (!zone) throw new Error(`Unknown zone ${draft.zoneId}`);
    const current = id ? this.readersState().find((reader) => reader.id === id) : undefined;
    const reader: Reader = {
      id: current?.id ?? `rdr-${Date.now().toString(36)}`,
      floorId: zone.floorId,
      zoneId: zone.id,
      name: draft.name,
      tech: draft.tech,
      x: zone.x + zone.w - 3,
      y: zone.y + 3,
      online: current?.online ?? true,
      lastHeartbeatAt: current?.lastHeartbeatAt ?? Date.now(),
    };
    this.readersState.update((list) => (current ? list.map((item) => (item.id === reader.id ? reader : item)) : [...list, reader]));
    return reader;
  }

  removeReader(id: string): void {
    this.readersState.update((list) => list.filter((reader) => reader.id !== id));
  }

  /** Issue an RFID badge to a staff member; they show in their first usual zone until a reader sees them. */
  issueBadge(draft: BadgeDraft): Person {
    const zone = this.zoneById().get(draft.zoneIds[0]);
    if (!zone) throw new Error(`Unknown zone ${draft.zoneIds[0]}`);
    const spot = readerSpot(zone.id);
    const person: Person = {
      id: `stf-${Date.now().toString(36)}`,
      facilityId: this.facilityId(),
      name: draft.name,
      role: 'staff',
      detail: draft.detail,
      tagId: draft.tagId,
      tech: 'rfid',
      readerId: readerIn(zone.id),
      rounds: draft.zoneIds,
      floorId: zone.floorId,
      zoneId: zone.id,
      x: spot.x,
      y: spot.y,
      lastSeenAt: Date.now(),
      battery: null,
    };
    this.peopleState.update((list) => [...list, person]);
    return person;
  }

  /** Return a badge: the person stops being tracked, and their reads go with them. */
  removeBadge(personId: string): void {
    this.peopleState.update((list) => list.filter((person) => person.id !== personId));
    this.visitsState.update((list) => list.filter((visit) => visit.personId !== personId));
  }

  isTagInUse(tagId: string): boolean {
    const tag = tagId.trim().toLowerCase();
    return this.peopleState().some((person) => person.tagId.toLowerCase() === tag) || this.assetsState().some((asset) => asset.tagId.toLowerCase() === tag);
  }

  /** Return an asset to where it belongs (e.g. after a breach): logged as a move. */
  markReturnedHome(id: string): void {
    const asset = this.assetById().get(id);
    const home = asset && this.zoneById().get(asset.homeZoneId);
    if (!asset || !home) return;
    this.relocate(asset, home);
    this.log(id, 'moved', `Returned to ${home.name}`);
  }

  /**
   * Settle a WMS location conflict: either the WMS record follows where the tag actually is, or the
   * stock is moved back to the WMS slot. Both are logged so the reconciliation can be audited.
   */
  reconcileWms(id: string, keep: 'tracked' | 'wms'): void {
    const asset = this.assetById().get(id);
    if (!asset?.wms) return;
    if (keep === 'tracked') {
      this.patch(id, { wms: { ...asset.wms, zoneId: asset.zoneId, syncedAt: Date.now() } });
      this.log(id, 'edited', `WMS ${asset.wms.code} updated to ${this.zoneName(asset.zoneId)}`);
      return;
    }
    const slot = this.zoneById().get(asset.wms.zoneId);
    if (!slot) return;
    this.relocate(asset, slot);
    this.log(id, 'moved', `Moved back to WMS slot ${asset.wms.code} (${slot.name})`);
  }

  // ── Internals ──────────────────────────────────────────────────────────────────────────────────

  private decide(id: string, decision: AlertDecision): void {
    this.decisions.update((map) => new Map(map).set(id, decision));
  }

  private patch(id: string, changes: Partial<Asset>): void {
    this.assetsState.update((list) => list.map((asset) => (asset.id === id ? ({ ...asset, ...changes } as Asset) : asset)));
  }

  private updateOrder(id: string, changes: Partial<WorkOrder>): WorkOrder | undefined {
    let updated: WorkOrder | undefined;
    this.ordersState.update((list) =>
      list.map((order) => {
        if (order.id !== id) return order;
        updated = { ...order, ...changes };
        return updated;
      }),
    );
    return updated;
  }

  private log(assetId: string, action: AuditAction, detail: string): void {
    const entry: AuditEntry = { id: `au-${Date.now().toString(36)}-${Math.round(Math.random() * 1e4)}`, assetId, at: Date.now(), actor: this.userName(), action, detail };
    this.auditState.update((list) => [entry, ...list]);
  }

  private relocate(asset: Asset, zone: Zone): void {
    const at = Date.now();
    this.movementsState.update((list) => [{ id: `mv-${at.toString(36)}-${asset.id}`, assetId: asset.id, at, fromZoneId: asset.zoneId, toZoneId: zone.id }, ...list]);
    this.patch(asset.id, { zoneId: zone.id, floorId: zone.floorId, x: zone.x + 3 + Math.random() * (zone.w - 6), y: zone.y + 4 + Math.random() * (zone.h - 8), lastSeenAt: at });
  }

  /** Live drift: seen tags nudge around their zone; now and then one moves to a zone its kind uses. */
  private tick(): void {
    const now = Date.now();
    this.now.set(now);
    const missing = this.thresholds().missingAfterMin * MIN;
    const zones = new Map(ZONES.map((zone) => [zone.id, zone]));
    const homes = new Map<string, string[]>();
    for (const asset of this.assetsState()) homes.set(`${asset.facilityId}:${asset.category}`, [...new Set([...(homes.get(`${asset.facilityId}:${asset.category}`) ?? []), asset.homeZoneId])]);

    const roam = Math.random() < 0.25 ? Math.floor(Math.random() * this.assetsState().length) : -1;
    this.assetsState().forEach((asset, index) => {
      if (asset.motion) this.patch(asset.id, { motion: nextMotion(asset.motion, asset.lifecycle === 'in_use' || asset.lifecycle === 'available', now) });
      const live = TECH[asset.tech].live && asset.lifecycle !== 'retired' && now - asset.lastSeenAt < missing / 4;
      if (!live) return;
      // A parked vehicle stays where it is; its tag still checks in.
      if (asset.motion && asset.motion.state !== 'moving') {
        this.patch(asset.id, { lastSeenAt: now });
        return;
      }
      const zone = zones.get(asset.zoneId);
      if (!zone) return;
      // Demo: now and then a working forklift strays into a keep-out area, so its rule fires live.
      if (isVehicle(asset) && Math.random() < 0.015) {
        const off = this.safetyState().find((rule) => rule.active && rule.rule === 'keep-out' && rule.facilityId === asset.facilityId && rule.categories.includes(asset.category));
        const target = off ? zones.get(off.zoneIds[0]) : undefined;
        if (target && target.id !== asset.zoneId) {
          this.relocate(asset, target);
          return;
        }
      }
      // …and its driver leaves again within a minute or so, which clears the breach.
      if (isVehicle(asset) && asset.zoneId !== asset.homeZoneId && Math.random() < 0.08) {
        const keptOut = this.safetyState().some((rule) => rule.active && rule.rule === 'keep-out' && rule.zoneIds.includes(asset.zoneId) && rule.categories.includes(asset.category));
        const home = zones.get(asset.homeZoneId);
        if (keptOut && home) {
          this.relocate(asset, home);
          return;
        }
      }
      if (index === roam && asset.lifecycle !== 'maintenance' && asset.lifecycle !== 'pending_disposal') {
        const options = (homes.get(`${asset.facilityId}:${asset.category}`) ?? []).filter((id) => id !== asset.zoneId);
        const target = options.length ? zones.get(options[Math.floor(Math.random() * options.length)]) : undefined;
        if (target) {
          this.relocate(asset, target);
          return;
        }
      }
      // Only UWB places a tag to the metre; a BLE tag keeps its spot until it is read in another zone,
      // so a pin that moves on the map always means a real move.
      if (asset.tech === 'uwb' && Math.random() < 0.35) {
        const x = Math.min(zone.x + zone.w - 3, Math.max(zone.x + 3, asset.x + (Math.random() - 0.5) * 3));
        const y = Math.min(zone.y + zone.h - 4, Math.max(zone.y + 4, asset.y + (Math.random() - 0.5) * 3));
        this.patch(asset.id, { x, y, lastSeenAt: now });
      } else if (Math.random() < 0.5) {
        this.patch(asset.id, { lastSeenAt: now });
      }
    });

    const visits: PersonVisit[] = [];
    this.peopleState.update((list) =>
      list.map((person): Person => {
        const zone = zones.get(person.zoneId);
        if (!zone) return person;
        if (person.tech === 'rfid') {
          const moved = nextZone(person, zones);
          if (!moved) return person;
          visits.push({ id: `pv-${person.id}-${now}`, personId: person.id, zoneId: moved.id, readerId: readerIn(moved.id), enteredAt: now });
          return { ...person, zoneId: moved.id, floorId: moved.floorId, readerId: readerIn(moved.id), ...readerSpot(moved.id), lastSeenAt: now };
        }
        const x = Math.min(zone.x + zone.w - 3, Math.max(zone.x + 3, person.x + (Math.random() - 0.5) * 2));
        const y = Math.min(zone.y + zone.h - 4, Math.max(zone.y + 4, person.y + (Math.random() - 0.5) * 2));
        return { ...person, x, y, lastSeenAt: now };
      }),
    );
    this.readersState.update((list) => list.map((reader): Reader => (reader.online ? { ...reader, lastHeartbeatAt: now } : reader)));
    if (visits.length) {
      const leaving = new Set(visits.map((visit) => visit.personId));
      this.visitsState.update((list) => [...list.map((visit) => (leaving.has(visit.personId) && visit.leftAt === undefined ? { ...visit, leftAt: now } : visit)), ...visits]);
    }
  }
}
