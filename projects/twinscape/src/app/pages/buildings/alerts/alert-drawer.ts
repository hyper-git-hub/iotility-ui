import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Drawer, Dropdown, DropdownOption } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { SmartBuildingStore } from '../workspace/sb-store';
import { WorkspaceLinks } from '../workspace/sb-links';
import { Alert } from '../workspace/sb.model';
import { SEVERITY_LABEL, ago, stamp } from '../workspace/sb.format';
import { PEOPLE, deviceTypeLabel } from '../workspace/sb.seed';
import { CATEGORY_META } from './alert-meta';
import { TsFloorMap } from '../../../shared/ui/floor-map/floor-map';
import { FloorMapFocus, FloorMapHighlight } from '../../../shared/ui/floor-map/floor-map.model';
import { toFloorMap } from '../workspace/sb-floor-map';

/** One alert: what, where, who owns it, its trail — and acknowledge, assign, resolve with a note. */
@Component({
  selector: 'app-alert-drawer',
  imports: [RouterLink, Dropdown, Drawer, TsIcon, TsFloorMap],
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
  /** Where it is: the alert's floor, with its room and device picked out and the rest greyed. */
  private readonly whereFloorId = computed(() => this.alert()?.floorId ?? null);
  protected readonly wherePlan = computed(() => {
    const floor = this.store.floorById().get(this.whereFloorId() ?? '');
    if (!floor) return null;
    const rooms = this.store.rooms().filter((room) => room.floorId === floor.id);
    return rooms.length ? toFloorMap(floor, rooms, this.store.devices().filter((device) => device.floorId === floor.id)) : null;
  });
  protected readonly whereHighlight = computed<FloorMapHighlight | null>(() => {
    const alert = this.alert();
    if (!alert?.roomId && !alert?.deviceId) return null;
    return { rooms: alert.roomId ? [alert.roomId] : [], devices: alert.deviceId ? [alert.deviceId] : [] };
  });
  protected readonly mapFocus = signal<FloorMapFocus | null>(null);
  private focusSeq = 0;

  constructor() {
    // Each alert opened flies its small map to the device or room it is about.
    effect(() => {
      const id = this.alertId();
      untracked(() => {
        const alert = id ? this.store.alerts().find((item) => item.id === id) : undefined;
        if (!alert) return;
        this.mapFocus.set(alert.deviceId ? { kind: 'device', id: alert.deviceId, seq: ++this.focusSeq } : alert.roomId ? { kind: 'room', id: alert.roomId, seq: ++this.focusSeq } : null);
      });
    });
  }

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
