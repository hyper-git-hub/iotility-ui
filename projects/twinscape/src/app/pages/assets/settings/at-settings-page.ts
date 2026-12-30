import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Segmented, SegmentOption, Switch, Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { FloorMapMode } from '../../../shared/ui/floor-map/floor-map';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore, DEFAULT_THRESHOLDS } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { AtPrivacy } from '../workspace/at-privacy';
import { AlertKind, AtRole, Thresholds } from '../workspace/at.model';
import { ALERT_KIND, ALERT_KINDS, ROLE, TECH, count } from '../workspace/at.format';
import { exportRegister } from '../workspace/at-export';
import { TsResetDemo } from '../../../shared/ui/reset-demo/reset-demo';
import { pdfPending } from '../../../shared/export/pdf-pending';

const MIN = 60_000;
const HOUR = 60 * MIN;

type NumberKey = Exclude<keyof Thresholds, 'alerts'>;

interface NumberField {
  readonly key: NumberKey;
  readonly label: string;
  readonly hint: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
}

/** Status thresholds: when a tag or reader counts as offline, and when a tag counts as moving. */
const STATUS_FIELDS: readonly NumberField[] = [
  { key: 'offlineAfterMin', label: 'BLE tag offline after', hint: 'A BLE tag silent this long shows as Offline, with its last seen time.', unit: 'min', min: 2, max: 1440 },
  { key: 'rfidOfflineAfterHours', label: 'RFID tag offline after', hint: 'RFID tags are only read at gates, so they get longer before counting as offline.', unit: 'hours', min: 1, max: 720 },
  { key: 'readerOfflineAfterMin', label: 'Reader offline after', hint: 'A reader that misses heartbeats this long shows as Offline.', unit: 'min', min: 1, max: 120 },
  { key: 'movingWindowMin', label: 'Counts as moving for', hint: 'A tag without a motion sensor shows as Moving this long after it changes zone.', unit: 'min', min: 1, max: 60 },
];
const WARRANTY_FIELD: NumberField = { key: 'warrantyDays', label: 'Warranty reminder', hint: 'Raise a reminder this many days before a warranty ends.', unit: 'days', min: 1, max: 180 };
const NUMBER_FIELDS: readonly NumberField[] = [...STATUS_FIELDS, WARRANTY_FIELD];

interface Draft {
  readonly numbers: Readonly<Record<NumberKey, string>>;
  readonly alerts: Readonly<Record<AlertKind, boolean>>;
}

/**
 * Settings for the open site, in the groups people look for them: when things count as offline,
 * which alerts are raised, how the map shows, the site itself, who can do what, and the demo's data.
 * Thresholds and alerts save together (administrators only); display choices apply at once. All of
 * it is kept in this browser.
 */
