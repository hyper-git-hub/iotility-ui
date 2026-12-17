import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { DateTimePicker, Dropdown, DropdownOption, Skeleton } from '@iotility/shared-ui';
import { Subscription, catchError, of } from 'rxjs';
import { FeedbackDialogBridgeService } from '../../../shared/services/feedback-dialog-bridge.service';
import { RoutesApiService } from '../../../shared/services/routes-api.service';
import { MaintenanceApiService } from '../../../shared/services/maintenance-api.service';
import {
  ViolationConfig,
  ViolationType,
  ViolationsApiService,
  violationErrorText,
} from '../../../shared/services/violations-api.service';

/** The dropdown id of the account-wide settings (GET/PUT /violation/config without fleet_id). */
const DEFAULT_FLEET = 'default';

type SpeedKey = 'speed_alert_threshold' | 'speed_violation_threshold' | 'speed_critical_threshold';
type BehaviourKey = 'harsh_braking_g' | 'harsh_acceleration_g' | 'harsh_cornering_g' | 'idling_limit_minutes';
type NumberKey = SpeedKey | BehaviourKey;

/** What the screen edits, in the config's own keys. */
interface ConfigForm {
  speed_alert_threshold: number | null;
  speed_violation_threshold: number | null;
  speed_critical_threshold: number | null;
  harsh_braking_g: number | null;
  harsh_acceleration_g: number | null;
  harsh_cornering_g: number | null;
  idling_limit_minutes: number | null;
  /** Sorted ids of the enabled violation types. */
  active_types: number[];
  /** HH:mm, as the time picker uses it. */
  shift_start: string;
  shift_end: string;
  driving_outside_hours: boolean;
  geozone_violations: boolean;
  /**
   * Fine per violation type id (the config's `fine_amounts`). Confirming a violation (Raise Fine)
   * makes the server assess this amount. Types without an amount aren't fined.
   */
  fine_amounts: Record<string, number>;
}

