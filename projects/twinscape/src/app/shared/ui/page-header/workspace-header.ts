import { Component, computed, input, output } from '@angular/core';
import { Breadcrumb, Dropdown, DropdownOption, PageHeader, SegmentOption, Segmented } from '@iotility/shared-ui';
import { TsIcon } from '../icon';

/** One option list and what is picked in it, for a header picker. */
export interface HeaderPicker {
  readonly options: DropdownOption[];
  readonly selected: string;
  readonly label: string;
}

/**
 * The page header every vertical workspace shares: breadcrumb, title, and under it the context the page
 * is filtered by. The building itself is picked on the portfolio, so the only location pickers left are a
 * sub-building (a campus's blocks) and a floor. Store-free: each vertical's header adapter feeds it.
 */
@Component({
  selector: 'ts-workspace-header',
  imports: [TsIcon, Dropdown, PageHeader, Segmented],
  templateUrl: './workspace-header.html',
  styleUrl: './page-header.css',
})
export class TsWorkspaceHeader {
  readonly title = input.required<string>();
  readonly subtitle = input('');
  readonly crumbs = input<readonly Breadcrumb[]>([]);
  /** A campus's buildings; left out for a single building. */
  readonly building = input<HeaderPicker | null>(null);
  readonly floor = input<HeaderPicker | null>(null);
  readonly period = input<{ readonly options: readonly SegmentOption[]; readonly selected: string } | null>(null);
  readonly localTime = input('');
  readonly zoneLabel = input('');
  readonly roles = input.required<HeaderPicker>();

  readonly buildingChange = output<string>();
  readonly floorChange = output<string>();
  readonly periodChange = output<string>();
  readonly roleChange = output<string>();

  protected readonly breadcrumbs = computed(() => [...this.crumbs()]);
}
