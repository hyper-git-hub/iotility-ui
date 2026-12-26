import { Floor } from './sb.model';
import { BuildingSite, seeded } from './sb.seed';

const DAY = 86_400_000;

export type UnitUse = 'office' | 'retail' | 'residential';
export type RentFrequency = 'monthly' | 'quarterly' | 'annual';
export type DepositStatus = 'held' | 'refunded';
export type LeaseStatus = 'active' | 'notice' | 'ended';
export type PaymentMethod = 'bank-transfer' | 'cheque' | 'card' | 'cash';

/** A lettable space: an office suite, a shop, an apartment. */
export interface Unit {
  readonly id: string;
  readonly buildingSlug: string;
  readonly floorId: string;
  readonly number: string;
  readonly use: UnitUse;
  /** Net lettable area in m². */
  readonly area: number;
}

export interface TenantContact {
  readonly name: string;
  readonly company?: string;
  readonly email: string;
  readonly phone: string;
}

export interface Lease {
  readonly id: string;
  readonly unitId: string;
  readonly buildingSlug: string;
  readonly tenant: TenantContact;
  readonly startsAt: number;
  readonly endsAt: number;
  /** Rent per year, in the building's currency. */
  readonly annualRent: number;
  readonly frequency: RentFrequency;
  readonly deposit: number;
  readonly depositStatus: DepositStatus;
  readonly autoRenew: boolean;
  readonly noticeDays: number;
  /** Yearly increase applied on renewal, in %. */
  readonly escalationPct: number;
  readonly status: LeaseStatus;
  readonly noticeGivenAt?: number;
  readonly lastReminderAt?: number;
}

/** One instalment of rent: due on a date, paid or not. */
export interface Instalment {
  readonly id: string;
  readonly leaseId: string;
  readonly dueAt: number;
  readonly amount: number;
  readonly paidAt?: number;
  readonly method?: PaymentMethod;
  readonly reference?: string;
}

/** Where the rent stands for a lease, derived from its instalments. */
export type RentStanding = 'paid' | 'due' | 'overdue';

export interface TenancySeed {
  readonly units: Unit[];
  readonly leases: Lease[];
  readonly instalments: Instalment[];
}

export const FREQUENCY_LABEL: Readonly<Record<RentFrequency, string>> = { monthly: 'Monthly', quarterly: 'Quarterly', annual: 'Annual' };
export const PER_YEAR: Readonly<Record<RentFrequency, number>> = { monthly: 12, quarterly: 4, annual: 1 };
export const METHOD_LABEL: Readonly<Record<PaymentMethod, string>> = { 'bank-transfer': 'Bank transfer', cheque: 'Cheque', card: 'Card', cash: 'Cash' };
export const USE_LABEL: Readonly<Record<UnitUse, string>> = { office: 'Office', retail: 'Retail', residential: 'Residential' };
/** Rent counts as "due" this many days before its date. */
export const DUE_SOON_DAYS = 7;
/** Leases ending within this many days are flagged for renewal. */
export const EXPIRY_WINDOW_DAYS = 90;

const CURRENCY: Readonly<Record<string, string>> = { 'Asia/Dubai': 'AED', 'Asia/Qatar': 'QAR', 'Asia/Karachi': 'PKR', 'Asia/Riyadh': 'SAR' };

export function currencyOf(site: Pick<BuildingSite, 'timeZone'>): string {
  return CURRENCY[site.timeZone] ?? 'USD';
}

export function money(amount: number, currency: string): string {
  return `${currency} ${Math.round(amount).toLocaleString('en-US')}`;
}

/** Due dates from the start up to (not including) the end, one per period. */
export function scheduleFor(lease: Pick<Lease, 'id' | 'startsAt' | 'endsAt' | 'annualRent' | 'frequency'>, from = lease.startsAt): Instalment[] {
  const months = 12 / PER_YEAR[lease.frequency];
  const amount = Math.round(lease.annualRent / PER_YEAR[lease.frequency]);
  const out: Instalment[] = [];
  for (let at = lease.startsAt, n = 0; at < lease.endsAt; n++, at = addMonths(lease.startsAt, months * n)) {
    if (at >= from) out.push({ id: `${lease.id}:i${n}`, leaseId: lease.id, dueAt: at, amount });
  }
  return out;
}

export function addMonths(at: number, months: number): number {
  const date = new Date(at);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.getTime();
}

export function rentStanding(instalments: readonly Instalment[], now: number): { standing: RentStanding; outstanding: number; next?: Instalment; overdueDays: number } {
  const unpaid = instalments.filter((item) => !item.paidAt).sort((a, b) => a.dueAt - b.dueAt);
  const late = unpaid.filter((item) => item.dueAt < now);
  const next = unpaid[0];
  if (late.length) return { standing: 'overdue', outstanding: late.reduce((sum, item) => sum + item.amount, 0), next, overdueDays: Math.floor((now - late[0].dueAt) / DAY) };
  if (next && next.dueAt - now <= DUE_SOON_DAYS * DAY) return { standing: 'due', outstanding: next.amount, next, overdueDays: 0 };
  return { standing: 'paid', outstanding: 0, next, overdueDays: 0 };
}

export const daysUntil = (at: number, now: number) => Math.ceil((at - now) / DAY);

