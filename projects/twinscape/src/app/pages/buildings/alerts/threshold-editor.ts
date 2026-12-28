import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { TsIcon } from '../../../shared/ui/icon';
import { SmartBuildingStore } from '../workspace/sb-store';
import { AlertSeverity, AlertThreshold } from '../workspace/sb.model';
import { SEVERITY_LABEL } from '../workspace/sb.format';
import { Modal } from '@iotility/shared-ui';
import { TsSelect } from '../../../shared/ui/select/select';

type Channel = 'email' | 'sms' | 'push';
const RECIPIENTS = ['Facility operators', 'Floor wardens', 'Building manager', 'Security desk', 'Fire warden team', 'Energy manager'];

/** Alert thresholds, who receives each alert and over which channels. Administrators edit; others read. */
@Component({
  selector: 'app-threshold-editor',
  imports: [Modal, TsIcon, TsSelect],
  templateUrl: './threshold-editor.html',
  styleUrl: './threshold-editor.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ThresholdEditor {
  readonly open = input(false);
  readonly closed = output<void>();
  protected readonly store = inject(SmartBuildingStore);
  protected readonly severities: AlertSeverity[] = ['critical', 'high', 'medium', 'low'];
  protected readonly severityLabel = SEVERITY_LABEL;
  protected readonly severityOptions = this.severities.map((id) => ({ id, label: SEVERITY_LABEL[id] }));
  protected readonly channels: Channel[] = ['push', 'email', 'sms'];
  protected readonly recipients = RECIPIENTS;
  protected readonly rows = signal<AlertThreshold[]>([]);
  protected readonly expanded = signal<string | null>(null);

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.rows.set(this.store.thresholds().map((row) => ({ ...row }))));
    });
  }

  private patch(id: string, change: Partial<AlertThreshold>): void {
    this.rows.update((rows) => rows.map((row) => (row.id === id ? { ...row, ...change } : row)));
  }

  protected setValue(row: AlertThreshold, event: Event): void {
    this.patch(row.id, { value: Number((event.target as HTMLInputElement).value) });
  }
  protected setSeverity(row: AlertThreshold, id: string): void {
    const severity = this.severities.find((s) => s === id);
    if (severity) this.patch(row.id, { severity });
  }
  protected toggleChannel(row: AlertThreshold, channel: Channel): void {
    const has = row.channels.includes(channel);
    this.patch(row.id, { channels: has ? row.channels.filter((entry) => entry !== channel) : [...row.channels, channel] });
  }
  protected toggleRecipient(row: AlertThreshold, name: string): void {
    const has = row.recipients.includes(name);
    this.patch(row.id, { recipients: has ? row.recipients.filter((entry) => entry !== name) : [...row.recipients, name] });
  }
  protected invalid(row: AlertThreshold): string {
    if (!Number.isFinite(row.value) || row.value < 0) return 'Enter a positive number.';
    if (!row.channels.length) return 'Choose at least one channel.';
    if (!row.recipients.length) return 'Choose who receives it.';
    return '';
  }
  protected save(): void {
    if (this.rows().some((row) => this.invalid(row))) return;
    this.store.saveThresholds(this.rows());
    this.closed.emit();
  }
}
