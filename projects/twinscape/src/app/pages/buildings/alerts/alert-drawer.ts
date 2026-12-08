import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Dropdown, DropdownOption } from '@iotility/shared-ui';
import { TsDrawer } from '../../../shared/ui/drawer/drawer';
import { TsIcon } from '../../../shared/ui/icon';
import { SmartBuildingStore } from '../workspace/sb-store';
import { WorkspaceLinks } from '../workspace/sb-links';
import { Alert } from '../workspace/sb.model';
import { SEVERITY_LABEL, ago, stamp } from '../workspace/sb.format';
import { PEOPLE, deviceTypeLabel } from '../workspace/sb.seed';
import { CATEGORY_META } from './alert-meta';

/** One alert: what, where, who owns it, its trail — and acknowledge, assign, resolve with a note. */
@Component({
  selector: 'app-alert-drawer',
  imports: [RouterLink, Dropdown, TsDrawer, TsIcon],
  templateUrl: './alert-drawer.html',
  styleUrl: './alert-drawer.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlertDrawer {
  readonly alertId = input<string | null>(null);
  readonly closed = output<void>();

  protected readonly store = inject(SmartBuildingStore);
  protected readonly links = inject(WorkspaceLinks);
  protected readonly severityLabel = SEVERITY_LABEL;
  protected readonly categories = CATEGORY_META;
  protected readonly ago = ago;
  protected readonly note = signal('');

  protected readonly alert = computed<Alert | null>(() => {
    const id = this.alertId();
    return id ? (this.store.alerts().find((alert) => alert.id === id) ?? null) : null;
  });
  protected readonly device = computed(() => {
    const id = this.alert()?.deviceId;
    return id ? this.store.deviceById().get(id) : undefined;
  });
  protected readonly deviceType = computed(() => (this.device() ? deviceTypeLabel(this.device()!.type) : ''));
  protected readonly room = computed(() => {
    const id = this.alert()?.roomId;
    return id ? this.store.roomById().get(id) : undefined;
  });
  protected readonly raised = computed(() => {
    const alert = this.alert();
    return alert ? stamp(alert.createdAt, this.store.site().timeZone) : '';
  });
  protected readonly people = computed<DropdownOption[]>(() =>
    PEOPLE.map((name) => ({ id: name, label: name, description: this.store.users().find((user) => user.name === name)?.role === 'viewer' ? 'Viewer — read only' : undefined, disabled: this.store.users().find((user) => user.name === name)?.role === 'viewer' })),
  );

  protected stampOf(at: number): string {
    return stamp(at, this.store.site().timeZone);
  }

  protected acknowledge(): void {
    const alert = this.alert();
    if (!alert) return;
    this.store.acknowledge(alert.id, this.note());
    this.note.set('');
  }

  protected resolve(): void {
    const alert = this.alert();
    if (!alert) return;
    this.store.resolve(alert.id, this.note());
    this.note.set('');
  }

  protected assign(option: DropdownOption): void {
    const alert = this.alert();
    if (alert) this.store.assign(alert.id, option.id);
  }

  protected value(event: Event): string {
    return (event.target as HTMLTextAreaElement).value;
  }
}
