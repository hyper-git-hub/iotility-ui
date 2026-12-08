import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Dropdown, DropdownOption, Tooltip } from '@iotility/shared-ui';
import { TsPageHeader } from '../../../shared/ui/page-header/page-header';
import { TsSegmented } from '../../../shared/ui/segmented/segmented';
import { TsSwitch } from '../../../shared/ui/switch/switch';
import { TsIcon } from '../../../shared/ui/icon';
import { ListFoot } from '../../../shared/ui/list-foot/list-foot';
import { Toaster } from '../../../shared/ui/toast/toaster';
import { SmartBuildingStore } from '../workspace/sb-store';
import { WorkspaceLinks } from '../workspace/sb-links';
import { Rule } from '../workspace/sb.model';
import { RUN_LABEL, ago, stamp, until } from '../workspace/sb.format';
import { RuleDraft, RuleEditor } from './rule-editor';
import { actionText, nextRunLabel, triggerText } from './rule-schedule';

type Tab = 'rules' | 'overrides' | 'history';

/**
 * Automations & Schedules: rules made of a trigger, optional conditions and an action on a room,
 * floor, device or approved group, shown with their enabled state, next run in the building's time
 * zone and last result. Manual overrides with their expiry and every run's outcome sit beside them.
 */
@Component({
  selector: 'app-automations-page',
  imports: [RouterLink, Dropdown, Tooltip, TsPageHeader, TsSegmented, TsSwitch, TsIcon, ListFoot, RuleEditor],
  templateUrl: './automations-page.html',
  styleUrl: './automations-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AutomationsPage {
  protected readonly store = inject(SmartBuildingStore);
  protected readonly links = inject(WorkspaceLinks);
  private readonly toast = inject(Toaster);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly runLabel = RUN_LABEL;
  protected readonly ago = ago;
  protected readonly until = until;
  protected readonly triggerText = triggerText;
  protected readonly actionText = actionText;

  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly tab = signal<Tab>('rules');
  protected readonly draft = signal<RuleDraft | null>(null);
  protected readonly roomFilter = signal<string | null>(null);
  protected readonly historyRule = signal<string | null>(null);
  protected readonly flash = signal<string | null>(null);
  protected readonly confirmDelete = signal<string | null>(null);
  protected readonly ruleLimit = signal(20);
  protected readonly overrideLimit = signal(20);
  protected readonly historyLimit = signal(50);

  constructor() {
    effect(() => {
      const params = this.query();
      untracked(() => {
        const roomId = params.get('room');
        const room = roomId ? this.store.roomById().get(roomId) : undefined;
        this.roomFilter.set(room ? room.id : null);
        if (params.get('tab') === 'history') this.tab.set('history');
        if (room && params.get('new') === '1') {
          if (!this.store.canControl()) {
            this.toast.danger('Viewers can’t create rules', 'Ask an administrator for operator access.');
          } else {
            this.draft.set({ rule: null, roomId: room.id });
          }
        }
      });
    });
  }

  protected readonly tabs = computed(() => [
    { id: 'rules', label: `Rules · ${this.store.rules().length}` },
    { id: 'overrides', label: `Overrides · ${this.store.overrides().length}` },
    { id: 'history', label: 'Execution history' },
  ]);

  protected readonly roomName = computed(() => {
    const id = this.roomFilter();
    const room = id ? this.store.roomById().get(id) : undefined;
    return room ? `${room.name}, ${this.store.floorLabel(room.floorId)}` : '';
  });

  protected readonly rows = computed(() => {
    const now = this.store.now();
    const tz = this.store.site().timeZone;
    const room = this.roomFilter();
    const lastRun = new Map<string, ReturnType<SmartBuildingStore['ruleRuns']>[number]>();
    for (const run of this.store.ruleRuns()) if (!lastRun.has(run.ruleId)) lastRun.set(run.ruleId, run);
    const groups = new Map(this.store.groups().map((group) => [group.id, group]));
    return this.store
      .rules()
      .filter((rule) => !room || this.store.ruleCovers(rule.target, room))
      .map((rule) => ({
        rule,
        next: nextRunLabel(rule, now, tz),
        last: lastRun.get(rule.id),
        blocked: rule.target.kind === 'group' && groups.get(rule.target.id)?.automationApproved === false,
      }));
  });

  protected readonly visibleRows = computed(() => this.rows().slice(0, this.ruleLimit()));

  private readonly historyRuns = computed(() => {
    const filter = this.historyRule();
    return this.store
      .ruleRuns()
      .filter((run) => !filter || run.ruleId === filter);
  });
  protected readonly historyTotal = computed(() => this.historyRuns().length);
  protected readonly history = computed(() => {
    const names = new Map(this.store.rules().map((rule) => [rule.id, rule.name]));
    const tz = this.store.site().timeZone;
    return this.historyRuns()
      .slice(0, this.historyLimit())
      .map((run) => ({ ...run, rule: names.get(run.ruleId) ?? 'Deleted rule', when: stamp(run.at, tz) }));
  });
  protected readonly historyName = computed(() => this.store.rules().find((rule) => rule.id === this.historyRule())?.name ?? '');

  protected menu(rule: Rule): DropdownOption[] {
    const options: DropdownOption[] = [
      { id: 'run', label: 'Run now', disabled: !rule.enabled || !this.store.canControl() || rule.trigger.kind === 'occupancy' },
      { id: 'edit', label: 'Edit', icon: 'edit', disabled: !this.store.canControl() },
      { id: 'history', label: 'View history', icon: 'view' },
    ];
    if (this.store.canControl()) options.push({ id: 'delete', label: 'Delete', icon: 'delete' });
    return options;
  }

  protected onMenu(rule: Rule, option: DropdownOption): void {
    switch (option.id) {
      case 'run':
        this.store.runRuleNow(rule.id);
        this.toast.info('Rule ran', `${rule.name} — see the result in its history.`);
        break;
      case 'edit':
        this.draft.set({ rule });
        break;
      case 'history':
        this.showHistory(rule.id);
        break;
      case 'delete':
        this.confirmDelete.set(rule.id);
        break;
    }
  }

  protected toggle(rule: Rule, enabled: boolean): void {
    if (!this.store.canControl()) return;
    this.store.toggleRule(rule.id, enabled);
  }

  protected remove(id: string): void {
    const rule = this.store.rules().find((entry) => entry.id === id);
    this.store.deleteRule(id);
    this.confirmDelete.set(null);
    if (rule) this.toast.info('Rule deleted', rule.name);
  }

  protected newRule(): void {
    this.draft.set({ rule: null, roomId: this.roomFilter() ?? undefined });
  }

  protected onSaved(rule: Rule): void {
    const created = this.draft()?.rule === null;
    this.draft.set(null);
    this.tab.set('rules');
    this.flash.set(rule.id);
    setTimeout(() => this.flash.set(null), 2400);
    this.toast.success(created ? 'Rule created' : 'Rule saved', `${rule.name} · next: ${nextRunLabel(rule, Date.now(), this.store.site().timeZone)}`);
    this.clearNewFlag();
  }

  protected closeEditor(): void {
    this.draft.set(null);
    this.clearNewFlag();
  }

  protected showHistory(ruleId: string | null): void {
    this.historyRule.set(ruleId);
    this.historyLimit.set(50);
    this.tab.set('history');
  }

  protected setTab(id: string): void {
    this.tab.set(id as Tab);
  }

  protected clearRoom(): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
  }

  protected overrideRoom(roomId: string | null): string {
    return roomId ? this.store.locationLabel(this.store.roomById().get(roomId)?.floorId ?? '', roomId) : '';
  }

  protected overrideProgress(setAt: number, expiresAt: number): number {
    return Math.max(0, Math.min(1, (expiresAt - this.store.now()) / Math.max(1, expiresAt - setAt)));
  }

  private clearNewFlag(): void {
    if (this.query().get('new')) void this.router.navigate([], { relativeTo: this.route, queryParams: { new: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }
}
