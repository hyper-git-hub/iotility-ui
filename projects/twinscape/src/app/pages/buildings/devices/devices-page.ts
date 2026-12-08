import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DropdownOption, FilterBar, FilterChangeEvent, FilterDropdown, Tooltip } from '@iotility/shared-ui';
import { TsPageHeader } from '../../../shared/ui/page-header/page-header';
import { TsSegmented } from '../../../shared/ui/segmented/segmented';
import { TsSwitch } from '../../../shared/ui/switch/switch';
import { TsIcon } from '../../../shared/ui/icon';
import { ListFoot } from '../../../shared/ui/list-foot/list-foot';
import { IconName } from '../../../shared/ui/icons';
import { SmartBuildingStore } from '../workspace/sb-store';
import { WorkspaceLinks } from '../workspace/sb-links';
import { CommandOutcome, Device, DeviceGroup, DeviceType } from '../workspace/sb.model';
import { OUTCOME_LABEL, ago, deviceReadingText, deviceStateText, grouped } from '../workspace/sb.format';
import { deviceTypeLabel } from '../workspace/sb.seed';
import { CommandResults } from './command-results';
import { GroupEditor } from './group-editor';

type Tab = 'devices' | 'groups';
const PAGE = 30;
const TYPES: DeviceType[] = ['light', 'switch', 'thermostat', 'electricity-meter', 'water-meter', 'gas-meter', 'occupancy-camera', 'occupancy-sensor', 'air-quality', 'fire-detector'];
const TYPE_ICON: Record<DeviceType, IconName> = {
  light: 'bulb',
  switch: 'switch',
  thermostat: 'thermo',
  'electricity-meter': 'bolt',
  'water-meter': 'drop',
  'gas-meter': 'flame',
  'occupancy-camera': 'camera',
  'occupancy-sensor': 'sensor',
  'air-quality': 'wind',
  'fire-detector': 'smoke',
};

/**
 * Devices & Groups: every meter, light, switch, thermostat, people counter, fire detector and air
 * sensor, filterable by location, type, group and connectivity, with the controls an operator is
 * permitted to use. Named groups switch many devices at once, and every command reports per device.
 */
