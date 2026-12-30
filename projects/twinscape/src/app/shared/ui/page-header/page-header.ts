import { Component, DestroyRef, computed, effect, inject, input, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { Breadcrumb, DropdownOption } from '@iotility/shared-ui';
import { SmartBuildingStore } from '../../../pages/buildings/workspace/sb-store';
import { WorkspaceLinks } from '../../../pages/buildings/workspace/sb-links';
import { campusGroups } from '../../../pages/buildings/workspace/sb.campus';
import { PeriodId, Role } from '../../../pages/buildings/workspace/sb.model';
import { PERIODS } from '../../../pages/buildings/workspace/sb.utilities';
import { ROLE_LABEL, clock, count } from '../../../pages/buildings/workspace/sb.format';
import { HeaderPicker, TsWorkspaceHeader } from './workspace-header';
import { FindItem, FindService } from '../../find/find';
import { parsePick } from '../../map/map-selection';
import { SbFocus } from '../../../pages/buildings/workspace/sb-focus';
import { TenancyStore } from '../../../pages/buildings/workspace/sb-tenancy-store';
import { buildingFindItems } from '../../../pages/buildings/workspace/sb-map-selection';

/** The building picker's entry for the whole campus. */
const WHOLE_SITE = 'whole-site';
const ROLE_OPTIONS: DropdownOption[] = (['admin', 'operator', 'viewer'] as Role[]).map((role) => ({
  id: role,
  label: ROLE_LABEL[role],
  description: role === 'admin' ? 'Everything, including users' : role === 'operator' ? 'Control devices, rules and alerts' : 'Read-only for assigned locations',
}));

/**
 * The Buildings workspace header: the shared workspace header fed from the Buildings store. The building
 * comes from the portfolio (and the URL); a campus adds its sub-building picker. The context lives in
 * the store, so it follows the operator from page to page.
 */
@Component({
  selector: 'ts-page-header',
  imports: [TsWorkspaceHeader],
  template: `
    <ts-workspace-header
      [title]="title()"
      [subtitle]="subtitle()"
      [crumbs]="crumbs()"
      [building]="buildingPicker()"
      [floor]="floorPicker()"
      [period]="periodPicker()"
      [localTime]="localTime()"
      [zoneLabel]="store.site().zoneLabel"
      [roles]="rolePicker()"
      (buildingChange)="selectBuilding($event)"
      (floorChange)="store.setFloor($event)"
      (periodChange)="store.setPeriod($any($event))"
      (roleChange)="store.setRole($any($event))"
    >
      <ng-content select="[header-actions]" ngProjectAs="[header-actions]" />
      <ng-content select="[header-context]" ngProjectAs="[header-context]" />
    </ts-workspace-header>
  `,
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
  private readonly links = inject(WorkspaceLinks);

  /** The location the current building belongs to: itself, or its campus. */
  private readonly group = computed(() => {
    const groups = campusGroups(this.store.sites());
    return groups.find((group) => group.members.includes(this.store.buildingSlug())) ?? groups[0];
  });
  private readonly siteBySlug = computed(() => new Map(this.store.sites().map((site) => [site.slug, site])));
  /** The whole campus is shown: only where the page offers it. */
  private readonly wholeSite = computed(() => !!this.wholeSiteOption() && this.store.wholeSite() && !!this.group().parent);

  /** A campus's buildings (plus the whole campus where the page can show it); none for a single building. */
  protected readonly buildingPicker = computed<HeaderPicker | null>(() => {
    if (!this.group().parent) return null;
    const buildings: DropdownOption[] = this.group().members.flatMap((slug) => {
      const site = this.siteBySlug().get(slug);
      return site ? [{ id: slug, label: site.short, description: count(site.floors + 1, 'floor') }] : [];
    });
    const option = this.wholeSiteOption();
    const whole: DropdownOption =
      option === 'grounds'
        ? { id: WHOLE_SITE, label: 'Campus grounds', description: 'Outside the buildings' }
        : { id: WHOLE_SITE, label: 'Whole campus', description: count(buildings.length, 'building') };
    const wholeLabel = option === 'grounds' ? 'Campus grounds' : 'Whole campus';
    return {
      options: option ? [whole, ...buildings] : buildings,
      selected: this.wholeSite() ? WHOLE_SITE : this.store.buildingSlug(),
      label: this.wholeSite() ? wholeLabel : this.store.site().short,
    };
  });
  protected readonly floorPicker = computed<HeaderPicker | null>(() =>
    this.showFloor() && !this.wholeSite()
      ? {
          options: this.store.siteFloors().slice().reverse().map((floor) => ({ id: floor.id, label: floor.label })),
          selected: this.store.floorId(),
          label: this.store.floor().label,
        }
      : null,
  );
  protected readonly periodPicker = computed(() =>
    this.showPeriod()
      ? { options: PERIODS.filter((period) => this.periods().includes(period.id)).map((period) => ({ id: period.id, label: period.label })), selected: this.store.period() }
      : null,
  );
  protected readonly rolePicker = computed<HeaderPicker>(() => ({ options: ROLE_OPTIONS, selected: this.store.role(), label: ROLE_LABEL[this.store.role()] }));
  /** Back up the trail: the portfolio, the campus, then the building's summary. */
  protected readonly crumbs = computed<Breadcrumb[]>(() => [
    { label: 'Buildings', link: this.links.portfolio() },
    ...(this.group().parent ? [{ label: this.group().name }] : []),
    ...(this.wholeSite() ? [] : [{ label: this.store.site().short, link: this.links.to('') }]),
  ]);
  protected readonly localTime = computed(() => clock(this.store.now(), this.store.site().timeZone));

  private readonly router = inject(Router);
  private readonly focus = inject(SbFocus);
  private readonly tenancy = inject(TenancyStore);

  /** Everything Find can jump to in this building. */
  private readonly findItems = computed(() => buildingFindItems(this.store, this.tenancy.leases(), (unitId) => this.tenancy.unitById(unitId)?.number ?? '—'));

  constructor() {
    // Every Buildings page has this header, so Find in the app header can look up this building.
    const unregister = inject(FindService).register({
      placeholder: 'Find a room, device or tenant',
      recentKey: 'sb-find-recent',
      items: () => this.findItems(),
      choose: (item) => this.found(item),
    });
    inject(DestroyRef).onDestroy(unregister);
    // A page that shows one building at a time never keeps the campus another page left open.
    effect(() => {
      if (!this.wholeSiteOption() && this.store.wholeSite()) untracked(() => this.store.wholeSite.set(false));
    });
  }

  /** A room or device flies the Command Center's map to it; a tenant opens on Tenants & Leases. */
  private found(item: FindItem): void {
    if (item.id.startsWith('lease:')) {
      void this.router.navigate([this.links.to('tenants')], { queryParams: { lease: item.id.slice('lease:'.length) } });
      return;
    }
    const pick = parsePick(item.id);
    if (!pick) return;
    const kind = pick.kind === 'device' ? 'device' : 'room';
    const home = this.links.to('');
    // Already on the Command Center: ask it directly, so choosing the same thing again still flies to it.
    if (this.router.url.split('?')[0] === home) this.focus.show(kind, pick.id);
    else void this.router.navigate([home], { queryParams: { [kind]: pick.id } });
  }

  protected selectBuilding(id: string): void {
    if (id === WHOLE_SITE) this.store.wholeSite.set(true);
    else this.store.setBuilding(id);
  }
}
