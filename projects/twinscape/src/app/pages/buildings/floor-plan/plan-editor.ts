import { Injectable, computed, inject, signal } from '@angular/core';
import { deviceTypeLabel, siteCode } from '../workspace/sb.seed';
import { FoundRoom } from '../workspace/plan-walls';
import { FloorPlanStore } from '../workspace/sb-plan-store';
import { GROUNDS_UNITS_PER_METRE, campusOf, campusOfGrounds, checkGrounds, groundsFloor } from '../workspace/sb.campus';
import { PLAN_UNITS_PER_METRE } from '../workspace/sb-floor-map';
import { SmartBuildingStore } from '../workspace/sb-store';
import { usualCapacity } from '../workspace/sb.floor-plans';
import { Floor, RoomKind } from '../workspace/sb.model';
import {
  FloorPlan,
  PlanDeviceType,
  PlanPoint,
  PlannedDevice,
  checkPlan,
  copyPlan,
  coresAlign,
  coresOf,
  matchCores,
  parseDeviceList,
  placeDevice,
  replaceRooms,
  roomAt,
  samePlan,
  uniqueName,
} from '../workspace/sb.plans';

export type FloorStatus = 'empty' | 'draft' | 'live';
export type Selection = { readonly kind: 'room' | 'device'; readonly id: string } | null;

interface History {
  readonly past: readonly FloorPlan[];
  readonly future: readonly FloorPlan[];
}

const NO_HISTORY: History = { past: [], future: [] };
const MAX_STEPS = 50;

export const planDeviceLabel = (type: PlanDeviceType) => (type === 'color-light' ? 'Colour light' : deviceTypeLabel(type));

/**
 * The plan being edited. Every finished change is saved as the floor's draft, so switching floor or
 * leaving the page loses nothing, and the live building only changes when a draft is published.
 */
@Injectable()
export class PlanEditor {
  private readonly store = inject(SmartBuildingStore);
  private readonly plans = inject(FloorPlanStore);

  private readonly history = signal<Readonly<Record<string, History>>>({});
  /** The plan mid-drag; it becomes the draft when the pointer is released. */
  private readonly gesture = signal<FloorPlan | null>(null);

  readonly selection = signal<Selection>(null);
  readonly canEdit = this.store.isAdmin;

  /** The campus whose grounds are open, when the whole campus is picked; otherwise a building floor is. */
  readonly campus = computed(() => (this.store.wholeSite() ? (campusOf(this.store.buildingSlug()) ?? null) : null));
  readonly floor = computed<Floor>(() => {
    const campus = this.campus();
    return campus ? groundsFloor(campus) : this.store.floor();
  });
  readonly floorId = computed(() => this.floor().id);
  /** Plan units per metre: the grounds are drawn at a smaller scale than a floor. */
  readonly unitsPerMetre = computed(() => (this.campus() ? GROUNDS_UNITS_PER_METRE : PLAN_UNITS_PER_METRE));

  private readonly live = computed(() => this.store.planOf(this.floorId()), { equal: samePlan });
  private readonly saved = computed(() => this.plans.record(this.floorId()).draft ?? this.live());
  readonly plan = computed(() => this.gesture() ?? this.saved());
  readonly status = computed(() => this.statusOf(this.floorId()));
  readonly versions = computed(() => this.plans.record(this.floorId()).versions);

  private readonly steps = computed(() => this.history()[this.floorId()] ?? NO_HISTORY);
  readonly canUndo = computed(() => this.canEdit() && this.steps().past.length > 0);
  readonly canRedo = computed(() => this.canEdit() && this.steps().future.length > 0);

  /** What a new room is until someone sets its type. */
  readonly newRoomKind = computed<RoomKind>(() => (this.campus() ? 'lawn' : this.store.site().residential ? 'living' : 'office'));

