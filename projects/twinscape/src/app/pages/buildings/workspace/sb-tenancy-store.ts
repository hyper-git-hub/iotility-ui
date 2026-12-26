import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Toaster } from '@iotility/shared-ui';
import { SmartBuildingStore } from './sb-store';
import { ChangeLog } from '../../../shared/state/demo-storage';
import { campusOf } from './sb.campus';
import {
  EXPIRY_WINDOW_DAYS,
  Instalment,
  Lease,
  PaymentMethod,
  RentFrequency,
  RentStanding,
  TenancySeed,
  TenantContact,
  Unit,
  addMonths,
  currencyOf,
  daysUntil,
  money,
  rentStanding,
  scheduleFor,
  tenancyFor,
} from './sb.tenancy';

const DAY = 86_400_000;

/** A unit with its live lease (if any) and where its rent stands; what the Tenants page lists. */
export interface TenancyRow {
  readonly unit: Unit;
  readonly floorLabel: string;
  readonly lease?: Lease;
  readonly standing?: RentStanding;
  readonly outstanding: number;
  readonly overdueDays: number;
  readonly nextDue?: Instalment;
  readonly daysToExpiry?: number;
  readonly expiring: boolean;
}

export interface LeaseDraft {
  readonly unitId: string;
  readonly tenant: TenantContact;
  readonly startsAt: number;
  readonly months: number;
  readonly annualRent: number;
  readonly frequency: RentFrequency;
  readonly deposit: number;
  readonly autoRenew: boolean;
  readonly noticeDays: number;
  readonly escalationPct: number;
}

/**
 * Units, leases and rent for the selected building. Rent standing is derived from instalments, never
 * stored, so recording a payment updates the KPIs, rows and badges at once. Viewers read only; every
 * change goes to the workspace audit log.
 */
@Injectable({ providedIn: 'root' })
export class TenancyStore {
  private readonly store = inject(SmartBuildingStore);
  private readonly toast = inject(Toaster);
  private readonly state = signal<Readonly<Record<string, TenancySeed>>>({});
  /** A building's whole register is saved once anything in it changes. */
  private readonly log = new ChangeLog<{ readonly id: string; readonly data: TenancySeed }>('sb-tenancy', { idOf: (entry) => entry.id });

  constructor() {
    this.log.watch(computed(() => Object.entries(this.state()).map(([id, data]) => ({ id, data }))));
    // Buildings added from the portfolio get an (empty-lease) unit register the first time they appear.
    effect(() => {
      const sites = this.store.sites();
      const floors = this.store.floors();
      untracked(() => {
        const missing = sites.filter((site) => !this.state()[site.slug]);
        if (!missing.length) return;
        const now = Date.now();
        const seeded = missing.map((site) => ({ id: site.slug, data: site.commissioning ? { units: [], leases: [], instalments: [] } : tenancyFor(site, floors[site.slug] ?? [], now, !!campusOf(site.slug)) }));
        this.state.update((current) => ({ ...current, ...Object.fromEntries(this.log.overlay(seeded, now).map((entry) => [entry.id, entry.data])) }));
      });
    });
  }

  readonly currency = computed(() => currencyOf(this.store.site()));
  private readonly current = computed<TenancySeed>(() => this.state()[this.store.buildingSlug()] ?? { units: [], leases: [], instalments: [] });
  readonly units = computed(() => this.current().units);
  /** Leases still in force: active or serving notice. */
  readonly leases = computed(() => this.current().leases.filter((lease) => lease.status !== 'ended'));
  readonly pastLeases = computed(() => this.current().leases.filter((lease) => lease.status === 'ended'));

  private readonly instalmentsByLease = computed(() => {
    const map = new Map<string, Instalment[]>();
    for (const item of this.current().instalments) map.set(item.leaseId, [...(map.get(item.leaseId) ?? []), item]);
    return map;
  });

  readonly rows = computed<TenancyRow[]>(() => {
    const now = this.store.now();
    const byUnit = new Map(this.leases().map((lease) => [lease.unitId, lease]));
    return this.units().map((unit) => {
      const lease = byUnit.get(unit.id);
      const floorLabel = this.store.floorById().get(unit.floorId)?.label ?? '';
      if (!lease) return { unit, floorLabel, outstanding: 0, overdueDays: 0, expiring: false };
      const rent = rentStanding(this.instalmentsOf(lease.id), now);
      const daysToExpiry = daysUntil(lease.endsAt, now);
      return { unit, floorLabel, lease, standing: rent.standing, outstanding: rent.outstanding, overdueDays: rent.overdueDays, nextDue: rent.next, daysToExpiry, expiring: daysToExpiry <= EXPIRY_WINDOW_DAYS };
    });
  });

