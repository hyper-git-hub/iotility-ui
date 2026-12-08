import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { DateTimePicker, Dropdown, DropdownOption } from '@iotility/shared-ui';
import { TsModal } from '../../../shared/ui/modal/modal';
import { TsSegmented } from '../../../shared/ui/segmented/segmented';
import { TsIcon } from '../../../shared/ui/icon';
import { SmartBuildingStore } from '../workspace/sb-store';
import { Rule, RuleActionKind, RuleTargetKind } from '../workspace/sb.model';
import { WEEKDAYS } from './rule-schedule';
import { duration } from '../workspace/sb.format';

export interface RuleDraft {
  readonly rule: Rule | null;
  /** Room to target when creating from the Building Map. */
  readonly roomId?: string;
}

const CONDITIONS = [
  { id: 'Only rooms confirmed empty', hint: 'Lights stay on anywhere the count is above zero or not live.' },
  { id: 'Skip rooms under manual override', hint: 'An operator’s override wins until it expires.' },
  { id: 'Between 07:00 and 20:00', hint: 'Outside working hours the rule does nothing.' },
];

/** Trigger → conditions → action → target, in the order the design document describes a rule. */
@Component({
  selector: 'app-rule-editor',
  imports: [TsModal, TsSegmented, TsIcon, Dropdown, DateTimePicker],
  templateUrl: './rule-editor.html',
  styleUrl: './rule-editor.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RuleEditor {
  readonly draft = input<RuleDraft | null>(null);
  readonly closed = output<void>();
  readonly saved = output<Rule>();

  protected readonly store = inject(SmartBuildingStore);
  protected readonly weekdays = WEEKDAYS;
  protected readonly conditionOptions = CONDITIONS;

  protected readonly name = signal('');
  protected readonly triggerKind = signal<'schedule' | 'occupancy'>('schedule');
  protected readonly time = signal('14:00');
  protected readonly days = signal<ReadonlySet<number>>(new Set([0, 1, 2, 3, 4]));
  protected readonly event = signal<'arrival' | 'vacancy'>('vacancy');
  protected readonly delay = signal(60);
  protected readonly conditions = signal<ReadonlySet<string>>(new Set());
  protected readonly actionKind = signal<RuleActionKind>('lights-off');
  protected readonly setpoint = signal(22);
  protected readonly targetKind = signal<RuleTargetKind>('room');
  protected readonly targetId = signal('');
  protected readonly tried = signal(false);

  protected readonly triggerOptions = [
    { id: 'schedule', label: 'Schedule', icon: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2' },
    { id: 'occupancy', label: 'Occupancy', icon: 'M16 19v-1a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v1M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7' },
  ];
  protected readonly eventOptions = [
    { id: 'vacancy', label: 'Room becomes empty' },
    { id: 'arrival', label: 'Someone arrives' },
  ];
  protected readonly actionOptions = [
    { id: 'lights-off', label: 'Lights off' },
    { id: 'lights-on', label: 'Lights on' },
    { id: 'setpoint', label: 'Set temperature' },
  ];
  protected readonly targetKinds = [
    { id: 'room', label: 'Room' },
    { id: 'floor', label: 'Floor' },
    { id: 'group', label: 'Group' },
    { id: 'device', label: 'Device' },
  ];

  constructor() {
    effect(() => {
      const draft = this.draft();
      untracked(() => (draft ? this.load(draft) : undefined));
    });
  }

  protected readonly open = computed(() => !!this.draft());
  protected readonly editing = computed(() => !!this.draft()?.rule);

  protected readonly targetOptions = computed<DropdownOption[]>(() => {
    switch (this.targetKind()) {
      case 'room':
        return this.store
          .rooms()
          .filter((room) => room.kind !== 'corridor' && room.kind !== 'core')
          .map((room) => ({ id: room.id, label: room.name, description: this.store.floorLabel(room.floorId) }));
      case 'floor':
        return this.store.siteFloors().slice().reverse().map((floor) => ({ id: floor.id, label: floor.label }));
      case 'group':
        return this.store.groups().map((group) => ({
          id: group.id,
          label: group.name,
          description: group.automationApproved ? `${group.deviceIds.length} devices · approved` : 'Not approved for automation',
          disabled: !group.automationApproved,
        }));
      default: {
        const wanted = this.actionKind() === 'setpoint' ? ['thermostat'] : ['light', 'switch'];
        return this.store
          .devices()
          .filter((device) => wanted.includes(device.type))
          .map((device) => ({ id: device.id, label: device.name, description: this.store.locationLabel(device.floorId, device.roomId) }));
      }
    }
  });
  protected readonly targetLabel = computed(() => {
    const option = this.targetOptions().find((entry) => entry.id === this.targetId());
    if (!option) return '';
    return this.targetKind() === 'room' || this.targetKind() === 'device' ? `${option.label}, ${option.description}` : option.label;
  });

  protected readonly nameError = computed(() => (this.tried() && !this.name().trim() ? 'Name the rule so its history reads clearly.' : ''));
  protected readonly daysError = computed(() => (this.tried() && this.triggerKind() === 'schedule' && this.days().size === 0 ? 'Pick at least one day.' : ''));
  protected readonly targetError = computed(() => (this.tried() && !this.targetLabel() ? 'Choose what the rule controls.' : ''));
  protected readonly delayError = computed(() => {
    const delay = this.delay();
    return this.triggerKind() === 'occupancy' && this.event() === 'vacancy' && (!Number.isFinite(delay) || delay < 30 || delay > 3600) ? 'Use between 30 s and 60 min.' : '';
  });

  /** Occupancy lights-off always requires a confirmed-empty, live count: it isn't optional. */
  protected readonly locked = computed(() => (this.triggerKind() === 'occupancy' ? ['Count must be live', 'Timer resets when someone returns'] : []));

  protected readonly summary = computed(() => {
    const when =
      this.triggerKind() === 'schedule'
        ? `At ${this.time()} on ${this.days().size === 7 ? 'every day' : [...this.days()].sort().map((day) => WEEKDAYS[day]).join(', ') || '—'}`
        : this.event() === 'vacancy'
          ? `When a room has been empty for ${duration(this.delay())}`
          : 'When someone arrives';
    const what = this.actionKind() === 'setpoint' ? `set thermostats to ${this.setpoint()}°C` : `switch lights ${this.actionKind() === 'lights-on' ? 'on' : 'off'}`;
    return `${when}, ${what} in ${this.targetLabel() || '…'} (${this.store.site().zoneLabel}).`;
  });

  private load(draft: RuleDraft): void {
    const rule = draft.rule;
    this.tried.set(false);
    if (rule) {
      this.name.set(rule.name);
      this.triggerKind.set(rule.trigger.kind);
      if (rule.trigger.kind === 'schedule') {
        this.time.set(rule.trigger.time);
        this.days.set(new Set(rule.trigger.days));
      } else {
        this.event.set(rule.trigger.event);
        this.delay.set(rule.trigger.delaySec || this.store.siteConfig().vacancyDefaultSec);
      }
      this.conditions.set(new Set(rule.conditions.filter((condition) => CONDITIONS.some((option) => option.id === condition))));
      this.actionKind.set(rule.action.kind);
      this.setpoint.set(rule.action.value ?? 22);
      this.targetKind.set(rule.target.kind);
      this.targetId.set(rule.target.id);
      return;
    }
    const room = draft.roomId ? this.store.roomById().get(draft.roomId) : undefined;
    this.name.set(room ? `Vacancy shut-off — ${room.name}` : '');
    this.triggerKind.set(room ? 'occupancy' : 'schedule');
    this.time.set('14:00');
    this.days.set(new Set([0, 1, 2, 3, 4]));
    this.event.set('vacancy');
    this.delay.set(this.store.siteConfig().vacancyDefaultSec);
    this.conditions.set(new Set(['Only rooms confirmed empty', 'Skip rooms under manual override']));
    this.actionKind.set('lights-off');
    this.setpoint.set(22);
    this.targetKind.set('room');
    this.targetId.set(room?.id ?? '');
  }

  protected setTrigger(id: string): void {
    this.triggerKind.set(id as 'schedule' | 'occupancy');
    if (id === 'occupancy' && this.actionKind() === 'setpoint') this.actionKind.set('lights-off');
  }
  protected setEvent(id: string): void {
    this.event.set(id as 'arrival' | 'vacancy');
    this.actionKind.set(id === 'arrival' ? 'lights-on' : 'lights-off');
  }
  protected setAction(id: string): void {
    this.actionKind.set(id as RuleActionKind);
    if (this.targetKind() === 'device') this.targetId.set('');
  }
  protected setTargetKind(id: string): void {
    this.targetKind.set(id as RuleTargetKind);
    this.targetId.set('');
  }
  protected toggleDay(day: number): void {
    const next = new Set(this.days());
    if (next.has(day)) next.delete(day);
    else next.add(day);
    this.days.set(next);
  }
  protected toggleCondition(id: string): void {
    const next = new Set(this.conditions());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.conditions.set(next);
  }
  protected stepDelay(delta: number): void {
    this.delay.set(Math.max(30, Math.min(3600, (Number(this.delay()) || 60) + delta)));
  }
  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected save(): void {
    this.tried.set(true);
    if (this.nameError() || this.daysError() || this.targetError() || this.delayError()) return;
    const existing = this.draft()?.rule;
    const rule: Rule = {
      id: existing?.id ?? `${this.store.buildingSlug()}:rule:${Date.now()}`,
      name: this.name().trim(),
      buildingSlug: this.store.buildingSlug(),
      enabled: existing?.enabled ?? true,
      trigger:
        this.triggerKind() === 'schedule'
          ? { kind: 'schedule', time: this.time(), days: [...this.days()].sort() }
          : { kind: 'occupancy', event: this.event(), delaySec: this.event() === 'vacancy' ? Number(this.delay()) : 0 },
      conditions: [...this.locked(), ...this.conditions()],
      action: this.actionKind() === 'setpoint' ? { kind: 'setpoint', value: this.setpoint() } : { kind: this.actionKind() },
      target: { kind: this.targetKind(), id: this.targetId(), label: this.targetLabel() },
      createdBy: existing?.createdBy ?? this.store.userName,
      updatedAt: Date.now(),
    };
    this.store.saveRule(rule);
    this.saved.emit(rule);
  }
}
