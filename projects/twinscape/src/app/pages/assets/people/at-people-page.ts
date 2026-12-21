import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { Drawer, Segmented } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { Person } from '../workspace/at.model';
import { ago, grouped } from '../workspace/at.format';

type RoleFilter = 'all' | 'patient' | 'staff';

/**
 * People (hospitals): patient wristbands and staff badges. A patient outside their safe area or in a
 * restricted one shows first; the drawer has the contact and the zones they may be in.
 */
@Component({
  selector: 'app-at-people-page',
  imports: [Drawer, Segmented, TsIcon, AtPageHeader],
  templateUrl: './at-people-page.html',
  styleUrls: ['../workspace/at-shared.css', '../workspace/asset-drawer.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtPeoplePage {
  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly ago = ago;
  protected readonly grouped = grouped;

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
      .filter((person) => this.role() === 'all' || person.role === this.role())
      .slice()
      .sort((a, b) => Number(this.alerting().has(b.id)) - Number(this.alerting().has(a.id)) || a.name.localeCompare(b.name)),
  );

  protected readonly figures = computed(() => {
    const people = this.store.people();
    return {
      patients: people.filter((person) => person.role === 'patient').length,
      staff: people.filter((person) => person.role === 'staff').length,
      outside: people.filter((person) => this.outside(person)).length,
      lowBand: people.filter((person) => person.battery <= this.store.thresholds().batteryLowPct).length,
    };
  });

  protected readonly person = computed(() => this.store.people().find((item) => item.id === this.openId()));
  protected readonly personAlert = computed(() => (this.openId() ? this.alerting().get(this.openId()!) : undefined));

  protected outside(person: Person): boolean {
    return !!person.allowedZoneIds && !person.allowedZoneIds.includes(person.zoneId);
  }

  protected hasAlert(person: Person): boolean {
    return this.alerting().has(person.id);
  }

  protected allowed(person: Person): string {
    return person.allowedZoneIds?.map((id) => this.store.zoneName(id)).join(', ') ?? 'Anywhere';
  }

  protected setRole(value: string): void {
    this.role.set(value as RoleFilter);
  }

  protected open(id: string | null): void {
    this.openId.set(id);
    void this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: { person: id } });
  }
}
