import { Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { Breadcrumb, Dropdown, DropdownOption, PageHeader } from '@iotility/shared-ui';
import { AssetStore } from './at-store';
import { AtRole } from './at.model';
import { ROLE } from './at.format';
import { clock } from '../../buildings/workspace/sb.format';

/**
 * The Indoor Asset Tracker's page header: breadcrumb through the vertical and the facility, and
 * under the title the context every page is filtered by (facility, optionally floor), the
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

  protected readonly facilityOptions = computed<DropdownOption[]>(() =>
    this.store.facilities.map((facility) => ({ id: facility.id, label: facility.name, description: `${facility.kind === 'hospital' ? 'Hospital' : 'Warehouse'} · ${facility.address}` })),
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
    { label: this.store.facility().short },
  ]);
  protected readonly localTime = computed(() => clock(this.store.now(), this.store.facility().timeZone));
  protected readonly roleLabel = computed(() => ROLE[this.store.role()].label);
}