  readonly summary = computed(() => {
    const rows = this.rows();
    const let_ = rows.filter((row) => row.lease);
    const area = rows.reduce((sum, row) => sum + row.unit.area, 0);
    const letArea = let_.reduce((sum, row) => sum + row.unit.area, 0);
    return {
      units: rows.length,
      occupied: let_.length,
      vacant: rows.length - let_.length,
      occupancyPct: area ? Math.round((letArea / area) * 100) : 0,
      expiring: let_.filter((row) => row.expiring).length,
      overdue: let_.filter((row) => row.standing === 'overdue').length,
      arrears: let_.reduce((sum, row) => sum + (row.standing === 'overdue' ? row.outstanding : 0), 0),
      annualRent: let_.reduce((sum, row) => sum + (row.lease?.annualRent ?? 0), 0),
    };
  });

  instalmentsOf(leaseId: string): Instalment[] {
    return (this.instalmentsByLease().get(leaseId) ?? []).slice().sort((a, b) => a.dueAt - b.dueAt);
  }

  leaseById(id: string): Lease | undefined {
    return this.current().leases.find((lease) => lease.id === id);
  }

  unitById(id: string): Unit | undefined {
    return this.units().find((unit) => unit.id === id);
  }

  format(amount: number): string {
    return money(amount, this.currency());
  }

  /** Marks the oldest unpaid instalments as paid, up to the amount received. Returns how many it cleared. */
  recordPayment(leaseId: string, amount: number, method: PaymentMethod, reference: string): number {
    const lease = this.leaseById(leaseId);
    if (!lease || !this.allowed() || amount <= 0) return 0;
    const unpaid = this.instalmentsOf(leaseId).filter((item) => !item.paidAt);
    let left = amount;
    const cleared = new Set<string>();
    for (const item of unpaid) {
      if (left < item.amount) break;
      left -= item.amount;
      cleared.add(item.id);
    }
    if (!cleared.size) {
      this.toast.danger('Amount too small', `The next instalment is ${this.format(unpaid[0]?.amount ?? 0)}. Part payments are not split.`);
      return 0;
    }
    const now = Date.now();
    this.patchInstalments((list) => list.map((item) => (cleared.has(item.id) ? { ...item, paidAt: now, method, reference: reference.trim() || undefined } : item)));
    const paid = amount - left;
    this.store.log('tenancy', 'Recorded payment', this.label(lease), `${this.format(paid)} · ${cleared.size} instalment${cleared.size === 1 ? '' : 's'}`);
    this.toast.success('Payment recorded', `${this.format(paid)} from ${this.tenantName(lease)}`);
    return cleared.size;
  }

  sendReminder(leaseId: string): void {
    const lease = this.leaseById(leaseId);
    if (!lease || !this.allowed()) return;
    this.patchLease(leaseId, { lastReminderAt: Date.now() });
    this.store.log('tenancy', 'Sent rent reminder', this.label(lease), lease.tenant.email);
    this.toast.info('Reminder sent', `${lease.tenant.email}`);
  }

  /** Extends the lease from its current end; the rest of the old schedule stays, new instalments follow it. */
  renew(leaseId: string, months: number, annualRent: number): void {
    const lease = this.leaseById(leaseId);
    if (!lease || !this.allowed() || months <= 0 || annualRent <= 0) return;
    const renewed: Lease = { ...lease, endsAt: addMonths(lease.endsAt, months), annualRent, status: 'active', noticeGivenAt: undefined };
    this.patchLease(leaseId, renewed);
    const added = scheduleFor({ ...renewed, startsAt: lease.endsAt });
    this.patchInstalments((list) => [...list, ...added.map((item, n) => ({ ...item, id: `${lease.id}:r${Date.now()}:${n}` }))]);
    this.store.log('tenancy', 'Renewed lease', this.label(lease), `${months} months · ${this.format(annualRent)}/yr`);
    this.toast.success('Lease renewed', `${this.tenantName(lease)} until ${new Date(renewed.endsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`);
  }

  /** Earliest date a notice given today can take effect, under the lease's notice period. */
  earliestExit(lease: Lease, now = Date.now()): number {
    return Math.min(lease.endsAt, now + lease.noticeDays * DAY);
  }

