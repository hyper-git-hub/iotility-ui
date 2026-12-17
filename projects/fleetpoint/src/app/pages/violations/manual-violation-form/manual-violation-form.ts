import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { DateTimePicker, Dropdown, DropdownOption, Modal } from '@iotility/shared-ui';
import { catchError, of, startWith } from 'rxjs';
import { FeedbackDialogBridgeService } from '../../../shared/services/feedback-dialog-bridge.service';
import { FormFlowService } from '../../../shared/services/form-flow.service';
import { MaintenanceApiService } from '../../../shared/services/maintenance-api.service';
import {
  ManualViolationBody,
  ViolationSeverity,
  ViolationType,
  ViolationsApiService,
  violationErrorText,
} from '../../../shared/services/violations-api.service';

/** Used only when GET /violation/types can't be loaded (the type is then typed in by hand). */
const FALLBACK_CATEGORIES = ['speeding', 'behaviour', 'safety', 'compliance', 'geozone'];
const FALLBACK_SEVERITIES: ViolationSeverity[] = ['critical', 'high', 'medium', 'low'];

function titleCase(value: string): string {
  return value.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

/** Local "YYYY-MM-DDTHH:mm", the date-time picker's value format. */
function nowValue(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

@Component({
  selector: 'app-manual-violation-form',
  imports: [DateTimePicker, Dropdown, Modal, ReactiveFormsModule],
  templateUrl: './manual-violation-form.html',
  styleUrl: './manual-violation-form.css',
})
export class ManualViolationForm {
  readonly open = input(false);
  readonly cancelled = output<void>();
  /** Emitted after the server saved the violation, so the page can refresh. */
  readonly created = output<void>();
  private readonly modal = viewChild.required(Modal);
  private readonly flow = inject(FormFlowService);
  private readonly feedback = inject(FeedbackDialogBridgeService);
  private readonly api = inject(ViolationsApiService);
  private readonly maintenanceApi = inject(MaintenanceApiService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  /** Why the last save failed, shown above the fields. */
  protected readonly error = signal<string | null>(null);

  protected readonly driverOptions = signal<DropdownOption[]>([]);
  protected readonly vehicleOptions = signal<DropdownOption[]>([]);
  /** null while loading; [] with typesFailed when the list couldn't be loaded. */
  private readonly types = signal<ViolationType[] | null>(null);
  protected readonly typesFailed = signal(false);
  private readonly categories = signal<string[]>([]);
  private readonly severities = signal<string[]>(FALLBACK_SEVERITIES);

  /** Account currency from the user profile; empty until it loads. */
  private readonly currency = this.maintenanceApi.currency;
  protected readonly fineLabel = computed(() => (this.currency() ? `Fine Amount (${this.currency()})` : 'Fine Amount'));

  protected readonly form = inject(FormBuilder).nonNullable.group({
    driver: ['', Validators.required],
    vehicle: [''],
    category: ['', Validators.required],
    /** A type id from the list, or the typed name when the list couldn't be loaded. */
    type: ['', Validators.required],
    severity: ['', Validators.required],
    dateTime: [nowValue(), Validators.required],
    location: [''],
    description: ['', Validators.required],
    fineAmount: [0, Validators.min(0)],
    fineDueDate: [''],
  });

  private readonly category = toSignal(this.form.controls.category.valueChanges.pipe(startWith(this.form.controls.category.value)), { requireSync: true });
  protected readonly categoryOptions = computed<DropdownOption[]>(() =>
    (this.categories().length ? this.categories() : FALLBACK_CATEGORIES).map((id) => ({ id: id.toLowerCase(), label: titleCase(id) })),
  );
  protected readonly severityOptions = computed<DropdownOption[]>(() =>
    this.severities().map((id) => ({ id: id.toLowerCase(), label: titleCase(id) })),
  );
  /** Types of the chosen category (all types until one is chosen). */
  protected readonly typeOptions = computed<DropdownOption[]>(() => {
    const category = this.category();
    return (this.types() ?? [])
      .filter((type) => !category || (type.category ?? '').toLowerCase() === category)
      .map((type) => ({
        id: String(type.id),
        label: type.name,
        description: [type.category, type.severity].filter(Boolean).map((value) => titleCase(String(value))).join(' · ') || undefined,
      }));
  });
  protected readonly typesLoading = computed(() => this.types() === null);
  protected readonly nowLimit = signal(nowValue());

  constructor() {
    // Lookups load the first time the modal opens; the date starts at "now" each time it opens.
    let fetched = false;
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.nowLimit.set(nowValue());
        if (!this.form.dirty) this.form.controls.dateTime.setValue(nowValue());
        if (fetched) return;
        fetched = true;
        this.loadLookups();
      });
    });
  }

  protected select(control: 'driver' | 'vehicle' | 'category' | 'type' | 'severity', option: DropdownOption): void {
    const controls = this.form.controls;
    controls[control].setValue(option.id);
    controls[control].markAsDirty();
    controls[control].markAsTouched();
    if (control === 'category' && controls.type.value && !this.typeOptions().some((type) => type.id === controls.type.value)) {
      controls.type.setValue('');
    }
    if (control === 'type') {
      // Category and severity follow the chosen type; the user can still change them.
      const type = this.types()?.find((item) => String(item.id) === option.id);
      if (type?.category) controls.category.setValue(type.category.toLowerCase());
      if (type?.severity) controls.severity.setValue(type.severity.toLowerCase());
    }
  }

  protected label(options: DropdownOption[], value: string, fallback: string): string {
    return options.find((option) => option.id === value)?.label ?? fallback;
  }

  protected invalid(control: keyof typeof this.form.controls): boolean {
    return this.submitted() && this.form.controls[control].invalid;
  }

  protected submit(): void {
    this.submitted.set(true);
    this.form.markAllAsTouched();
    if (this.form.invalid || this.saving()) return;
    const value = this.form.getRawValue();
    const type = this.typesFailed() ? null : (this.types() ?? []).find((item) => String(item.id) === value.type) ?? null;
    const body: ManualViolationBody = {
      violation_type: type ? type.id : null,
      ...(type ? {} : { violation_name: value.type.trim() }),
      category: value.category.toLowerCase(),
      severity: value.severity.toLowerCase() as ViolationSeverity,
      driver: value.driver ? Number(value.driver) : null,
      vehicle: value.vehicle ? Number(value.vehicle) : null,
      event_generation_time: `${value.dateTime.replace('T', ' ')}:00`,
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      location: value.location.trim(),
      description: value.description.trim(),
      fine_amount: Number(value.fineAmount) || 0,
      fine_due_date: value.fineDueDate || null,
    };
    this.saving.set(true);
    this.error.set(null);
    this.api
      .createManual(body)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          const status = Number(response?.status);
          if (status === 1001 || status === 1002) {
            this.failed(status === 1002 && response?.message ? response.message : violationErrorText(response, 'The violation could not be added. Please try again.'));
            return;
          }
          void this.succeeded(type?.name ?? value.type.trim());
        },
        error: (error) => this.failed(violationErrorText(error, 'The violation could not be added. Please try again.')),
      });
  }

  protected async cancel(): Promise<void> {
    if (this.saving()) return;
    if (!(await this.flow.close(this.modal(), this.form.dirty))) return;
    this.reset();
    this.cancelled.emit();
  }

  private failed(message: string): void {
    this.saving.set(false);
    this.error.set(message);
  }

  private async succeeded(name: string): Promise<void> {
    const driver = this.label(this.driverOptions(), this.form.controls.driver.value, '');
    await this.flow.close(this.modal());
    this.saving.set(false);
    this.reset();
    this.created.emit();
    void this.feedback.open({
      type: 'success',
      title: 'Violation added',
      message: driver ? `${name} was recorded against ${driver}.` : `${name} was recorded.`,
      confirmText: 'Done',
      showCancel: false,
    });
  }

  private loadLookups(): void {
    this.api
      .getDrivers()
      .pipe(catchError(() => of(null)), takeUntilDestroyed(this.destroyRef))
      .subscribe((response) =>
        this.driverOptions.set((response?.data?.data ?? []).map((driver) => ({ id: String(driver.id), label: driver.name }))),
      );
    this.maintenanceApi
      .vehicles()
      .pipe(catchError(() => of([])), takeUntilDestroyed(this.destroyRef))
      .subscribe((vehicles) => this.vehicleOptions.set(vehicles.map((vehicle) => ({ id: String(vehicle.id), label: vehicle.name }))));
    this.api
      .getTypes()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (catalog) => {
          const types = catalog.types.filter((type) => type.id && type.name);
          this.types.set(types);
          this.typesFailed.set(false);
          this.categories.set([...new Set(catalog.categories.map((category) => category.toLowerCase()))]);
          if (catalog.severities.length) this.severities.set(catalog.severities);
        },
        error: () => {
          // Without the list the type is typed in and sent as violation_name.
          this.types.set([]);
          this.typesFailed.set(true);
        },
      });
  }

  private reset(): void {
    this.form.reset({
      driver: '', vehicle: '', category: '', type: '', severity: '', dateTime: nowValue(),
      location: '', description: '', fineAmount: 0, fineDueDate: '',
    });
    this.submitted.set(false);
    this.error.set(null);
  }
}
