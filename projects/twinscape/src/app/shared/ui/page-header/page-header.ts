import { Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { Breadcrumb, Dropdown, DropdownOption, PageHeader, Segmented } from '@iotility/shared-ui';
import { SmartBuildingStore } from '../../../pages/buildings/workspace/sb-store';
import { campusOf } from '../../../pages/buildings/workspace/sb.campus';
import { PeriodId, Role } from '../../../pages/buildings/workspace/sb.model';
import { PERIODS } from '../../../pages/buildings/workspace/sb.utilities';
import { ROLE_LABEL, clock, count } from '../../../pages/buildings/workspace/sb.format';

/**
 * The shared page header (ui-page-header, bar variant) with the Buildings workspace around it: the
 * breadcrumb runs through the portfolio and the building; under the title sits the context the page is
 * filtered by — building, floor and reporting period — plus the building's local time and the demo
 * role (so the viewer/operator acceptance checks can be tried). The context lives in the store, so
 * it follows the operator from page to page.
 */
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

  protected readonly store = inject(SmartBuildingStore);
  private readonly router = inject(Router);

  /**
   * Buildings in portfolio order; a campus is one entry heading its own buildings, the way the map
   * nests them: campus, then buildings, then floors.
   */
  protected readonly buildingOptions = computed<DropdownOption[]>(() => {
    const options: DropdownOption[] = [];
    const listed = new Set<string>();
    for (const site of this.store.sites()) {
      const campus = campusOf(site.slug);
      if (!campus) {
        options.push({ id: site.slug, label: site.name, description: `${count(site.floors + 1, 'floor')} · ${site.zoneLabel}` });
        continue;
      }
      if (listed.has(campus.id)) continue;
      listed.add(campus.id);
      const members = this.store.sites().filter((entry) => campusOf(entry.slug)?.id === campus.id);
      options.push({ id: `campus:${campus.id}`, label: campus.name, description: `Campus · ${count(members.length, 'building')}`, disabled: true });
      for (const member of members) {
        options.push({ id: member.slug, label: `└  ${member.short}`, description: `${campus.name} · ${count(member.floors + 1, 'floor')}` });
      }
    }
    return options;
  });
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
    { label: this.store.site().short },
  ]);
  protected readonly localTime = computed(() => clock(this.store.now(), this.store.site().timeZone));
  protected readonly roleLabel = computed(() => ROLE_LABEL[this.store.role()]);

  protected selectPeriod(id: string): void {
    this.store.setPeriod(id as PeriodId);
  }
}