/** Same amounts, whatever the key order. */
function sameAmounts(a: Record<string, number>, b: Record<string, number>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

const SPEED_RULES: { key: SpeedKey; label: string; description: string; tone: string }[] = [
  { key: 'speed_alert_threshold', label: 'Alert threshold', description: 'Approaching limit — driver notified', tone: 'warning' },
  { key: 'speed_violation_threshold', label: 'Violation threshold', description: 'Limit exceeded — violation created', tone: 'danger' },
  { key: 'speed_critical_threshold', label: 'Critical threshold', description: 'Immediate fleet-manager alert', tone: 'critical' },
];
const SPEED_MAX = 200;
const BEHAVIOUR_RULES: { key: BehaviourKey; label: string; description: string; unit: string; step: number }[] = [
  { key: 'harsh_braking_g', label: 'Harsh Braking', description: 'Deceleration threshold', unit: 'g', step: 0.01 },
  { key: 'harsh_acceleration_g', label: 'Harsh Acceleration', description: 'Acceleration threshold', unit: 'g', step: 0.01 },
  { key: 'harsh_cornering_g', label: 'Harsh Cornering', description: 'Lateral g-force threshold', unit: 'g', step: 0.01 },
  { key: 'idling_limit_minutes', label: 'Idling Limit', description: 'Engine on while stationary', unit: 'min', step: 1 },
];

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** "06:00:00" or "06:00" → "06:00"; anything else → "". */
function timeOf(value: unknown): string {
  const match = typeof value === 'string' ? /^(\d{1,2}):(\d{2})/.exec(value.trim()) : null;
  return match ? `${match[1].padStart(2, '0')}:${match[2]}` : '';
}

@Component({
  selector: 'app-violation-configuration',
  imports: [DateTimePicker, Dropdown, Skeleton],
  templateUrl: './violation-configuration.html',
  styleUrl: './violation-configuration.css',
})
export class ViolationConfiguration {
  private readonly api = inject(ViolationsApiService);
  private readonly feedback = inject(FeedbackDialogBridgeService);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;

  protected readonly speedRules = SPEED_RULES;
  protected readonly behaviourRules = BEHAVIOUR_RULES;
  protected readonly speedMax = SPEED_MAX;

  private readonly accountCurrency = inject(MaintenanceApiService).currency;
  /** Shown beside each fine amount: the config's currency, else the account's. */
  protected readonly fineCurrency = computed(() => {
    const currency = this.loadedConfig()['currency'];
    return (typeof currency === 'string' && currency.trim()) || this.accountCurrency() || '';
  });
  /** Fines are set for the enabled types only; a disabled type is never detected, so never fined. */
  protected readonly fineTypes = computed(() => {
    const types = this.types() ?? [];
    const active = this.form()?.active_types ?? [];
    return types.filter((type) => active.includes(type.id));
  });

  private readonly fleets = toSignal(inject(RoutesApiService).fleets(), { initialValue: [] });
  protected readonly fleetOptions = computed<DropdownOption[]>(() => [
    { id: DEFAULT_FLEET, label: 'All fleets (default)' },
    ...this.fleets().map((fleet) => ({ id: String(fleet.id), label: fleet.name })),
  ]);
  protected readonly fleet = signal(DEFAULT_FLEET);
  protected readonly fleetLabel = computed(() => this.fleetOptions().find((option) => option.id === this.fleet())?.label ?? 'All fleets (default)');

  /** Violation types for the toggles; null while loading, [] when the list couldn't be loaded. */
  protected readonly types = signal<ViolationType[] | null>(null);
  protected readonly typesError = signal(false);

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly saving = signal(false);
  /** The server's object, sent back whole on save so fields this screen doesn't edit are kept. */
  private readonly loadedConfig = signal<ViolationConfig>({});
  /** The form as loaded, to tell what changed. */
  private readonly initial = signal<ConfigForm | null>(null);
  protected readonly form = signal<ConfigForm | null>(null);

  /** Only the keys the user changed. */
  private readonly edited = computed<Partial<ViolationConfig>>(() => {
    const form = this.form();
    const initial = this.initial();
    if (!form || !initial) return {};
    const changes: Partial<ViolationConfig> = {};
    for (const key of Object.keys(form) as (keyof ConfigForm)[]) {
      const now = form[key];
      const before = initial[key];
      if (key === 'fine_amounts') {
        if (sameAmounts(form.fine_amounts, initial.fine_amounts)) continue;
        changes['fine_amounts'] = form.fine_amounts;
        // Amounts need a currency; the account's, when the config doesn't name one yet.
        if (!this.loadedConfig()['currency'] && this.accountCurrency()) changes['currency'] = this.accountCurrency();
        continue;
      }
      if (Array.isArray(now) && Array.isArray(before) ? now.join(',') === before.join(',') : now === before) continue;
      if (key === 'shift_start' || key === 'shift_end') {
        // Keep the server's HH:mm:ss shape when that's what it sent.
        const sent = this.loadedConfig()[key];
        const time = String(now ?? '');
        changes[key] = time && typeof sent === 'string' && /^\d{1,2}:\d{2}:\d{2}/.test(sent) ? `${time}:00` : time || null;
      } else {
        (changes as Record<string, unknown>)[key] = now;
      }
    }
    return changes;
  });
  protected readonly dirty = computed(() => Object.keys(this.edited()).length > 0);
  protected readonly invalid = computed(() => {
    const form = this.form();
    if (!form) return true;
    const numbers = [...SPEED_RULES, ...BEHAVIOUR_RULES].map((rule) => form[rule.key]);
    return numbers.some((value) => value !== null && (!Number.isFinite(value) || value < 0)) || !!this.speedOrderError();
  });
  protected readonly speedOrderError = computed(() => {
    const form = this.form();
    if (!form) return '';
    const [alert, violation, critical] = SPEED_RULES.map((rule) => form[rule.key]);
    if (alert !== null && violation !== null && alert > violation) return 'The alert threshold must not be above the violation threshold.';
    if (violation !== null && critical !== null && violation > critical) return 'The violation threshold must not be above the critical threshold.';
    return '';
  });
  /** The config's own unit when it names one; the violation API reports speeds in km/h. */
  protected readonly speedUnit = computed(() => {
    const unit = this.loadedConfig()['speed_unit'];
    return typeof unit === 'string' && unit.trim() ? unit.trim() : 'km/h';
  });

  constructor() {
    this.api
      .getTypes()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (catalog) => {
          this.types.set(catalog.types.filter((type) => type.id));
          this.typesError.set(false);
          this.fillActiveTypes();
        },
        error: () => {
          this.types.set([]);
          this.typesError.set(true);
        },
      });
    this.load();
  }

  protected async selectFleet(option: DropdownOption): Promise<void> {
    if (option.id === this.fleet() || this.saving()) return;
    if (this.dirty()) {
      const discard = await this.feedback.open({
        type: 'warning',
        title: 'Discard changes?',
        message: `Your unsaved changes for ${this.fleetLabel()} will be lost.`,
        confirmText: 'Discard',
        cancelText: 'Keep editing',
        showCancel: true,
      });
      if (!discard) return;
    }
    this.fleet.set(option.id);
    this.load();
  }

  protected retry(): void {
    this.load();
  }

  protected setNumber(key: NumberKey, raw: string): void {
    const value = raw.trim() === '' ? null : Number(raw);
    if (value !== null && !Number.isFinite(value)) return;
    this.patch({ [key]: value } as Partial<ConfigForm>);
  }

  protected fineAmount(id: number): number | null {
    return this.form()?.fine_amounts[String(id)] ?? null;
  }

  protected setFine(id: number, raw: string): void {
    const value = raw.trim() === '' ? null : Number(raw);
    if (value !== null && (!Number.isFinite(value) || value < 0)) return;
    const form = this.form();
    if (!form) return;
    const amounts = { ...form.fine_amounts };
    if (value === null || value === 0) delete amounts[String(id)];
    else amounts[String(id)] = value;
    this.patch({ fine_amounts: amounts });
  }

  protected setSpeed(key: SpeedKey, raw: string): void {
    const value = raw.trim() === '' ? null : Number(raw);
    if (value !== null && !Number.isFinite(value)) return;
    this.patch({ [key]: value === null ? null : Math.min(SPEED_MAX, Math.max(0, value)) } as Partial<ConfigForm>);
  }

  protected speedProgress(value: number | null): string {
    return `${(Math.min(SPEED_MAX, Math.max(0, value ?? 0)) / SPEED_MAX) * 100}%`;
  }

  protected typeEnabled(id: number): boolean {
    return !!this.form()?.active_types.includes(id);
  }

  protected toggleType(id: number): void {
    const form = this.form();
    if (!form) return;
    const active = form.active_types.includes(id) ? form.active_types.filter((item) => item !== id) : [...form.active_types, id];
    this.patch({ active_types: active.sort((a, b) => a - b) });
  }

  protected toggle(key: 'driving_outside_hours' | 'geozone_violations'): void {
    const form = this.form();
    if (form) this.patch({ [key]: !form[key] });
  }

  protected setShift(key: 'shift_start' | 'shift_end', value: string): void {
    this.patch({ [key]: timeOf(value) });
  }

  protected save(): void {
    if (!this.dirty() || this.invalid() || this.saving()) return;
    const fleetId = this.fleet() === DEFAULT_FLEET ? null : this.fleet();
    const config: ViolationConfig = { ...this.loadedConfig(), ...this.edited() };
    if (fleetId) config.fleet_id = Number(fleetId);
    const label = this.fleetLabel();
    this.saving.set(true);
    this.api
      .saveConfig(config, fleetId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.saving.set(false);
          if (Number(response?.status) === 1001 || Number(response?.status) === 1002) {
            this.saveFailed(response);
            return;
          }
          // Saved for the fleet still on screen: what was sent is now the baseline.
          if (this.fleet() === (fleetId ?? DEFAULT_FLEET)) {
            this.loadedConfig.set(config);
            this.initial.set(this.form());
          }
          void this.feedback.open({
            type: 'success',
            title: 'Configuration saved',
            message: `Violation settings for ${label} were saved.`,
            confirmText: 'Done',
            showCancel: false,
          });
        },
        error: (error) => {
          this.saving.set(false);
          this.saveFailed(error);
        },
      });
  }

  private saveFailed(error: unknown): void {
    void this.feedback.open({
      type: 'error',
      title: 'Unable to save configuration',
      message: violationErrorText(error, 'The configuration could not be saved. Please try again.'),
      showCancel: false,
    });
  }

  private patch(changes: Partial<ConfigForm>): void {
    this.form.update((form) => (form ? { ...form, ...changes } : form));
  }

  private load(): void {
    this.request?.unsubscribe();
    this.loading.set(true);
    this.error.set(null);
    this.form.set(null);
    this.initial.set(null);
    const fleetId = this.fleet() === DEFAULT_FLEET ? null : this.fleet();
    this.request = this.api
      .getConfig(fleetId)
      .pipe(
        catchError((error) => {
          this.error.set(violationErrorText(error, 'The configuration could not be loaded. Please try again.'));
          return of(null);
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((config) => {
        this.loading.set(false);
        if (!config) return;
        this.loadedConfig.set(config);
        const form = this.toForm(config);
        this.form.set(form);
        this.initial.set(form);
        this.fillActiveTypes();
      });
  }

  private toForm(config: ViolationConfig): ConfigForm {
    return {
      speed_alert_threshold: numberOrNull(config.speed_alert_threshold),
      speed_violation_threshold: numberOrNull(config.speed_violation_threshold),
      speed_critical_threshold: numberOrNull(config.speed_critical_threshold),
      harsh_braking_g: numberOrNull(config.harsh_braking_g),
      harsh_acceleration_g: numberOrNull(config.harsh_acceleration_g),
      harsh_cornering_g: numberOrNull(config.harsh_cornering_g),
      idling_limit_minutes: numberOrNull(config.idling_limit_minutes),
      active_types: Array.isArray(config.active_types)
        ? [...new Set(config.active_types.map(Number).filter(Number.isFinite))].sort((a, b) => a - b)
        : [],
      shift_start: timeOf(config.shift_start),
      shift_end: timeOf(config.shift_end),
      driving_outside_hours: !!config.driving_outside_hours,
      geozone_violations: !!config.geozone_violations,
      fine_amounts: this.amountsOf(config['fine_amounts']),
    };
  }

  /** The config's fine_amounts, keyed by type id. A type name as key is matched to its id. */
  private amountsOf(value: unknown): Record<string, number> {
    const amounts: Record<string, number> = {};
    if (!value || typeof value !== 'object' || Array.isArray(value)) return amounts;
    const types = this.types() ?? [];
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      const amount = numberOrNull(raw);
      if (amount === null || amount <= 0) continue;
      const id = /^\d+$/.test(key) ? key : types.find((type) => type.name.toLowerCase() === key.toLowerCase())?.id;
      if (id !== undefined) amounts[String(id)] = amount;
    }
    return amounts;
  }

  /**
   * A config without an active_types list hasn't turned any type off yet: every known type starts enabled.
   * Applied to both the form and its baseline, so it doesn't count as a change.
   */
  private fillActiveTypes(): void {
    const types = this.types();
    const config = this.loadedConfig();
    if (!types?.length || !this.form() || Array.isArray(config.active_types)) return;
    const all = types.map((type) => type.id).sort((a, b) => a - b);
    this.form.update((form) => (form ? { ...form, active_types: all } : form));
    this.initial.update((form) => (form ? { ...form, active_types: all } : form));
  }
}
