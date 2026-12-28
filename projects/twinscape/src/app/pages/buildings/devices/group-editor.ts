import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { TsIcon } from '../../../shared/ui/icon';
import { SmartBuildingStore } from '../workspace/sb-store';
import { DeviceGroup } from '../workspace/sb.model';
import { deviceTypeLabel } from '../workspace/sb.seed';
import { Modal, Switch } from '@iotility/shared-ui';
import { TsSelect } from '../../../shared/ui/select/select';

/** Create or edit a named group of controllable devices; admins decide if automation may use it. */
@Component({
  selector: 'app-group-editor',
  imports: [Modal, Switch, TsIcon, TsSelect],
  templateUrl: './group-editor.html',
  styleUrl: './group-editor.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GroupEditor {
  /** `undefined` closed, `null` new group, otherwise the group to edit. */
  readonly group = input<DeviceGroup | null | undefined>(undefined);
  readonly closed = output<void>();

  protected readonly store = inject(SmartBuildingStore);
  protected readonly typeLabel = deviceTypeLabel;

  protected readonly name = signal('');
  protected readonly description = signal('');
  protected readonly approved = signal(false);
  protected readonly chosen = signal<ReadonlySet<string>>(new Set());
  protected readonly query = signal('');
  protected readonly floorFilter = signal<string>('');
  protected readonly floorOptions = computed(() => [{ id: '', label: 'All floors' }, ...this.store.siteFloors().map((floor) => ({ id: floor.id, label: floor.label }))]);
  protected readonly tried = signal(false);

  constructor() {
    effect(() => {
      const group = this.group();
      untracked(() => {
        if (group === undefined) return;
        this.name.set(group?.name ?? '');
        this.description.set(group?.description ?? '');
        this.approved.set(group?.automationApproved ?? false);
        this.chosen.set(new Set(group?.deviceIds ?? []));
        this.query.set('');
        this.floorFilter.set(this.store.floorId());
        this.tried.set(false);
      });
    });
  }

  protected readonly open = computed(() => this.group() !== undefined);
  protected readonly editing = computed(() => !!this.group());

  /** Only devices that take commands can belong to a command group. */
  protected readonly candidates = computed(() => {
    const query = this.query().trim().toLowerCase();
    const floor = this.floorFilter();
    return this.store
      .devices()
      .filter((device) => device.control !== null)
      .filter((device) => !floor || device.floorId === floor)
      .filter((device) => !query || `${device.name} ${device.id}`.toLowerCase().includes(query));
  });

  protected readonly pickLimit = signal(60);
  protected readonly shownCandidates = computed(() => this.candidates().slice(0, this.pickLimit()));

  protected setQuery(query: string): void {
    this.query.set(query);
    this.pickLimit.set(60);
  }

  protected setFloor(floor: string): void {
    this.floorFilter.set(floor);
    this.pickLimit.set(60);
  }

  protected readonly nameError = computed(() => (this.tried() && !this.name().trim() ? 'Give the group a name operators will recognise.' : ''));
  protected readonly devicesError = computed(() => (this.tried() && this.chosen().size === 0 ? 'Choose at least one device.' : ''));

  protected toggle(id: string): void {
    const next = new Set(this.chosen());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.chosen.set(next);
  }

  protected toggleAllVisible(): void {
    const visible = this.candidates().map((device) => device.id);
    const next = new Set(this.chosen());
    const all = visible.every((id) => next.has(id));
    visible.forEach((id) => (all ? next.delete(id) : next.add(id)));
    this.chosen.set(next);
  }

  protected readonly allVisibleChosen = computed(() => {
    const visible = this.candidates();
    return visible.length > 0 && visible.every((device) => this.chosen().has(device.id));
  });

  protected save(): void {
    this.tried.set(true);
    if (this.nameError() || this.devicesError()) return;
    const existing = this.group();
    this.store.saveGroup({
      id: existing?.id ?? `${this.store.scopeSlug()}:grp:${Date.now()}`,
      name: this.name().trim(),
      description: this.description().trim(),
      buildingSlug: this.store.scopeSlug(),
      deviceIds: [...this.chosen()],
      automationApproved: this.store.isAdmin() ? this.approved() : (existing?.automationApproved ?? false),
    });
    this.closed.emit();
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
}
