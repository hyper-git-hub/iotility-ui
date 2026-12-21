import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AtRole, Thresholds } from '../workspace/at.model';
import { ROLE } from '../workspace/at.format';

type ThresholdKey = keyof Thresholds;

interface ThresholdField {
  readonly key: ThresholdKey;
  readonly label: string;
  readonly hint: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
}

const FIELDS: readonly ThresholdField[] = [
  { key: 'uncertainAfterMin', label: 'Uncertain after', hint: 'A live tag not heard from for this long shows as uncertain.', unit: 'min', min: 1, max: 240 },
  { key: 'missingAfterMin', label: 'Missing after', hint: 'Then it is reported missing and an alert is raised.', unit: 'min', min: 5, max: 10_080 },
  { key: 'batteryLowPct', label: 'Low battery', hint: 'Tags and wristbands at or below this raise an alert.', unit: '%', min: 5, max: 50 },
  { key: 'serviceDueDays', label: 'Service warning', hint: 'Warn this many days before planned service is due.', unit: 'days', min: 1, max: 90 },
  { key: 'warrantyDays', label: 'Warranty warning', hint: 'Warn this many days before a warranty ends.', unit: 'days', min: 1, max: 180 },
  { key: 'contractDays', label: 'Contract warning', hint: 'Warn this many days before a client contract ends.', unit: 'days', min: 7, max: 365 },
];

/**
 * Settings: alert thresholds for the facility, its profile, and what each role may do. Only
 * administrators change thresholds; the role switch in the header is for trying the permissions.
 */
@Component({
  selector: 'app-at-settings-page',
  imports: [TsIcon, AtPageHeader],
  templateUrl: './at-settings-page.html',
  styleUrls: ['../workspace/at-shared.css', './at-settings-page.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtSettingsPage {
  protected readonly store = inject(AssetStore);
  private readonly toast = inject(Toaster);
  protected readonly roles = Object.entries(ROLE) as [AtRole, (typeof ROLE)[AtRole]][];

  protected readonly fields = computed(() => FIELDS.filter((field) => field.key !== 'contractDays' || this.store.kind() === 'warehouse'));
  protected readonly draft = signal<Record<ThresholdKey, string>>(this.toDraft(this.store.thresholds()));

  protected readonly errors = computed(() => {
    const draft = this.draft();
    const out: Partial<Record<ThresholdKey, string>> = {};
    for (const field of FIELDS) {
      const value = Number(draft[field.key]);
      if (draft[field.key].trim() === '' || !Number.isInteger(value) || value < field.min || value > field.max) out[field.key] = `Whole number from ${field.min} to ${field.max.toLocaleString()}.`;
    }
    if (!out.missingAfterMin && !out.uncertainAfterMin && Number(draft.missingAfterMin) <= Number(draft.uncertainAfterMin)) out.missingAfterMin = 'Must be longer than “Uncertain after”.';
    return out;
  });
  protected readonly invalid = computed(() => Object.keys(this.errors()).length > 0);
  protected readonly dirty = computed(() => {
    const current = this.store.thresholds();
    return FIELDS.some((field) => Number(this.draft()[field.key]) !== current[field.key]);
  });

  constructor() {
    // Another tab or a reset changes the saved values: the form follows unless it has edits.
    effect(() => {
      const saved = this.store.thresholds();
      untracked(() => {
        if (!this.dirty()) this.draft.set(this.toDraft(saved));
      });
    });
  }

  protected set(key: ThresholdKey, value: string): void {
    this.draft.update((draft) => ({ ...draft, [key]: value }));
  }

  protected save(): void {
    if (this.invalid() || !this.store.isAdmin()) return;
    const value = (key: ThresholdKey) => Number(this.draft()[key]);
    this.store.thresholds.set({
      uncertainAfterMin: value('uncertainAfterMin'),
      missingAfterMin: value('missingAfterMin'),
      batteryLowPct: value('batteryLowPct'),
      serviceDueDays: value('serviceDueDays'),
      warrantyDays: value('warrantyDays'),
      contractDays: value('contractDays'),
    });
    this.toast.success('Thresholds saved', 'Alerts are re-evaluated with the new values.');
  }

  protected reset(): void {
    this.draft.set(this.toDraft(this.store.thresholds()));
  }

  private toDraft(values: Thresholds): Record<ThresholdKey, string> {
    return Object.fromEntries(FIELDS.map((field) => [field.key, String(values[field.key])])) as Record<ThresholdKey, string>;
  }
}