@Component({
  selector: 'app-devices-page',
  imports: [NgTemplateOutlet, RouterLink, FilterBar, Tooltip, TsPageHeader, TsSegmented, TsSwitch, TsIcon, CommandResults, GroupEditor, ListFoot],
  templateUrl: './devices-page.html',
  styleUrl: './devices-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DevicesPage {
  protected readonly store = inject(SmartBuildingStore);
  protected readonly links = inject(WorkspaceLinks);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly typeLabel = deviceTypeLabel;
  protected readonly typeIcon = TYPE_ICON;
  protected readonly stateText = deviceStateText;
  protected readonly reading = deviceReadingText;
  protected readonly outcomeLabel = OUTCOME_LABEL;
  protected readonly ago = ago;
  protected readonly grouped = grouped;

  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly tab = signal<Tab>('devices');
  protected readonly search = signal('');
  protected readonly floor = signal('all');
  protected readonly type = signal('all');
  protected readonly group = signal('all');
  protected readonly connectivity = signal('all');
  protected readonly limit = signal(PAGE);
  protected readonly picked = signal<ReadonlySet<string>>(new Set());
  protected readonly resultsRun = signal<string | null>(null);
  protected readonly editing = signal<DeviceGroup | null | undefined>(undefined);
  protected readonly confirmDelete = signal<string | null>(null);

  constructor() {
    effect(() => {
      const params = this.query();
      untracked(() => {
        this.connectivity.set(params.get('connectivity') ?? 'all');
        this.type.set(params.get('type') ?? 'all');
        this.group.set(params.get('group') ?? 'all');
        this.floor.set(params.get('floor') ?? 'all');
        if (params.get('tab') === 'groups') this.tab.set('groups');
      });
    });
    // A new filter starts from the first page and a clean selection.
    effect(() => {
      this.search();
      this.floor();
      this.type();
      this.group();
      this.connectivity();
      untracked(() => {
        this.limit.set(PAGE);
        this.picked.set(new Set());
      });
    });
  }

  protected readonly tabs = computed(() => [
    { id: 'devices', label: `Devices · ${grouped(this.store.devices().length)}` },
    { id: 'groups', label: `Groups · ${grouped(this.store.groups().length)}` },
  ]);

  protected readonly counts = computed(() => {
    const devices = this.store.devices();
    const offline = devices.filter((device) => device.connectivity === 'offline').length;
    const lightsOn = devices.filter((device) => (device.type === 'light' || device.type === 'switch') && device.state.on).length;
    const lights = devices.filter((device) => device.type === 'light' || device.type === 'switch').length;
    return { total: devices.length, online: devices.length - offline, offline, lightsOn, lights };
  });

  protected readonly dropdowns = computed<FilterDropdown[]>(() => {
    const floors: DropdownOption[] = [{ id: 'all', label: 'All locations' }, ...this.store.siteFloors().slice().reverse().map((floor) => ({ id: floor.id, label: floor.label }))];
    const types: DropdownOption[] = [{ id: 'all', label: 'All types' }, ...TYPES.map((type) => ({ id: type, label: deviceTypeLabel(type) }))];
    const groups: DropdownOption[] = [{ id: 'all', label: 'All groups' }, ...this.store.groups().map((group) => ({ id: group.id, label: group.name }))];
    const connectivity: DropdownOption[] = [
      { id: 'all', label: 'Any status' },
      { id: 'online', label: 'Online' },
      { id: 'offline', label: 'Offline' },
    ];
    return [
      { id: 'floor', label: 'Location', options: floors, selected: this.floor(), mode: 'single', searchable: true, width: '12rem' },
      { id: 'type', label: 'Type', options: types, selected: this.type(), mode: 'single', width: '12rem' },
      { id: 'group', label: 'Group', options: groups, selected: this.group(), mode: 'single', width: '13rem' },
      { id: 'connectivity', label: 'Connectivity', options: connectivity, selected: this.connectivity(), mode: 'single', width: '10rem' },
    ];
  });

  protected readonly filtered = computed(() => {
    const search = this.search().trim().toLowerCase();
    const floor = this.floor();
    const type = this.type();
    const connectivity = this.connectivity();
    const group = this.group() === 'all' ? null : new Set(this.store.groups().find((entry) => entry.id === this.group())?.deviceIds ?? []);
    return this.store.devices().filter(
      (device) =>
        (floor === 'all' || device.floorId === floor) &&
        (type === 'all' || device.type === type) &&
        (connectivity === 'all' || device.connectivity === connectivity) &&
        (!group || group.has(device.id)) &&
        (!search || `${device.name} ${device.id} ${device.vendor}`.toLowerCase().includes(search)),
    );
  });

  protected readonly visible = computed(() => this.filtered().slice(0, this.limit()));
  protected readonly activeFilters = computed(() => [this.floor(), this.type(), this.group(), this.connectivity()].filter((value) => value !== 'all').length + (this.search() ? 1 : 0));

  /** Lights and switches in the selection, which the bulk bar can switch together. */
  protected readonly pickedLights = computed(() => [...this.picked()].filter((id) => {
    const device = this.store.deviceById().get(id);
    return device?.type === 'light' || device?.type === 'switch';
  }));

  /** The latest outcome per device from commands sent in the last few seconds. */
  protected readonly outcomes = computed(() => {
    const now = this.store.now();
    const map = new Map<string, CommandOutcome>();
    for (const run of this.store.commandRuns()) {
      if (now - run.startedAt > 8000) break;
      for (const target of run.targets) if (!map.has(target.deviceId)) map.set(target.deviceId, target.outcome);
    }
    return map;
  });

  protected readonly groupCards = computed(() => {
    const byId = this.store.deviceById();
    return this.store.groups().map((group) => {
      const devices = group.deviceIds.map((id) => byId.get(id)).filter((device): device is Device => !!device);
      const lights = devices.filter((device) => device.type === 'light' || device.type === 'switch');
      const thermostats = devices.filter((device) => device.type === 'thermostat');
      const floors = new Set(devices.map((device) => device.floorId));
      return {
        group,
        total: devices.length,
        offline: devices.filter((device) => device.connectivity === 'offline').length,
        lights: lights.length,
        lightsOn: lights.filter((device) => device.state.on).length,
        thermostats: thermostats.length,
        place: floors.size === 1 ? this.store.floorLabel([...floors][0]) : `${floors.size} floors`,
      };
    });
  });

  protected readonly groupLimit = signal(12);
  protected readonly visibleGroups = computed(() => this.groupCards().slice(0, this.groupLimit()));

  protected setTab(id: string): void {
    this.tab.set(id as Tab);
  }

  protected filter(event: FilterChangeEvent): void {
    const value = event.option.id;
    if (event.id === 'floor') this.floor.set(value);
    if (event.id === 'type') this.type.set(value);
    if (event.id === 'group') this.group.set(value);
    if (event.id === 'connectivity') this.connectivity.set(value);
    this.syncUrl();
  }

  protected clear(): void {
    this.search.set('');
    this.floor.set('all');
    this.type.set('all');
    this.group.set('all');
    this.connectivity.set('all');
    this.syncUrl();
  }

  protected toggle(device: Device, on: boolean): void {
    this.store.setLights([device.id], on, `${device.name} ${on ? 'on' : 'off'}`);
  }

  protected step(device: Device, delta: number): void {
    const next = Math.max(16, Math.min(28, (device.state.setpoint ?? 22) + delta));
    this.store.setSetpoint([device.id], next, `${device.name} setpoint → ${next}°C`);
  }

  protected pick(id: string): void {
    const next = new Set(this.picked());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.picked.set(next);
  }

  protected readonly allPicked = computed(() => {
    const visible = this.visible().filter((device) => device.control);
    return visible.length > 0 && visible.every((device) => this.picked().has(device.id));
  });

  protected pickAll(): void {
    const visible = this.visible().filter((device) => device.control).map((device) => device.id);
    this.picked.set(this.allPicked() ? new Set() : new Set(visible));
  }

  protected bulk(on: boolean): void {
    const ids = this.pickedLights();
    const run = this.store.setLights(ids, on, `${ids.length} selected lights ${on ? 'on' : 'off'}`);
    if (run) this.resultsRun.set(run.id);
  }

  protected groupCommand(group: DeviceGroup, on: boolean): void {
    const byId = this.store.deviceById();
    const ids = group.deviceIds.filter((id) => {
      const type = byId.get(id)?.type;
      return type === 'light' || type === 'switch';
    });
    const run = this.store.setLights(ids, on, `${group.name} ${on ? 'on' : 'off'}`);
    if (run) this.resultsRun.set(run.id);
  }

  protected showGroupDevices(group: DeviceGroup): void {
    this.tab.set('devices');
    this.clear();
    this.group.set(group.id);
    this.syncUrl();
  }

  protected clearPicked(): void {
    this.picked.set(new Set());
  }

  protected showOffline(): void {
    this.tab.set('devices');
    this.clear();
    this.connectivity.set('offline');
    this.syncUrl();
  }

  protected removeGroup(id: string): void {
    this.store.deleteGroup(id);
    this.confirmDelete.set(null);
  }

  private syncUrl(): void {
    const value = (signal: string) => (signal === 'all' ? null : signal);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { floor: value(this.floor()), type: value(this.type()), group: value(this.group()), connectivity: value(this.connectivity()) },
      replaceUrl: true,
    });
  }
}
