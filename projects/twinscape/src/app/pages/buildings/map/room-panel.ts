import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Dropdown, DropdownOption, Switch, Tooltip } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { TsLightColor } from '../../../shared/ui/light-color/light-color';
import { SmartBuildingStore } from '../workspace/sb-store';
import { WorkspaceLinks } from '../workspace/sb-links';
import { CommandOutcome, Device, Room } from '../workspace/sb.model';
import { OUTCOME_LABEL, SEVERITY_LABEL, ago, airBand, deviceReadingText, duration, mmss, until } from '../workspace/sb.format';
import { deviceTypeLabel } from '../workspace/sb.seed';

const ROOM_KIND: Record<Room['kind'], string> = {
  office: 'Private office',
  meeting: 'Meeting room',
  'open-plan': 'Open-plan workspace',
  lobby: 'Lobby',
  pantry: 'Pantry',
  restroom: 'Restrooms',
  server: 'Server room',
  core: 'Core & stairs',
  focus: 'Focus pods',
  boardroom: 'Board room',
  corridor: 'Corridor',
};

/**
 * Everything about one room: live count with its freshness, comfort readings, the lights and
 * thermostat the operator may control, the vacancy automation's state and any manual override.
 * Every control reports per-device whether the command took effect.
 */
@Component({
  selector: 'app-room-panel',
  imports: [RouterLink, Dropdown, Tooltip, TsIcon, TsLightColor, Switch],
  templateUrl: './room-panel.html',
  styleUrl: './room-panel.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RoomPanel {
  readonly room = input.required<Room>();
  readonly closed = output<void>();

  protected readonly store = inject(SmartBuildingStore);
  protected readonly links = inject(WorkspaceLinks);
  protected readonly kindLabel = ROOM_KIND;
  protected readonly typeLabel = deviceTypeLabel;
  protected readonly reading = deviceReadingText;
  protected readonly outcomeLabel = OUTCOME_LABEL;
  protected readonly severityLabel = SEVERITY_LABEL;
  protected readonly ago = ago;
  protected readonly duration = duration;

  protected readonly devices = computed(() => this.store.devicesByRoom().get(this.room().id) ?? []);
  protected readonly lights = computed(() => this.devices().filter((device) => device.type === 'light' || device.type === 'switch'));
  protected readonly thermostat = computed(() => this.devices().find((device) => device.type === 'thermostat'));
  protected readonly sensors = computed(() => this.devices().filter((device) => device.control === null));
  protected readonly lighting = computed(() => this.store.lighting(this.room().id));
  protected readonly air = computed(() => airBand(this.room().co2));
  protected readonly share = computed(() => {
    const room = this.room();
    return room.people === null || !room.capacity ? 0 : Math.min(1, room.people / room.capacity);
  });
  protected readonly over = computed(() => {
    const room = this.room();
    return room.people !== null && room.capacity > 0 && room.people > room.capacity;
  });
  protected readonly alerts = computed(() => this.store.openAlerts().filter((alert) => alert.roomId === this.room().id));
  protected readonly override = computed(() => this.store.overrideFor(this.room().id));
  protected readonly cameras = computed(() => this.store.cameras().filter((camera) => camera.roomId === this.room().id));
  protected readonly rules = computed(() => this.store.rulesForRoom(this.room().id));
  protected readonly ruleNames = computed(() => this.rules().map((rule) => rule.name).join(', '));

  /** Vacancy automation state, as the design document's lighting rules describe it. */
  protected readonly vacancy = computed(() => {
    const room = this.room();
    const delay = this.store.vacancyDelay(room.id);
    const now = this.store.now();
    if (this.store.isExcluded(room.id)) return { kind: 'excluded' as const };
    if (delay === null || !room.automation) return { kind: 'none' as const };
    if (this.override()) return { kind: 'override' as const };
    if (room.countStatus !== 'live') return { kind: 'paused' as const, reason: room.countStatus === 'stale' ? 'Count is late' : 'Count unavailable' };
    if ((room.people ?? 0) > 0) return { kind: 'occupied' as const, delay };
    if (room.vacantSince === null) return { kind: 'idle' as const, delay };
    const elapsed = Math.min(delay, (now - room.vacantSince) / 1000);
    return { kind: 'timing' as const, delay, elapsed, remaining: mmss(delay - elapsed), progress: elapsed / delay };
  });

  protected readonly setpoint = signal<number | null>(null);
  protected readonly shownSetpoint = computed(() => this.setpoint() ?? this.thermostat()?.state.setpoint ?? 22);
  private setpointTimer?: ReturnType<typeof setTimeout>;

  protected readonly overrideOptions: DropdownOption[] = [
    { id: 'on:60', label: 'Keep lights on · 1 hour' },
    { id: 'on:120', label: 'Keep lights on · 2 hours' },
    { id: 'on:240', label: 'Keep lights on · 4 hours' },
    { id: 'off:60', label: 'Keep lights off · 1 hour' },
  ];

  protected readonly overrideExpiry = computed(() => {
    const item = this.override();
    return item ? until(item.expiresAt, this.store.now()) : '';
  });

  /** Latest per-device outcome from a command in the last few seconds. */
  protected outcome(device: Device): CommandOutcome | null {
    const now = this.store.now();
    for (const run of this.store.commandRuns()) {
      if (now - run.startedAt > 8000) break;
      const target = run.targets.find((entry) => entry.deviceId === device.id);
      if (target) return target.outcome;
    }
    return null;
  }

  protected toggleLight(device: Device, on: boolean): void {
    this.store.setLights([device.id], on, `${device.name} ${on ? 'on' : 'off'}`);
  }

  protected allLights(on: boolean): void {
    this.store.setLights(this.lights().map((device) => device.id), on, `${this.room().name} lights ${on ? 'on' : 'off'}`);
  }

  protected dim(device: Device, event: Event): void {
    const level = Number((event.target as HTMLInputElement).value);
    this.store.setLevel(device.id, level);
  }

  protected stepSetpoint(delta: number): void {
    const thermostat = this.thermostat();
    if (!thermostat || !this.store.canControl()) return;
    const next = Math.max(16, Math.min(28, Math.round((this.shownSetpoint() + delta) * 2) / 2));
    this.setpoint.set(next);
    clearTimeout(this.setpointTimer);
    // Send once the operator stops stepping, not on every click.
    this.setpointTimer = setTimeout(() => {
      this.store.setSetpoint([thermostat.id], next, `${this.room().name} setpoint → ${next}°C`);
      setTimeout(() => this.setpoint.set(null), 1600);
    }, 700);
  }

  protected chooseOverride(option: DropdownOption): void {
    const [state, minutes] = option.id.split(':');
    this.store.addOverride(this.room().id, state as 'on' | 'off', Number(minutes));
  }
}
