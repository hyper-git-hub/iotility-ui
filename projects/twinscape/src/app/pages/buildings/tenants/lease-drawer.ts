import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Drawer, Segmented, DateTimePicker } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { SmartBuildingStore } from '../workspace/sb-store';
import { TenancyStore } from '../workspace/sb-tenancy-store';
import { FREQUENCY_LABEL, METHOD_LABEL, PaymentMethod, USE_LABEL, addMonths, daysUntil, rentStanding } from '../workspace/sb.tenancy';
import { day } from '../workspace/sb.format';

type Action = 'payment' | 'renew' | 'notice' | 'end' | null;

const DAY = 86_400_000;

/** One lease: tenant, terms and rent schedule, with the actions a property manager takes on it. */
@Component({
  selector: 'app-lease-drawer',
  imports: [Drawer, Segmented, TsIcon, DateTimePicker],
  templateUrl: './lease-drawer.html',
  styleUrl: './lease-drawer.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LeaseDrawer {
  readonly leaseId = input<string | null>(null);
  readonly closed = output<void>();

  protected readonly store = inject(SmartBuildingStore);
  protected readonly tenancy = inject(TenancyStore);
  protected readonly frequencyLabel = FREQUENCY_LABEL;
  protected readonly useLabel = USE_LABEL;
  protected readonly methodOptions = (Object.keys(METHOD_LABEL) as PaymentMethod[]).map((id) => ({ id, label: METHOD_LABEL[id] }));

  protected readonly action = signal<Action>(null);
  protected readonly amount = signal(0);
  protected readonly method = signal<PaymentMethod>('bank-transfer');
  protected readonly reference = signal('');
  protected readonly months = signal(12);
  protected readonly newRent = signal(0);
  protected readonly exitDate = signal('');

  protected readonly lease = computed(() => {
    const id = this.leaseId();
    return id ? (this.tenancy.leaseById(id) ?? null) : null;
  });
  protected readonly unit = computed(() => {
    const lease = this.lease();
    return lease ? this.tenancy.unitById(lease.unitId) : undefined;
  });
  protected readonly floorLabel = computed(() => this.store.floorById().get(this.unit()?.floorId ?? '')?.label ?? '');
  protected readonly instalments = computed(() => {
    const lease = this.lease();
    return lease ? this.tenancy.instalmentsOf(lease.id) : [];
  });
  protected readonly rent = computed(() => rentStanding(this.instalments(), this.store.now()));
  /** The schedule around today: the last few paid, everything unpaid, the next few to come. */
  protected readonly schedule = computed(() => {
    const now = this.store.now();
    const list = this.instalments();
    const paid = list.filter((item) => item.paidAt).slice(-3);
    const unpaid = list.filter((item) => !item.paidAt).slice(0, 4);
    return [...paid, ...unpaid].map((item) => ({ ...item, late: !item.paidAt && item.dueAt < now }));
  });
  protected readonly daysLeft = computed(() => {
    const lease = this.lease();
    return lease ? daysUntil(lease.endsAt, this.store.now()) : 0;
  });
  protected readonly earliestExit = computed(() => {
    const lease = this.lease();
    return lease ? this.tenancy.earliestExit(lease) : 0;
  });

  protected readonly amountError = computed(() => {
    const next = this.rent().next;
    if (this.amount() <= 0) return 'Enter the amount received.';
    if (next && this.amount() < next.amount) return `At least one instalment: ${this.tenancy.format(next.amount)}.`;
    return '';
  });
  protected readonly renewError = computed(() => (this.months() < 1 || this.months() > 120 ? 'Between 1 and 120 months.' : this.newRent() <= 0 ? 'Enter the new yearly rent.' : ''));
  protected readonly exitError = computed(() => {
    const at = Date.parse(this.exitDate());
    if (Number.isNaN(at)) return 'Pick the date they leave.';
    if (at < this.earliestExit() - DAY) return `Notice period is ${this.lease()?.noticeDays} days: ${this.date(this.earliestExit())} at the earliest.`;
    return '';
  });

  constructor() {
    // A different lease starts with no half-filled form.
    effect(() => {
      this.leaseId();
      untracked(() => this.action.set(null));
    });
  }

  protected date(at: number): string {
    return day(at, this.store.site().timeZone);
  }

  protected start(action: Action): void {
    const lease = this.lease();
    if (!lease) return;
    if (action === 'payment') {
      this.amount.set(this.rent().outstanding || this.rent().next?.amount || 0);
      this.method.set('bank-transfer');
      this.reference.set('');
    }
    if (action === 'renew') {
      this.months.set(12);
      this.newRent.set(Math.round((lease.annualRent * (1 + lease.escalationPct / 100)) / 100) * 100);
    }
    if (action === 'notice') this.exitDate.set(toInput(this.earliestExit()));
    this.action.set(action);
  }

  protected confirm(): void {
    const lease = this.lease();
    if (!lease) return;
    switch (this.action()) {
      case 'payment':
        if (this.amountError()) return;
        if (this.tenancy.recordPayment(lease.id, this.amount(), this.method(), this.reference())) this.action.set(null);
        return;
      case 'renew':
        if (this.renewError()) return;
        this.tenancy.renew(lease.id, this.months(), this.newRent());
        this.action.set(null);
        return;
      case 'notice':
        if (this.exitError()) return;
        if (this.tenancy.giveNotice(lease.id, Date.parse(this.exitDate()))) this.action.set(null);
        return;
      case 'end':
        this.tenancy.endLease(lease.id);
        this.closed.emit();
        return;
    }
  }

  protected renewedEnd(): string {
    const lease = this.lease();
    return lease ? this.date(addMonths(lease.endsAt, this.months())) : '';
  }

  protected numberOf(event: Event): number {
    return Number((event.target as HTMLInputElement).value) || 0;
  }

  protected textOf(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
}

function toInput(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}
