import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { DateTimePicker, Dropdown, DropdownOption, Segmented, Switch, Toaster } from '@iotility/shared-ui';
import { TsPageHeader } from '../../../shared/ui/page-header/page-header';
import { TsIcon } from '../../../shared/ui/icon';
import { ListFoot } from '../../../shared/ui/list-foot/list-foot';
import { SiteConfig, SmartBuildingStore } from '../workspace/sb-store';
import { AlertSeverity, AuditCategory, NotificationPrefs, PortalUser, Role } from '../workspace/sb.model';
import { ROLE_LABEL, SEVERITY_LABEL, ago, stamp } from '../workspace/sb.format';
import { InviteUser } from './invite-user';
import { TsResetDemo } from '../../../shared/ui/reset-demo/reset-demo';
import { pdfPending } from '../../../shared/export/pdf-pending';

type Tab = 'users' | 'notifications' | 'site' | 'audit';

const PERMISSIONS: { label: string; admin: boolean; operator: boolean; viewer: boolean }[] = [
  { label: 'See rooms, devices, readings and alerts', admin: true, operator: true, viewer: true },
  { label: 'Control permitted lights, switches and thermostats', admin: true, operator: true, viewer: false },
  { label: 'Acknowledge, assign and resolve alerts', admin: true, operator: true, viewer: false },
  { label: 'Create and edit automation rules and overrides', admin: true, operator: true, viewer: false },
  { label: 'Manage users, location access and devices', admin: true, operator: false, viewer: false },
  { label: 'Change thresholds and shared site settings', admin: true, operator: false, viewer: false },
];

/**
 * Users & Settings: administrators manage people, their role and location access, devices and the
 * site's shared settings; everyone sets their own notifications; the audit log records commands,
 * rule edits, alert actions and permission changes.
 */
