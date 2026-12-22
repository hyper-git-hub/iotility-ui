import { Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { Breadcrumb, Dropdown, DropdownOption, PageHeader } from '@iotility/shared-ui';
import { AssetStore } from './at-store';
import { AtRole, Facility } from './at.model';
import { ROLE } from './at.format';
import { clock, count } from '../../buildings/workspace/sb.format';
import { siteGroups } from '../../../shared/locations/site-groups';

/**
 * The Indoor Asset Tracker's page header: breadcrumb through the vertical, the site and the facility,
 * and under the title the context every page is filtered by — site, facility (when the site holds
 * several), optionally floor — the
 * facility's local time and the demo role, so permission rules can be tried from any page.
 */
@Component({
  selector: 'at-page-header',
  imports: [Dropdown, PageHeader],
  templateUrl: './at-page-header.html',
  styleUrl: '../../../shared/ui/page-header/page-header.css',
})
export class AtPageHeader {
  readonly title = input.required<string>();
  readonly subtitle = input('');
  readonly showFloor = input(false);

  protected readonly store = inject(AssetStore);
  private readonly router = inject(Router);

  /** Top-level locations: standalone facilities, and each site holding several as one entry. */
  private readonly groups = computed(() => siteGroups(this.store.facilities, (facility) => facility.id, (facility) => facility.short, (facility) => facility.site));
  protected readonly group = computed(() => this.groups().find((group) => group.members.includes(this.store.facilityId())) ?? this.groups()[0]);
  protected readonly siteOptions = computed<DropdownOption[]>(() =>
    this.groups().map((group) => {
      const facility = this.store.facilities.find((item) => item.id === group.id);
      return { id: group.id, label: group.name, description: facility ? this.describe(facility) : `Site · ${count(group.members.length, 'facility', 'facilities')}` };
    }),
  );
  /** Facilities on the current site; offered only when there is more than one. */
  protected readonly facilityOptions = computed<DropdownOption[]>(() =>
    this.group().members.flatMap((id) => {
      const facility = this.store.facilities.find((item) => item.id === id);
      return facility ? [{ id, label: facility.short, description: this.describe(facility) }] : [];
    }),
  );
  protected readonly floorOptions = computed<DropdownOption[]>(() =>
    this.store
      .floors()
      .slice()
      .reverse()
      .map((floor) => ({ id: floor.id, label: floor.label })),
  );
  protected readonly roleOptions: DropdownOption[] = (Object.keys(ROLE) as AtRole[]).map((role) => ({ id: role, label: ROLE[role].label, description: ROLE[role].description }));
  protected readonly crumbs = computed<Breadcrumb[]>(() => [
    { label: 'Indoor Assets', link: `${this.router.url.startsWith('/twinscape') ? '/twinscape' : ''}/vertical/assets` },
    ...(this.group().parent ? [{ label: this.group().name }] : []),
    { label: this.store.facility().short },
  ]);
  protected readonly localTime = computed(() => clock(this.store.now(), this.store.facility().timeZone));
  protected readonly roleLabel = computed(() => ROLE[this.store.role()].label);

  /** A site opens on its first facility. */
  protected selectSite(id: string): void {
    const group = this.groups().find((entry) => entry.id === id);
    if (group && group.id !== this.group().id) this.store.setFacility(group.members[0]);
  }

  private describe(facility: Facility): string {
    return `${facility.kind === 'hospital' ? 'Hospital' : 'Warehouse'} · ${facility.address}`;
  }
}
