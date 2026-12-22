import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { FloorMapMode } from '../../../shared/ui/floor-map/floor-map';
import {
  AlertDecision,
  Asset,
  AtAlert,
  AtRole,
  AuditAction,
  AuditEntry,
  Client,
  Connectivity,
  Custody,
  Disposal,
  DisposalMethod,
  Facility,
  Movement,
  Person,
  Reader,
  SafetyZone,
  Thresholds,
  WorkOrder,
  WorkOrderKind,
  Zone,
} from './at.model';
import { FACILITIES, FLOORS, ZONES, seed } from './at.seed';
import { CATEGORIES, DAY, TECH } from './at.format';

const MIN = 60_000;
const TICK_MS = 5000;

const USER: Readonly<Record<AtRole, string>> = { admin: 'Ali Mujtaba', manager: 'Sana Riaz', viewer: 'Guest viewer' };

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
  readonly clientId?: string;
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
@Injectable({ providedIn: 'root' })
export class AssetStore {
  private readonly started = Date.now();
  private readonly data = seed(this.started);

  readonly facilities = FACILITIES;
  readonly facilityId = signal(FACILITIES[0].id);
  readonly role = signal<AtRole>('admin');
  readonly now = signal(this.started);
  /** Plan or 3D, shared by every map in the tracker and kept while moving between pages. */
  readonly mapMode = signal<FloorMapMode>('2d');

  private readonly assetsState = signal(this.data.assets);
  private readonly readersState = signal(this.data.readers);
  private readonly peopleState = signal(this.data.people);
  private readonly movementsState = signal(this.data.movements);
  private readonly auditState = signal(this.data.audit);
  private readonly ordersState = signal(this.data.workOrders);
  private readonly disposalsState = signal(this.data.disposals);
  private readonly safetyState = signal(this.data.safetyZones);
  private readonly clientsState = signal<readonly Client[]>(this.data.clients);
  private readonly decisions = signal<ReadonlyMap<string, AlertDecision>>(new Map());
  private readonly floorByFacility = signal<Readonly<Record<string, string>>>({});

  readonly thresholds = signal<Thresholds>({ uncertainAfterMin: 15, missingAfterMin: 120, batteryLowPct: 20, serviceDueDays: 14, warrantyDays: 30, contractDays: 60 });

  readonly userName = computed(() => USER[this.role()]);
  readonly canManage = computed(() => this.role() !== 'viewer');
  readonly isAdmin = computed(() => this.role() === 'admin');

  readonly facility = computed<Facility>(() => FACILITIES.find((item) => item.id === this.facilityId()) ?? FACILITIES[0]);
  readonly kind = computed(() => this.facility().kind);
  readonly categories = computed(() => CATEGORIES[this.kind()]);
  readonly floors = computed(() => FLOORS.filter((floor) => floor.facilityId === this.facilityId()));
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
  readonly safetyZones = computed(() => this.safetyState().filter((item) => item.facilityId === this.facilityId()));
  readonly clients = computed(() => this.clientsState().filter((item) => item.facilityId === this.facilityId()));
  readonly clientById = computed(() => new Map(this.clients().map((client) => [client.id, client])));
  /** Every tag in use across facilities: a physical tag can be on only one asset. */
  readonly allTags = computed(() => this.assetsState().map((asset) => ({ id: asset.id, tag: asset.tagId.toLowerCase() })));