@Component({
  selector: 'app-at-settings-page',
  imports: [TsIcon, Segmented, Switch, AtPageHeader, TsResetDemo],
  templateUrl: './at-settings-page.html',
  styleUrls: ['../workspace/at-shared.css', './at-settings-page.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtSettingsPage {
  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);
  protected readonly privacy = inject(AtPrivacy);
  private readonly toast = inject(Toaster);
  protected readonly roles = Object.entries(ROLE) as [AtRole, (typeof ROLE)[AtRole]][];
  protected readonly statusFields = STATUS_FIELDS;
  protected readonly warrantyField = WARRANTY_FIELD;
  protected readonly alertKind = ALERT_KIND;
  protected readonly tech = TECH;
  protected readonly mapOptions: readonly SegmentOption<FloorMapMode>[] = [
    { id: '2d', label: 'Plan (2D)' },
    { id: '3d', label: '3D' },
  ];

  /** Alert kinds that can happen at this site ("left safe area" needs people with safe zones). */
  protected readonly alertKinds = computed(() => ALERT_KINDS.filter((kind) => kind !== 'wander' || this.store.people().some((person) => person.allowedZoneIds?.length)));
  protected readonly openByKind = computed(() => {
    const counts = new Map<AlertKind, number>();
    for (const alert of this.store.openAlerts()) counts.set(alert.kind, (counts.get(alert.kind) ?? 0) + 1);
    return counts;
  });

  protected readonly draft = signal<Draft>(this.toDraft(this.store.thresholds()));

  protected readonly errors = computed(() => {
    const numbers = this.draft().numbers;
    const out: Partial<Record<NumberKey, string>> = {};
    for (const field of NUMBER_FIELDS) {
      const value = Number(numbers[field.key]);
      if (numbers[field.key].trim() === '' || !Number.isInteger(value) || value < field.min || value > field.max) out[field.key] = `Whole number from ${field.min} to ${field.max.toLocaleString()}.`;
    }
    return out;
  });
  protected readonly invalid = computed(() => Object.keys(this.errors()).length > 0);
  protected readonly dirty = computed(() => {
    const current = this.store.thresholds();
    const draft = this.draft();
    return NUMBER_FIELDS.some((field) => Number(draft.numbers[field.key]) !== current[field.key]) || ALERT_KINDS.some((kind) => draft.alerts[kind] !== current.alerts[kind]);
  });

  /** What each status threshold would mean right now, so a change can be judged before it is saved. */
  protected readonly preview = computed<Partial<Record<NumberKey, string>>>(() => {
    const numbers = this.draft().numbers;
    const errors = this.errors();
    const now = this.store.now();
    const assets = this.store.activeAssets();
    const silent = (tech: 'ble' | 'rfid', limit: number) => assets.filter((asset) => asset.tech === tech && now - asset.lastSeenAt >= limit).length;
    const ble = assets.filter((asset) => asset.tech === 'ble').length;
    const rfid = assets.filter((asset) => asset.tech === 'rfid').length;
    const readers = this.store.readers();
    const out: Partial<Record<NumberKey, string>> = {};
    if (!errors.offlineAfterMin) out.offlineAfterMin = `${silent('ble', Number(numbers.offlineAfterMin) * MIN)} of ${ble} BLE tags would be offline now`;
    if (!errors.rfidOfflineAfterHours) out.rfidOfflineAfterHours = `${silent('rfid', Number(numbers.rfidOfflineAfterHours) * HOUR)} of ${rfid} RFID tags would be offline now`;
    if (!errors.readerOfflineAfterMin) out.readerOfflineAfterMin = `${readers.filter((reader) => now - reader.lastHeartbeatAt >= Number(numbers.readerOfflineAfterMin) * MIN).length} of ${readers.length} readers would be offline now`;
    return out;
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

  protected setNumber(key: NumberKey, value: string): void {
    this.draft.update((draft) => ({ ...draft, numbers: { ...draft.numbers, [key]: value } }));
  }

  protected setAlert(kind: AlertKind, on: boolean): void {
    this.draft.update((draft) => ({ ...draft, alerts: { ...draft.alerts, [kind]: on } }));
  }

  protected save(): void {
    if (!this.store.isAdmin()) {
      this.toast.danger('Not allowed', 'Only administrators change site settings.');
      return;
    }
    if (this.invalid()) {
      this.toast.warning('Check the highlighted fields', 'Settings were not saved.');
      return;
    }
    const numbers = this.draft().numbers;
    const value = (key: NumberKey) => Number(numbers[key]);
    this.store.thresholds.set({
      offlineAfterMin: value('offlineAfterMin'),
      rfidOfflineAfterHours: value('rfidOfflineAfterHours'),
      readerOfflineAfterMin: value('readerOfflineAfterMin'),
      movingWindowMin: value('movingWindowMin'),
      warrantyDays: value('warrantyDays'),
      alerts: { ...this.draft().alerts },
    });
    this.toast.success('Settings saved', 'Statuses and alerts are re-evaluated with the new values.');
  }

  protected discard(): void {
    this.draft.set(this.toDraft(this.store.thresholds()));
  }

  protected restoreDefaults(): void {
    this.draft.set(this.toDraft(DEFAULT_THRESHOLDS));
  }

  protected setMapMode(mode: string): void {
    if (mode !== '2d' && mode !== '3d') return;
    this.store.mapMode.set(mode);
    this.toast.info('Default map view saved', mode === '3d' ? 'Maps open in 3D' : 'Maps open as a plan');
  }

  protected setShowNames(show: boolean): void {
    this.privacy.setShowNames(show);
    this.toast.info(show ? 'Names shown' : 'Names hidden', show ? 'People show by name on maps and lists' : 'People show as role and badge');
  }

  protected exportAssets(): void {
    exportRegister(this.store, this.store.assets(), `${this.store.facility().id}-assets.csv`);
    this.toast.success('Export started', `${count(this.store.assets().length, 'asset')} to CSV`);
  }

  private toDraft(values: Thresholds): Draft {
    return {
      numbers: Object.fromEntries(NUMBER_FIELDS.map((field) => [field.key, String(values[field.key])])) as Record<NumberKey, string>,
      alerts: { ...values.alerts },
    };
  }

  /** PDF export waits on the backend. */
  protected exportPdf(): void {
    pdfPending(this.toast);
  }
}