  readonly room = computed(() => {
    const selection = this.selection();
    return selection?.kind === 'room' ? (this.plan().rooms.find((room) => room.id === selection.id) ?? null) : null;
  });
  readonly device = computed(() => {
    const selection = this.selection();
    return selection?.kind === 'device' ? (this.plan().devices.find((device) => device.id === selection.id) ?? null) : null;
  });

  readonly issues = computed(() => this.issuesOf(this.floorId(), this.plan()));
  readonly blocked = computed(() => this.issues().some((issue) => issue.level === 'error'));
  readonly drafts = computed(() => this.store.siteFloors().filter((floor) => this.statusOf(floor.id) === 'draft'));

  /** The closest other floor that has stairs or lifts: they should stand in the same place here. */
  readonly coreReference = computed<Floor | null>(() => {
    if (this.campus()) return null;
    const level = this.floor().level ?? 0;
    const others = this.store
      .siteFloors()
      .filter((floor) => floor.id !== this.floorId() && coresOf(this.planFor(floor.id)).length)
      .sort((a, b) => Math.abs(a.level - level) - Math.abs(b.level - level));
    return others[0] ?? null;
  });
  readonly coreMisplaced = computed(() => {
    const reference = this.coreReference();
    return !!reference && this.plan().rooms.length > 0 && !coresAlign(this.plan(), this.planFor(reference.id));
  });

  // ── Floors ─────────────────────────────────────────────────────────────────────────────────────

  planFor(floorId: string): FloorPlan {
    return this.plans.record(floorId).draft ?? this.store.planOf(floorId);
  }

  statusOf(floorId: string): FloorStatus {
    const { draft } = this.plans.record(floorId);
    if (draft) return 'draft';
    return this.store.planOf(floorId).rooms.length ? 'live' : 'empty';
  }

  private issuesOf(floorId: string, plan: FloorPlan) {
    const devices = this.store.deviceById();
    const campus = campusOfGrounds(floorId);
    const issues = checkPlan(
      plan,
      (id) => {
        const other = devices.get(id);
        return other && other.floorId !== floorId ? `on ${this.store.floorLabel(other.floorId)}` : undefined;
      },
      // Grounds overlap by nature (a lawn on the site, a pond in the lawn); only footprints may not.
      !campus,
    );
    return campus ? [...checkGrounds(campus, plan), ...issues] : issues;
  }

  // ── Changes ────────────────────────────────────────────────────────────────────────────────────

  /** Shows a change while the pointer is down. */
  preview(plan: FloorPlan): void {
    if (this.canEdit()) this.gesture.set(plan);
  }

  finishGesture(): void {
    const plan = this.gesture();
    this.gesture.set(null);
    if (plan) this.commit(plan);
  }

  cancelGesture(): void {
    this.gesture.set(null);
  }

  commit(plan: FloorPlan): void {
    const before = this.saved();
    if (!this.canEdit() || samePlan(before, plan)) return;
    const { past } = this.steps();
    this.setHistory({ past: [...past.slice(1 - MAX_STEPS), before], future: [] });
    this.saveDraft(plan);
  }

  undo(): void {
    const { past, future } = this.steps();
    if (!this.canUndo()) return;
    this.setHistory({ past: past.slice(0, -1), future: [...future, this.saved()] });
    this.saveDraft(past[past.length - 1]);
  }

  redo(): void {
    const { past, future } = this.steps();
    if (!this.canRedo()) return;
    this.setHistory({ past: [...past, this.saved()], future: future.slice(0, -1) });
    this.saveDraft(future[future.length - 1]);
  }

  /** Back to what is live; undo brings the draft back. */
  discard(): void {
    this.commit(this.live());
  }

  /** Opens an earlier version as a draft, so it can be checked before it goes live again. */
  restore(versionId: string): void {
    const version = this.versions().find((entry) => entry.id === versionId);
    if (version) this.commit(version.plan);
  }

