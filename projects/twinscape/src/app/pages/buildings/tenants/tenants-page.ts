import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { DropdownOption, FilterBar, FilterChangeEvent, FilterDropdown, StatCard } from '@iotility/shared-ui';
import { TsPageHeader } from '../../../shared/ui/page-header/page-header';
import { TsIcon } from '../../../shared/ui/icon';
import { ListFoot } from '../../../shared/ui/list-foot/list-foot';
import { SmartBuildingStore } from '../workspace/sb-store';
import { TenancyRow, TenancyStore } from '../workspace/sb-tenancy-store';
import { EXPIRY_WINDOW_DAYS, FREQUENCY_LABEL, USE_LABEL, UnitUse } from '../workspace/sb.tenancy';
import { day } from '../workspace/sb.format';
import { LeaseDrawer } from './lease-drawer';
import { LeaseDialog } from './lease-dialog';

type StatusFilter = 'all' | 'let' | 'vacant' | 'expiring' | 'overdue' | 'notice';

const STATUS_OPTIONS: readonly DropdownOption[] = [
  { id: 'all', label: 'All units' },
  { id: 'let', label: 'Let' },
  { id: 'vacant', label: 'Vacant' },
  { id: 'expiring', label: `Ending within ${EXPIRY_WINDOW_DAYS} days` },
  { id: 'overdue', label: 'Rent overdue' },
  { id: 'notice', label: 'Serving notice' },
];

/** Problems first: overdue rent, then leases ending soonest, then the rest by unit number. */
function rank(row: TenancyRow): number {
  if (row.standing === 'overdue') return 0;
  if (row.lease?.status === 'notice') return 1;
  if (row.expiring) return 2;
  if (!row.lease) return 4;
  return 3;
}

/**
 * Tenants: every lettable unit, who holds it on what lease, and where their rent stands. Overdue
 * rent and leases coming up for renewal float to the top; a unit opens its lease to take a payment,
 * remind, renew, record notice or end it. Vacant units can be let from here.
 */
@Component({
  selector: 'app-tenants-page',
  imports: [FilterBar, TsPageHeader, StatCard, TsIcon, ListFoot, LeaseDrawer, LeaseDialog],
  templateUrl: './tenants-page.html',
  styleUrl: './tenants-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TenantsPage {
  protected readonly store = inject(SmartBuildingStore);
  protected readonly tenancy = inject(TenancyStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly useLabel = USE_LABEL;
  protected readonly frequencyLabel = FREQUENCY_LABEL;

  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly search = signal('');
  protected readonly status = signal<StatusFilter>('all');
  protected readonly use = signal<'all' | UnitUse>('all');
  protected readonly selectedId = signal<string | null>(null);
  protected readonly letUnitId = signal<string | null | undefined>(undefined);
  protected readonly limit = signal(30);

  constructor() {
    effect(() => {
      const params = this.query();
      untracked(() => {
        this.status.set((params.get('status') as StatusFilter) ?? 'all');
        this.selectedId.set(params.get('lease'));
      });
    });
    effect(() => {
      this.search();
      this.status();
      this.use();
      untracked(() => this.limit.set(30));
    });
  }

  protected readonly dropdowns = computed<FilterDropdown[]>(() => {
    const uses = [...new Set(this.tenancy.units().map((unit) => unit.use))];
    return [
      { id: 'status', label: 'Status', options: [...STATUS_OPTIONS], selected: this.status(), mode: 'single', width: '13rem' },
      { id: 'use', label: 'Use', options: [{ id: 'all', label: 'Any use' }, ...uses.map((id) => ({ id, label: USE_LABEL[id] }))], selected: this.use(), mode: 'single', width: '10rem' },
    ];
  });

  protected readonly rows = computed(() => {
    const search = this.search().trim().toLowerCase();
    const status = this.status();
    return this.tenancy
      .rows()
      .filter((row) => {
        if (this.use() !== 'all' && row.unit.use !== this.use()) return false;
        if (status === 'let' && !row.lease) return false;
        if (status === 'vacant' && row.lease) return false;
        if (status === 'expiring' && !(row.lease && row.expiring)) return false;
        if (status === 'overdue' && row.standing !== 'overdue') return false;
        if (status === 'notice' && row.lease?.status !== 'notice') return false;
        if (!search) return true;
        const tenant = row.lease?.tenant;
        return `${row.unit.number} ${row.floorLabel} ${tenant?.name ?? ''} ${tenant?.company ?? ''} ${tenant?.email ?? ''}`.toLowerCase().includes(search);
      })
      .sort((a, b) => rank(a) - rank(b) || (a.daysToExpiry ?? 0) - (b.daysToExpiry ?? 0) || a.unit.number.localeCompare(b.unit.number, undefined, { numeric: true }));
  });

  protected readonly visible = computed(() => this.rows().slice(0, this.limit()));

  protected date(at: number): string {
    return day(at, this.store.site().timeZone);
  }

  protected expiryLabel(row: TenancyRow): string {
    const days = row.daysToExpiry ?? 0;
    if (row.lease?.status === 'notice') return `Leaving in ${days} d`;
    if (days < 0) return 'Ended';
    if (days <= EXPIRY_WINDOW_DAYS) return `${days} d left`;
    return `${Math.round(days / 30)} mo left`;
  }

  protected filter(event: FilterChangeEvent): void {
    if (event.id === 'status') this.status.set(event.option.id as StatusFilter);
    if (event.id === 'use') this.use.set(event.option.id as UnitUse | 'all');
    this.syncUrl();
  }

  protected clear(): void {
    this.search.set('');
    this.status.set('all');
    this.use.set('all');
    this.syncUrl();
  }

  protected quick(status: StatusFilter): void {
    this.status.set(status);
    this.syncUrl();
  }

  protected open(row: TenancyRow): void {
    if (row.lease) this.openLease(row.lease.id);
    else this.letUnitId.set(row.unit.id);
  }

  protected openLease(id: string | null): void {
    this.selectedId.set(id);
    this.syncUrl();
  }

  private syncUrl(): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { status: this.status() === 'all' ? null : this.status(), lease: this.selectedId() },
      replaceUrl: true,
    });
  }
}