@Component({
  selector: 'app-settings-page',
  imports: [NgTemplateOutlet, Dropdown, DateTimePicker, TsPageHeader, Segmented, Switch, TsIcon, ListFoot, InviteUser, TsResetDemo],
  templateUrl: './settings-page.html',
  styleUrl: './settings-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsPage {
  protected readonly store = inject(SmartBuildingStore);
  private readonly toast = inject(Toaster);
  private readonly route = inject(ActivatedRoute);
  protected readonly roleLabel = ROLE_LABEL;
  protected readonly severityLabel = SEVERITY_LABEL;
  protected readonly permissions = PERMISSIONS;
  protected readonly ago = ago;

  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly tab = signal<Tab>('users');
  protected readonly inviteOpen = signal(false);
  protected readonly confirmRemove = signal<string | null>(null);
  protected readonly auditCategory = signal<'all' | AuditCategory>('all');
  protected readonly auditLimit = signal(50);
  protected readonly userQuery = signal('');
  protected readonly userLimit = signal(25);

  protected readonly filteredUsers = computed(() => {
    const query = this.userQuery().trim().toLowerCase();
    const users = this.store.users();
    return query ? users.filter((user) => `${user.name} ${user.email}`.toLowerCase().includes(query)) : users;
  });
  protected readonly visibleUsers = computed(() => this.filteredUsers().slice(0, this.userLimit()));
  private readonly auditRows = computed(() => {
    const category = this.auditCategory();
    return this.store.audit().filter((entry) => category === 'all' || entry.category === category);
  });
  protected readonly auditTotal = computed(() => this.auditRows().length);

  protected readonly prefs = signal<NotificationPrefs>(this.store.prefs());
  protected readonly site = signal<SiteConfig>(this.store.siteConfig());

  constructor() {
    effect(() => {
      const tab = this.query().get('tab') as Tab | null;
      untracked(() => tab && this.tab.set(tab));
    });
  }

  protected readonly tabs = [
    { id: 'users', label: 'People' },
    { id: 'notifications', label: 'Notifications' },
    { id: 'site', label: 'Site' },
    { id: 'audit', label: 'Audit log' },
  ];
  protected readonly roleOptions: DropdownOption[] = (['admin', 'operator', 'viewer'] as Role[]).map((id) => ({ id, label: ROLE_LABEL[id] }));
  protected readonly siteOptions = computed<DropdownOption[]>(() => this.store.sites().map((site) => ({ id: site.slug, label: site.name })));
  protected readonly severityOptions = (['low', 'medium', 'high', 'critical'] as AlertSeverity[]).map((id) => ({ id, label: SEVERITY_LABEL[id] + (id === 'critical' ? ' only' : '+') }));
  protected readonly digestOptions = [
    { id: 'off', label: 'Off' },
    { id: 'daily', label: 'Daily' },
    { id: 'weekly', label: 'Weekly' },
  ];
  protected readonly auditOptions = [
    { id: 'all', label: 'All' },
    { id: 'command', label: 'Commands' },
    { id: 'rule', label: 'Rules' },
    { id: 'alert', label: 'Alerts' },
    { id: 'permission', label: 'Permissions' },
    { id: 'settings', label: 'Settings' },
    { id: 'tenancy', label: 'Tenancy' },
  ];

  protected readonly prefsDirty = computed(() => JSON.stringify(this.prefs()) !== JSON.stringify(this.store.prefs()));
  protected readonly siteDirty = computed(() => JSON.stringify(this.site()) !== JSON.stringify(this.store.siteConfig()));
  protected readonly siteErrors = computed(() => {
    const site = this.site();
    return {
      freshness: site.freshnessMin < 1 || site.freshnessMin > 60 ? 'Between 1 and 60 minutes.' : '',
      vacancy: site.vacancyDefaultSec < 30 || site.vacancyDefaultSec > 3600 ? 'Between 30 s and 60 min.' : '',
    };
  });

  protected readonly audit = computed(() => {
    const category = this.auditCategory();
    const tz = this.store.site().timeZone;
    return this.store
      .audit()
      .filter((entry) => category === 'all' || entry.category === category)
      .slice(0, this.auditLimit())
      .map((entry) => ({ ...entry, when: stamp(entry.at, tz) }));
  });

  protected locationLabel(user: PortalUser): string {
    if (user.locations.includes('all')) return 'All buildings';
    return user.locations.map((slug) => this.store.sites().find((site) => site.slug === slug)?.short ?? slug).join(', ') || 'None';
  }
  /** First and last name initials, skipping suffixes (III, Jr.); one-word names give two letters. */
  protected initials(name: string): string {
    const words = name.trim().split(/\s+/).filter((word) => !/^(jr\.?|sr\.?|[ivx]+)$/i.test(word));
    const first = (word: string) => [...word][0] ?? '';
    if (words.length === 0) return '?';
    if (words.length === 1) return [...words[0]].slice(0, 2).join('').toUpperCase();
    return (first(words[0]) + first(words[words.length - 1])).toUpperCase();
  }

  protected roleName(role: Role): string {
    return ROLE_LABEL[role];
  }

  protected findUser(query: string): void {
    this.userQuery.set(query);
    this.userLimit.set(25);
  }

  protected setAuditCategory(category: 'all' | AuditCategory): void {
    this.auditCategory.set(category);
    this.auditLimit.set(50);
  }

  protected setTab(id: string): void {
    this.tab.set(id as Tab);
  }
  protected changeRole(user: PortalUser, option: DropdownOption): void {
    this.store.changeUserRole(user.id, option.id as Role);
    this.toast.success('Role updated', `${user.name} is now ${ROLE_LABEL[option.id as Role].toLowerCase()}.`);
  }
  protected changeLocations(user: PortalUser, selected: string[]): void {
    if (!selected.length) {
      this.toast.warning('Keep at least one building', `${user.name} needs access to a location.`);
      return;
    }
    this.store.setUserLocations(user.id, selected);
  }
  protected remove(user: PortalUser): void {
    this.store.removeUser(user.id);
    this.confirmRemove.set(null);
    this.toast.info('Access removed', user.name);
  }

  protected patchPrefs(change: Partial<NotificationPrefs>): void {
    this.prefs.update((prefs) => ({ ...prefs, ...change }));
  }
  protected savePrefs(): void {
    if (!this.prefs().email && !this.prefs().sms && !this.prefs().push) {
      this.toast.warning('No channels on', 'You won’t be notified about alerts at all.');
    }
    this.store.savePrefs(this.prefs());
    this.toast.success('Notification preferences saved');
  }
  protected patchSite(change: Partial<SiteConfig>): void {
    this.site.update((site) => ({ ...site, ...change }));
  }
  protected toggleZone(floorId: string): void {
    const zones = this.site().excludedFloors;
    this.patchSite({ excludedFloors: zones.includes(floorId) ? zones.filter((zone) => zone !== floorId) : [...zones, floorId] });
  }
  protected saveSite(): void {
    if (this.siteErrors().freshness || this.siteErrors().vacancy) return;
    this.store.saveSiteConfig(this.site());
    this.toast.success('Site settings saved', this.store.site().name);
  }
  protected number(event: Event): number {
    return Number((event.target as HTMLInputElement).value);
  }

  protected exportAudit(): void {
    const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const rows = this.audit().map((entry) => [entry.when, entry.actor, ROLE_LABEL[entry.role], entry.category, entry.action, entry.target, entry.outcome ?? ''].map(escape).join(','));
    const csv = ['When,Actor,Role,Category,Action,Target,Outcome', ...rows].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${this.store.site().slug}-audit-log.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** PDF export waits on the backend. */
  protected exportPdf(): void {
    pdfPending(this.toast);
  }
}