  constructor() {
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

  /** Every rule evaluated over the facility; an alert lasts while its condition holds. */
  private readonly raised = computed<Omit<AtAlert, 'status' | 'handledBy' | 'note'>[]>(() => {
    const now = this.now();
    const limits = this.thresholds();
    const zones = this.zoneById();
    const out: Omit<AtAlert, 'status' | 'handledBy' | 'note'>[] = [];
    const lastMove = new Map<string, number>();
    for (const move of this.movementsState()) lastMove.set(move.assetId, Math.max(lastMove.get(move.assetId) ?? 0, move.at));

    for (const asset of this.activeAssets()) {
      const arrived = lastMove.get(asset.id) ?? asset.lastSeenAt;
      const state = this.connectivity(asset);
      if (state === 'missing') {
        out.push({ id: `missing:${asset.id}`, kind: 'missing', severity: asset.critical ? 'critical' : 'high', title: `${asset.name} not seen`, detail: `Last read in ${this.zoneName(asset.zoneId)}`, createdAt: asset.lastSeenAt + limits.missingAfterMin * MIN, assetId: asset.id, zoneId: asset.zoneId });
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
      if (asset.wms && asset.wms.zoneId !== asset.zoneId) {
        out.push({ id: `wms:${asset.id}`, kind: 'wms', severity: 'medium', title: `${asset.name} not where WMS says`, detail: `WMS ${asset.wms.code} (${this.zoneName(asset.wms.zoneId)}) · seen in ${this.zoneName(asset.zoneId)}`, createdAt: Math.max(asset.wms.syncedAt, arrived), assetId: asset.id, zoneId: asset.zoneId });
      }
      const here = zones.get(asset.zoneId);
      if (asset.clientId && here?.clientId && here.clientId !== asset.clientId) {
        const owner = this.clientById().get(asset.clientId)?.name ?? 'Another client';
        out.push({ id: `geofence:client:${asset.id}`, kind: 'geofence', severity: 'high', title: `${owner} stock in ${here.name}`, detail: `${asset.name} is stored in another client's leased area`, createdAt: arrived, assetId: asset.id, zoneId: asset.zoneId });
      }
      for (const rule of this.safetyZones()) {
        if (!rule.active || rule.appliesTo !== 'assets' || (rule.categories.length && !rule.categories.includes(asset.category))) continue;
        const inside = rule.zoneIds.includes(asset.zoneId);
        if (rule.rule === 'keep-in' ? !inside : inside) {
          out.push({ id: `geofence:${rule.id}:${asset.id}`, kind: 'geofence', severity: asset.critical ? 'critical' : 'high', title: `${asset.name} ${rule.rule === 'keep-in' ? 'left its zone' : 'entered a restricted zone'}`, detail: `${rule.name} · now in ${this.zoneName(asset.zoneId)}`, createdAt: arrived, assetId: asset.id, zoneId: asset.zoneId });
        }
      }
    }

    for (const person of this.people()) {
      if (person.role !== 'patient') continue;
      if (person.allowedZoneIds && !person.allowedZoneIds.includes(person.zoneId)) {
        out.push({ id: `wander:${person.id}`, kind: 'wander', severity: 'critical', title: `${person.name} left the safe area`, detail: `${person.detail} · now in ${this.zoneName(person.zoneId)}`, createdAt: person.lastSeenAt - 4 * MIN, personId: person.id, zoneId: person.zoneId });
      }
      for (const rule of this.safetyZones()) {
        if (rule.active && rule.appliesTo === 'people' && rule.rule === 'keep-out' && rule.zoneIds.includes(person.zoneId)) {
          out.push({ id: `geofence:${rule.id}:${person.id}`, kind: 'geofence', severity: 'high', title: `${person.name} in a restricted area`, detail: rule.name, createdAt: person.lastSeenAt, personId: person.id, zoneId: person.zoneId });
        }
      }
      if (person.battery <= limits.batteryLowPct) {
        out.push({ id: `battery:${person.id}`, kind: 'battery', severity: 'medium', title: `${person.name} wristband battery ${person.battery}%`, detail: 'Swap the band at the nurse station', createdAt: person.lastSeenAt, personId: person.id, zoneId: person.zoneId });
      }
    }

    for (const reader of this.readers()) {
      if (!reader.online) {
        out.push({ id: `reader:${reader.id}`, kind: 'reader', severity: 'medium', title: `${reader.name} offline`, detail: `Tags in ${this.zoneName(reader.zoneId)} can't be located`, createdAt: reader.lastHeartbeatAt, zoneId: reader.zoneId });
      }
    }

    for (const client of this.clients()) {
      if (client.contractEnd > now && client.contractEnd - now <= limits.contractDays * DAY) {
        out.push({ id: `contract:${client.id}`, kind: 'contract', severity: 'medium', title: `${client.name} contract ends soon`, detail: 'Renew or plan the stock move-out', createdAt: client.contractEnd - limits.contractDays * DAY });
      }
    }
    return out;
  });

  readonly alerts = computed<AtAlert[]>(() => {
    const decisions = this.decisions();
    const now = this.now();
    const order = { critical: 0, high: 1, medium: 2, low: 3 };
    return this.raised()
      .map((alert) => {
        const decision = decisions.get(alert.id);
        // A decision only covers the occurrence it was made on; a later one opens again.
        const current = decision && decision.at >= alert.createdAt && !(decision.until && decision.until < now) ? decision : undefined;
        return { ...alert, status: current?.status ?? 'open', handledBy: current?.by, note: current?.note } satisfies AtAlert;
      })
      .sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || order[a.severity] - order[b.severity] || b.createdAt - a.createdAt);
  });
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
      value: assets.reduce((sum, asset) => sum + asset.cost, 0),
    };
  });

  // ── Context ────────────────────────────────────────────────────────────────────────────────────

  setFacility(id: string): void {
    if (FACILITIES.some((item) => item.id === id)) this.facilityId.set(id);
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
      const live = TECH[asset.tech].live && asset.lifecycle !== 'retired' && now - asset.lastSeenAt < missing / 4;
      if (!live) return;
      const zone = zones.get(asset.zoneId);
      if (!zone) return;
      if (index === roam && asset.lifecycle !== 'maintenance' && asset.lifecycle !== 'pending_disposal') {
        const options = (homes.get(`${asset.facilityId}:${asset.category}`) ?? []).filter((id) => id !== asset.zoneId);
        const target = options.length ? zones.get(options[Math.floor(Math.random() * options.length)]) : undefined;
        if (target) {
          this.relocate(asset, target);
          return;
        }
      }
      if (Math.random() < 0.35) {
        const x = Math.min(zone.x + zone.w - 3, Math.max(zone.x + 3, asset.x + (Math.random() - 0.5) * 3));
        const y = Math.min(zone.y + zone.h - 4, Math.max(zone.y + 4, asset.y + (Math.random() - 0.5) * 3));
        this.patch(asset.id, { x, y, lastSeenAt: now });
      } else if (Math.random() < 0.5) {
        this.patch(asset.id, { lastSeenAt: now });
      }
    });

    this.peopleState.update((list) =>
      list.map((person): Person => {
        const zone = zones.get(person.zoneId);
        if (!zone) return person;
        const x = Math.min(zone.x + zone.w - 3, Math.max(zone.x + 3, person.x + (Math.random() - 0.5) * 2));
        const y = Math.min(zone.y + zone.h - 4, Math.max(zone.y + 4, person.y + (Math.random() - 0.5) * 2));
        return { ...person, x, y, lastSeenAt: now };
      }),
    );
    this.readersState.update((list) => list.map((reader): Reader => (reader.online ? { ...reader, lastHeartbeatAt: now } : reader)));
  }
}