const FIRST = ['Ahmed', 'Sara', 'Omar', 'Fatima', 'Hassan', 'Layla', 'Bilal', 'Noor', 'Imran', 'Aisha', 'Karim', 'Zainab', 'Tariq', 'Hiba', 'Yousef', 'Mariam'];
const LAST = ['Al Mana', 'Haddad', 'Qureshi', 'Rahman', 'Siddiqui', 'Farouk', 'Khan', 'Nasser', 'Malik', 'Aziz', 'Hamdan', 'Sheikh'];
const COMPANIES = ['Gulf Ventures', 'Atlas Legal', 'Nova Health', 'Crescent Capital', 'BrightPath Consulting', 'Meridian Tech', 'Falcon Logistics', 'Oasis Media', 'Summit Engineering', 'Blue Dune Labs', 'Harbor Insurance', 'Palm Analytics'];
/** On a campus the lettable spaces are concessions: canteens, a bank branch, a bookshop. */
const CONCESSIONS = ['Campus Café', 'Metro Bank Branch', 'Readers Bookshop', 'PrintHub', 'FreshMart', 'Mobile Care'];

/** Deterministic units, leases and rent history for a building; a few late payers and expiring leases are planted. */
export function tenancyFor(site: BuildingSite, floors: readonly Floor[], now: number, campus: boolean): TenancySeed {
  const rand = seeded(`tenancy:${site.slug}`);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)];
  const units: Unit[] = [];
  const leases: Lease[] = [];
  const instalments: Instalment[] = [];
  const lettable = campus ? floors.filter((floor) => floor.level === 0) : floors.filter((floor) => floor.level > 0 || !site.residential);

  for (const floor of lettable) {
    const perFloor = campus ? 3 : site.residential ? 4 : floor.level === 0 ? 2 : 1 + Math.floor(rand() * 3);
    for (let n = 1; n <= perFloor; n++) {
      const use: UnitUse = campus || floor.level === 0 ? 'retail' : site.residential ? 'residential' : 'office';
      const unit: Unit = {
        id: `${floor.id}:u${n}`,
        buildingSlug: site.slug,
        floorId: floor.id,
        number: floor.level === 0 ? `G${String(n).padStart(2, '0')}` : `${floor.level}${String(n).padStart(2, '0')}`,
        use,
        area: Math.round((use === 'retail' ? 60 : use === 'residential' ? 95 : 180) * (0.7 + rand() * 0.9)),
      };
      units.push(unit);
      if (rand() < 0.14) continue; // vacant

      const index = leases.length;
      const first = pick(FIRST);
      const last = pick(LAST);
      const company = use === 'residential' ? undefined : campus ? CONCESSIONS[index % CONCESSIONS.length] : pick(COMPANIES);
      // Planted cases: some leases end soon, one has ended its notice, the rest run 1–3 years out.
      const endsIn = index % 7 === 1 ? 20 + rand() * 40 : index % 7 === 4 ? 60 + rand() * 30 : 150 + rand() * 900;
      const term = use === 'residential' ? 1 : 2 + Math.floor(rand() * 2);
      const endsAt = startOfDay(now + endsIn * DAY);
      const startsAt = addMonths(endsAt, -12 * term);
      const rate = use === 'retail' ? 2400 : use === 'residential' ? 900 : 1500;
      const frequency: RentFrequency = use === 'residential' ? 'monthly' : rand() < 0.6 ? 'quarterly' : 'annual';
      const lease: Lease = {
        id: `${site.slug}:lease:${index + 1}`,
        unitId: unit.id,
        buildingSlug: site.slug,
        tenant: {
          name: `${first} ${last}`,
          company,
          email: `${first}.${last.replace(/\s/g, '')}@${(company ?? 'mail').toLowerCase().replace(/[^a-z]/g, '')}.example`.toLowerCase(),
          phone: `+${campus ? '92 300' : '971 50'} ${Math.floor(1_000_000 + rand() * 8_999_999)}`,
        },
        startsAt,
        endsAt,
        annualRent: Math.round((unit.area * rate * (campus ? 0.12 : 1)) / 100) * 100,
        frequency,
        deposit: Math.round((unit.area * rate * (campus ? 0.12 : 1)) / 400) * 100,
        depositStatus: 'held',
        autoRenew: rand() < 0.35,
        noticeDays: use === 'residential' ? 60 : 90,
        escalationPct: use === 'residential' ? 5 : 3,
        status: 'active',
      };
      leases.push(lease);
      const late = index % 6 === 2;
      for (const item of scheduleFor(lease)) {
        if (item.dueAt > now) {
          instalments.push(item);
          continue;
        }
        // Everything past is paid, except the planted late payers' most recent instalment(s).
        const unpaid = late && now - item.dueAt < (frequency === 'monthly' ? 62 : 100) * DAY;
        instalments.push(unpaid ? item : { ...item, paidAt: item.dueAt + Math.floor(rand() * 5) * DAY, method: rand() < 0.6 ? 'bank-transfer' : 'cheque', reference: `${rand() < 0.6 ? 'TRF' : 'CHQ'}-${Math.floor(1000 + rand() * 9000)}` });
      }
    }
  }
  return { units, leases, instalments };
}

function startOfDay(at: number): number {
  const date = new Date(at);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime();
}
