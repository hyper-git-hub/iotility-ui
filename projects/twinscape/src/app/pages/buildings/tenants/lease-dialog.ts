import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Modal, Segmented, Switch, DateTimePicker } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { TenancyStore } from '../workspace/sb-tenancy-store';
import { FREQUENCY_LABEL, RentFrequency, USE_LABEL } from '../workspace/sb.tenancy';
import { TsSelect } from '../../../shared/ui/select/select';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Yearly rent per m² suggested for a new lease, by use. */
const RATE: Readonly<Record<string, number>> = { office: 1500, retail: 2400, residential: 900 };

/**
 * Lets a vacant unit. `unitId` undefined keeps the dialog closed; null opens it with the unit to
 * choose; an id opens it on that unit. Rent and deposit are suggested from the unit's size and use.
 */
@Component({
  selector: 'app-lease-dialog',
  imports: [Modal, Segmented, Switch, TsIcon, DateTimePicker, TsSelect],
  templateUrl: './lease-dialog.html',
  styles: `
    @reference "../../../../styles.css";
    .lw-title { @apply mt-1 text-lg font-bold tracking-tight text-ink dark:text-white; }
    .lw-form { @apply flex flex-col gap-4; }
    .lw-grid { @apply grid gap-3 sm:grid-cols-2; }
    .lw-section { @apply text-[11px] font-semibold uppercase tracking-wider text-muted; }
    .ui-control.invalid { border-color: var(--color-danger); }
    .ld-renew { @apply flex items-center justify-between gap-4 rounded-xl border border-line p-3 dark:border-dark-line; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LeaseDialog {
  readonly unitId = input<string | null | undefined>(undefined);
  readonly closed = output<void>();
  readonly created = output<string>();

  protected readonly tenancy = inject(TenancyStore);
  protected readonly frequencyOptions = (Object.keys(FREQUENCY_LABEL) as RentFrequency[]).map((id) => ({ id, label: FREQUENCY_LABEL[id] }));

  protected readonly unit = signal('');
  protected readonly name = signal('');
  protected readonly company = signal('');
  protected readonly email = signal('');
  protected readonly phone = signal('');
  protected readonly start = signal('');
  protected readonly months = signal(24);
  protected readonly rent = signal(0);
  protected readonly frequency = signal<RentFrequency>('quarterly');
  protected readonly deposit = signal(0);
  protected readonly noticeDays = signal(90);
  protected readonly autoRenew = signal(false);
  protected readonly tried = signal(false);

  protected readonly vacant = computed(() => this.tenancy.rows().filter((row) => !row.lease));
  protected readonly unitOptions = computed(() => this.vacant().map((row) => ({ id: row.unit.id, label: `${row.unit.number} · ${row.floorLabel} · ${USE_LABEL[row.unit.use]} · ${row.unit.area} m²` })));

  protected readonly errors = computed(() => {
    if (!this.tried()) return { unit: '', name: '', email: '', start: '', term: '', rent: '' };
    return {
      unit: this.unit() ? '' : 'Choose a vacant unit.',
      name: this.name().trim() ? '' : 'Enter the tenant or contact name.',
      email: EMAIL.test(this.email().trim()) ? '' : 'Enter a valid email for rent notices.',
      start: Number.isNaN(Date.parse(this.start())) ? 'Pick a start date.' : '',
      term: this.months() >= 1 && this.months() <= 120 ? '' : 'Between 1 and 120 months.',
      rent: this.rent() > 0 ? '' : 'Enter the yearly rent.',
    };
  });

  constructor() {
    effect(() => {
      const id = this.unitId();
      if (id === undefined) return;
      untracked(() => this.reset(id ?? this.vacant()[0]?.unit.id ?? ''));
    });
  }

  protected chooseUnit(id: string): void {
    this.unit.set(id);
    this.suggest();
  }

  protected save(): void {
    this.tried.set(true);
    if (Object.values(this.errors()).some(Boolean)) return;
    const lease = this.tenancy.createLease({
      unitId: this.unit(),
      tenant: { name: this.name().trim(), company: this.company().trim() || undefined, email: this.email().trim(), phone: this.phone().trim() },
      startsAt: Date.parse(this.start()),
      months: this.months(),
      annualRent: this.rent(),
      frequency: this.frequency(),
      deposit: Math.max(0, this.deposit()),
      autoRenew: this.autoRenew(),
      noticeDays: Math.max(0, this.noticeDays()),
      escalationPct: 3,
    });
    if (lease) this.created.emit(lease.id);
  }

  protected numberOf(event: Event): number {
    return Number((event.target as HTMLInputElement).value) || 0;
  }

  protected textOf(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  private reset(unitId: string): void {
    this.unit.set(unitId);
    this.name.set('');
    this.company.set('');
    this.email.set('');
    this.phone.set('');
    this.start.set(new Date().toISOString().slice(0, 10));
    this.months.set(24);
    this.autoRenew.set(false);
    this.tried.set(false);
    this.suggest();
  }

  /** Rent from size × the use's going rate, a quarter's rent as deposit; homes pay monthly. */
  private suggest(): void {
    const unit = this.tenancy.unitById(this.unit());
    if (!unit) return;
    const rent = Math.round((unit.area * (RATE[unit.use] ?? 1500)) / 100) * 100;
    this.rent.set(rent);
    this.deposit.set(Math.round(rent / 4 / 100) * 100);
    this.frequency.set(unit.use === 'residential' ? 'monthly' : 'quarterly');
    this.noticeDays.set(unit.use === 'residential' ? 60 : 90);
  }
}
