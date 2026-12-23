import { Component, computed, effect, inject, input, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { Breadcrumb, Dropdown, DropdownOption, PageHeader, Segmented } from '@iotility/shared-ui';
import { SmartBuildingStore } from '../../../pages/buildings/workspace/sb-store';
import { campusGroups } from '../../../pages/buildings/workspace/sb.campus';
import { PeriodId, Role } from '../../../pages/buildings/workspace/sb.model';
import { PERIODS } from '../../../pages/buildings/workspace/sb.utilities';
import { ROLE_LABEL, clock, count } from '../../../pages/buildings/workspace/sb.format';

/**
 * The shared page header (ui-page-header, bar variant) with the Buildings workspace around it: the
 * breadcrumb runs through the portfolio, the site and the building; under the title sits the context the
 * page is filtered by — site, building (when the site has several), floor and reporting period — plus the building's local time and the demo
 * role (so the viewer/operator acceptance checks can be tried). The context lives in the store, so
 * it follows the operator from page to page.
 */
/** The building picker's entry for the whole campus. */
const WHOLE_SITE = 'whole-site';

@Component({
  selector: 'ts-page-header',
  imports: [Dropdown, PageHeader, Segmented],
  templateUrl: './page-header.html',
  styleUrl: './page-header.css',
})
export class TsPageHeader {
  readonly title = input.required<string>();
  readonly subtitle = input('');
  readonly showFloor = input(false);
  readonly showPeriod = input(false);
  /** Periods the page supports; live-only pages hide the control. */
  readonly periods = input<readonly PeriodId[]>(['today', '7d', '30d', '12m']);
  /**
   * What the page can show of a campus besides one building: 'campus' (map, editor) shows it whole and
   * opens on it; 'grounds' lists what stands outside the buildings. Other pages show one building.
   */
  readonly wholeSiteOption = input<'campus' | 'grounds' | null>(null);

  protected readonly store = inject(SmartBuildingStore);
  protected readonly wholeSiteId = WHOLE_SITE;
  private readonly router = inject(Router);

  /** Top-level locations: standalone buildings, and each campus as one entry. */
  protected readonly groups = computed(() => campusGroups(this.store.sites()));
  /** The location the current building belongs to. */
  protected readonly group = computed(() => this.groups().find((group) => group.members.includes(this.store.buildingSlug())) ?? this.groups()[0]);
  protected readonly siteOptions = computed<DropdownOption[]>(() =>
    this.groups().map((group) => {
      if (!group.parent) {
        const site = this.siteBySlug().get(group.id);
        return { id: group.id, label: group.name, description: site ? `${count(site.floors + 1, 'floor')} · ${site.zoneLabel}` : undefined };
      }
      return { id: group.id, label: group.name, description: `Campus · ${count(group.members.length, 'building')}` };
    }),
  );
  /** Buildings inside the current location; offered only when there is more than one. */
  protected readonly buildingOptions = computed<DropdownOption[]>(() => {
    const buildings = this.group().members.flatMap((slug) => {
      const site = this.siteBySlug().get(slug);
      return site ? [{ id: slug, label: site.short, description: count(site.floors + 1, 'floor') }] : [];
    });
    const whole =
      this.wholeSiteOption() === 'grounds'
        ? { id: WHOLE_SITE, label: 'Campus grounds', description: 'Outside the buildings' }
        : { id: WHOLE_SITE, label: 'Whole campus', description: count(buildings.length, 'building') };
    return this.wholeSiteOption() && buildings.length > 1 ? [whole, ...buildings] : buildings;
  });
  /** The whole campus is shown: only where the page offers it. */
  protected readonly wholeSite = computed(() => this.wholeSiteOption() && this.store.wholeSite() && !!this.group().parent);
  private readonly siteBySlug = computed(() => new Map(this.store.sites().map((site) => [site.slug, site])));
  protected readonly floorOptions = computed<DropdownOption[]>(() =>
    this.store
      .siteFloors()
      .slice()
      .reverse()
      .map((floor) => ({ id: floor.id, label: floor.label })),
  );
  protected readonly periodOptions = computed(() => PERIODS.filter((period) => this.periods().includes(period.id)).map((period) => ({ id: period.id, label: period.label })));
  protected readonly roleOptions: DropdownOption[] = (['admin', 'operator', 'viewer'] as Role[]).map((role) => ({
    id: role,
    label: ROLE_LABEL[role],
    description: role === 'admin' ? 'Everything, including users' : role === 'operator' ? 'Control devices, rules and alerts' : 'Read-only for assigned locations',
  }));
  protected readonly crumbs = computed<Breadcrumb[]>(() => [
    { label: 'Buildings', link: this.router.url.startsWith('/twinscape') ? '/twinscape/vertical/buildings' : '/vertical/buildings' },
    ...(this.group().parent ? [{ label: this.group().name }] : []),
    ...(this.wholeSite() ? [] : [{ label: this.store.site().short }]),
  ]);
  protected readonly localTime = computed(() => clock(this.store.now(), this.store.site().timeZone));
  protected readonly roleLabel = computed(() => ROLE_LABEL[this.store.role()]);

  /** A campus opens whole where the page can show it, otherwise on its first building. */
  protected selectSite(id: string): void {
    const group = this.groups().find((entry) => entry.id === id);
    if (!group || group.id === this.group().id) return;
    this.store.setBuilding(group.members[0]);
    if (group.parent && this.wholeSiteOption() === 'campus') this.store.wholeSite.set(true);
  }

  constructor() {
    // A page that shows one building at a time never keeps the campus another page left open.
    effect(() => {
      if (!this.wholeSiteOption() && this.store.wholeSite()) untracked(() => this.store.wholeSite.set(false));
    });
  }

  protected selectBuilding(id: string): void {
    if (id === WHOLE_SITE) this.store.wholeSite.set(true);
    else this.store.setBuilding(id);
  }

  protected selectPeriod(id: string): void {
    this.store.setPeriod(id as PeriodId);
  }
}
