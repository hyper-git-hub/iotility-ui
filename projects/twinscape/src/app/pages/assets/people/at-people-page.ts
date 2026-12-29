import { AnimationCallbackEvent, ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { Decode, Drawer, Modal, Segmented, Switch, Toaster, collapseLeave } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { StackPerson, TsAvatarStack } from '../../../shared/ui/avatar-stack/ts-avatar-stack';
import { AtPageHeader } from '../workspace/at-page-header';
import { BadgeEditor } from './badge-editor';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { AtPrivacy } from '../workspace/at-privacy';
import { Person, PersonVisit } from '../workspace/at.model';
import { CONNECTIVITY, TECH, ago, clock, grouped, hoursLabel, stamp } from '../workspace/at.format';

type RoleFilter = 'all' | 'patient' | 'staff';

/**
 * People at every facility: hospital patients on wristbands, and staff on passive RFID badges read at
 * doorway readers. Anyone with an alert shows first; a staff member's drawer has today's moves.
 * Names and contact details stay hidden until "Show names" is on (`AtPrivacy`, shared with the map).
 */
@Component({
  selector: 'app-at-people-page',
  imports: [Decode, Drawer, Modal, Segmented, Switch, TsIcon, TsAvatarStack, AtPageHeader, BadgeEditor],
  templateUrl: './at-people-page.html',
  styleUrls: ['../workspace/at-shared.css', '../workspace/asset-drawer.css', '../workspace/asset-dialog.css', './at-people-page.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtPeoplePage {
  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);
  protected readonly privacy = inject(AtPrivacy);
  private readonly router = inject(Router);
  private readonly toast = inject(Toaster);
  protected readonly issuing = signal(false);
  protected readonly returning = signal<Person | null>(null);
  private readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly ago = ago;
  protected readonly connectivity = CONNECTIVITY;
  protected readonly tech = TECH;
  protected readonly grouped = grouped;

  protected readonly hospital = computed(() => this.store.kind() === 'hospital');
  protected readonly role = signal<RoleFilter>('all');
  protected readonly openId = signal<string | null>(null);
  protected readonly roleOptions = [
    { id: 'all', label: 'Everyone' },
    { id: 'patient', label: 'Patients' },
    { id: 'staff', label: 'Staff' },
  ];

  constructor() {
    effect(() => {
      const id = this.query().get('person');
      untracked(() => this.openId.set(id));
    });
  }

  /** People with an open alert, keyed by person id. */
  private readonly alerting = computed(() => new Map(this.store.openAlerts().flatMap((alert) => (alert.personId ? [[alert.personId, alert] as const] : []))));

  protected readonly rows = computed(() =>
    this.store
      .people()
      .filter((person) => !this.hospital() || this.role() === 'all' || person.role === this.role())
      .slice()
      .sort((a, b) => Number(this.alerting().has(b.id)) - Number(this.alerting().has(a.id)) || a.name.localeCompare(b.name)),
  );

  protected readonly figures = computed(() => {
    const people = this.store.people();
    return {
      patients: people.filter((person) => person.role === 'patient').length,
      staff: people.filter((person) => person.role === 'staff').length,
      outside: people.filter((person) => this.outside(person)).length,
      offline: people.filter((person) => this.store.connectivity(person) === 'offline').length,
      restricted: this.store.openAlerts().filter((alert) => alert.personId && alert.ruleId).length,
    };
  });

  protected readonly person = computed(() => this.store.people().find((item) => item.id === this.openId()));
  protected readonly visits = computed(() => (this.openId() ? this.store.visitsFor(this.openId()!) : []));
  protected readonly personAlert = computed(() => (this.openId() ? this.alerting().get(this.openId()!) : undefined));

  protected outside(person: Person): boolean {
    return !!person.allowedZoneIds && !person.allowedZoneIds.includes(person.zoneId);
  }

  protected hasAlert(person: Person): boolean {
    return this.alerting().has(person.id);
  }

  /** A patient's safe area, or the zones a member of staff works between. */
  protected zonesOf(person: Person): string {
    const ids = person.allowedZoneIds ?? person.rounds;
    return ids?.map((id) => this.store.zoneName(id)).join(', ') ?? 'Anywhere';
  }

  protected stampOf(at: number): string {
    return stamp(at, this.store.facility().timeZone);
  }

  /** Staff on shift as faces beside the count; anonymous until names are shown. */
  protected readonly staffStack = computed<StackPerson[]>(() =>
    this.store
      .people()
      .filter((person) => person.role === 'staff')
      .map((person) => ({ id: person.id, label: this.privacy.personLabel(person), anonymous: !this.privacy.showNames() })),
  );

  /** The person whose badge was just returned: their row folds away. */
  private returnedId: string | null = null;

  protected leaveRow(event: AnimationCallbackEvent, id: string): void {
    if (id === this.returnedId) collapseLeave(event);
    else event.animationComplete();
  }

  /** The person as the privacy setting allows: their name, or role and badge. */
  protected label(person: Person): string {
    return this.privacy.personLabel(person);
  }

  /** Where a badge was read: the doorway reader of that zone (badges are read at doorways, whatever the zone's tracking reader is). */
  protected readerName(id: string): string {
    const reader = this.store.readers().find((item) => item.id === id);
    return reader ? `Doorway reader · ${this.store.zoneName(reader.zoneId)}` : 'Doorway reader';
  }

  protected time(at: number): string {
    return clock(at, this.store.facility().timeZone);
  }

  protected stay(visit: PersonVisit): string {
    return hoursLabel((visit.leftAt ?? this.store.now()) - visit.enteredAt);
  }

  protected setRole(value: string): void {
    this.role.set(value as RoleFilter);
  }

  protected onIssued(person: Person): void {
    this.issuing.set(false);
    this.toast.success('Badge issued', this.privacy.showNames() ? `${person.name} · ${person.tagId}` : this.privacy.personLabel(person));
    this.open(person.id);
  }

  protected returnBadge(): void {
    const person = this.returning();
    if (!person) return;
    this.returnedId = person.id;
    this.store.removeBadge(person.id);
    this.returning.set(null);
    this.open(null);
    this.toast.success('Badge returned', this.privacy.personLabel(person));
  }

  protected open(id: string | null): void {
    this.openId.set(id);
    void this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { person: id } });
  }
}