  private saveDraft(plan: FloorPlan): void {
    this.plans.setDraft(this.floorId(), samePlan(plan, this.live()) ? undefined : plan);
  }

  private setHistory(history: History): void {
    this.history.update((all) => ({ ...all, [this.floorId()]: history }));
  }

  // ── Publishing ─────────────────────────────────────────────────────────────────────────────────

  publish(): boolean {
    return !this.blocked() && this.store.publishPlan(this.floorId(), this.saved());
  }

  /** Publishes every draft that has no errors and returns the floors that were held back. */
  publishAll(): { readonly published: number; readonly held: readonly Floor[] } {
    const held: Floor[] = [];
    let published = 0;
    for (const floor of this.drafts()) {
      const plan = this.planFor(floor.id);
      const ok = !this.issuesOf(floor.id, plan).some((issue) => issue.level === 'error') && this.store.publishPlan(floor.id, plan);
      if (ok) published++;
      else held.push(floor);
    }
    return { published, held };
  }

  // ── Building blocks ────────────────────────────────────────────────────────────────────────────

  copyTo(floorIds: readonly string[], withDevices: boolean): void {
    const source = this.saved();
    const nextId = this.deviceIds();
    this.plans.setDrafts(Object.fromEntries(floorIds.map((floorId) => [floorId, copyPlan(source, withDevices, () => newRoomId(floorId), nextId)])));
  }

  copyFrom(floorId: string): void {
    this.commit(copyPlan(this.planFor(floorId), true, () => this.newRoomId(), this.deviceIds()));
  }

  /** Rooms read from the plan image replace the ones on the floor, as one step to undo. */
  useFoundRooms(found: readonly FoundRoom[]): void {
    const rooms = found.map(({ shape, corners }, index) => ({ id: this.newRoomId(), name: `Room ${index + 1}`, kind: this.newRoomKind(), capacity: usualCapacity(this.newRoomKind(), shape), shape, corners }));
    this.commit(replaceRooms(this.plan(), rooms));
    this.selection.set(null);
  }

  alignCores(): void {
    const reference = this.coreReference();
    if (reference) this.commit(matchCores(this.plan(), this.planFor(reference.id), () => this.newRoomId()));
  }

  newRoomId(): string {
    return newRoomId(this.floorId());
  }

  /** Adds a device of a type where the user clicked; returns false outside every room. */
  addDevice(type: PlanDeviceType, point: PlanPoint): boolean {
    const plan = this.plan();
    const room = roomAt(plan, point);
    if (!room) return false;
    const name = uniqueName(`${room.name} ${planDeviceLabel(type)}`, plan.devices.map((device) => device.name));
    const device: PlannedDevice = { id: this.deviceIds()(), name, type, roomId: null };
    this.commit(placeDevice({ ...plan, devices: [...plan.devices, device] }, device.id, point));
    this.selection.set({ kind: 'device', id: device.id });
    return true;
  }

  importDevices(csv: string, types: Readonly<Record<string, PlanDeviceType>>) {
    const plan = this.plan();
    const result = parseDeviceList(csv, plan, types, this.deviceIds());
    if (result.devices.length) this.commit({ ...plan, devices: [...plan.devices, ...result.devices] });
    return result;
  }

  /** Continues the building's own numbering ("NMT-0412"), counting drafts that aren't live yet. */
  private deviceIds(): () => string {
    const code = siteCode(this.store.site());
    const pattern = new RegExp(`^${code}-(\\d+)$`);
    const drafts = Object.values(this.plans.records()).flatMap(({ draft }) => draft?.devices ?? []);
    let last = 0;
    for (const { id } of [...this.store.deviceById().values(), ...drafts, ...this.plan().devices]) {
      last = Math.max(last, Number(pattern.exec(id)?.[1] ?? 0));
    }
    return () => `${code}-${String(++last).padStart(4, '0')}`;
  }
}

const newRoomId = (floorId: string) => `${floorId}:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