  giveNotice(leaseId: string, exitAt: number): boolean {
    const lease = this.leaseById(leaseId);
    if (!lease || !this.allowed()) return false;
    const earliest = this.earliestExit(lease);
    if (exitAt < earliest - DAY) {
      this.toast.danger('Too soon', `The notice period is ${lease.noticeDays} days.`);
      return false;
    }
    this.patchLease(leaseId, { status: 'notice', noticeGivenAt: Date.now(), endsAt: Math.min(exitAt, lease.endsAt), autoRenew: false });
    // Rent after the exit date is no longer owed.
    this.patchInstalments((list) => list.filter((item) => item.leaseId !== leaseId || item.paidAt || item.dueAt < exitAt));
    this.store.log('tenancy', 'Recorded notice to vacate', this.label(lease), `Exit ${new Date(exitAt).toLocaleDateString('en-GB')}`);
    this.toast.info('Notice recorded', `${this.tenantName(lease)} leaves the unit on the exit date.`);
    return true;
  }

  /** Closes a lease: the unit becomes vacant and the deposit is refunded unless arrears are open. */
  endLease(leaseId: string): void {
    const lease = this.leaseById(leaseId);
    if (!lease || !this.allowed()) return;
    const arrears = rentStanding(this.instalmentsOf(leaseId), Date.now()).standing === 'overdue';
    this.patchLease(leaseId, { status: 'ended', endsAt: Math.min(lease.endsAt, Date.now()), depositStatus: arrears ? 'held' : 'refunded' });
    this.patchInstalments((list) => list.filter((item) => item.leaseId !== leaseId || item.paidAt || item.dueAt < Date.now()));
    this.store.log('tenancy', 'Ended lease', this.label(lease), arrears ? 'Deposit held against arrears' : 'Deposit refunded');
    this.toast.info('Lease ended', arrears ? 'Deposit held: rent is still overdue.' : 'Unit is now vacant.');
  }

  createLease(draft: LeaseDraft): Lease | undefined {
    const unit = this.unitById(draft.unitId);
    if (!unit || !this.allowed()) return undefined;
    if (this.leases().some((lease) => lease.unitId === unit.id)) {
      this.toast.danger('Unit already let', `Unit ${unit.number} has a lease in force.`);
      return undefined;
    }
    const lease: Lease = {
      id: `${unit.buildingSlug}:lease:${Date.now()}`,
      unitId: unit.id,
      buildingSlug: unit.buildingSlug,
      tenant: draft.tenant,
      startsAt: draft.startsAt,
      endsAt: addMonths(draft.startsAt, draft.months),
      annualRent: draft.annualRent,
      frequency: draft.frequency,
      deposit: draft.deposit,
      depositStatus: 'held',
      autoRenew: draft.autoRenew,
      noticeDays: draft.noticeDays,
      escalationPct: draft.escalationPct,
      status: 'active',
    };
    this.patch((seed) => ({ ...seed, leases: [...seed.leases, lease], instalments: [...seed.instalments, ...scheduleFor(lease)] }));
    this.store.log('tenancy', 'Created lease', this.label(lease), `${this.format(lease.annualRent)}/yr`);
    this.toast.success('Lease created', `${this.tenantName(lease)} · unit ${unit.number}`);
    return lease;
  }

  private allowed(): boolean {
    if (this.store.canControl()) return true;
    this.toast.danger('Read-only access', 'Viewers can see tenancies but not change them.');
    return false;
  }

  private tenantName(lease: Lease): string {
    return lease.tenant.company ?? lease.tenant.name;
  }

  private label(lease: Lease): string {
    return `${this.tenantName(lease)} · unit ${this.unitById(lease.unitId)?.number ?? '—'}`;
  }

  private patch(change: (seed: TenancySeed) => TenancySeed): void {
    const slug = this.store.buildingSlug();
    this.state.update((all) => ({ ...all, [slug]: change(all[slug] ?? { units: [], leases: [], instalments: [] }) }));
  }

  private patchLease(id: string, change: Partial<Lease>): void {
    this.patch((seed) => ({ ...seed, leases: seed.leases.map((lease) => (lease.id === id ? { ...lease, ...change } : lease)) }));
  }

  private patchInstalments(change: (list: Instalment[]) => Instalment[]): void {
    this.patch((seed) => ({ ...seed, instalments: change(seed.instalments) }));
  }
}
