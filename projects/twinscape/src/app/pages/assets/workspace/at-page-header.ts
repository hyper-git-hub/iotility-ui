import { Component, computed, inject, input } from '@angular/core';
import { Breadcrumb, DropdownOption } from '@iotility/shared-ui';
import { AssetStore } from './at-store';
import { AtBreachNotifier } from './at-breach-notifier';
import { AssetLinks } from './at-links';
import { AtRole } from './at.model';
import { ROLE } from './at.format';
import { clock } from '../../buildings/workspace/sb.format';
import { HeaderPicker, TsWorkspaceHeader } from '../../../shared/ui/page-header/workspace-header';

const ROLE_OPTIONS: DropdownOption[] = (Object.keys(ROLE) as AtRole[]).map((role) => ({ id: role, label: ROLE[role].label, description: ROLE[role].description }));

/**
 * The Indoor Asset Tracker's page header: the shared workspace header fed from the asset store. The
 * facility is picked on the portfolio (and kept in the URL), so only the floor is picked here.
 */
@Component({
  selector: 'at-page-header',
  imports: [TsWorkspaceHeader],
  template: `
    <ts-workspace-header
      [title]="title()"
      [subtitle]="subtitle()"
      [crumbs]="crumbs()"
      [floor]="floorPicker()"
      [localTime]="localTime()"
      [zoneLabel]="store.facility().zoneLabel"
      [roles]="rolePicker()"
      (floorChange)="store.setFloor($event)"
      (roleChange)="store.setRole($any($event))"
    >
      <ng-content select="[header-actions]" ngProjectAs="[header-actions]" />
      <ng-content select="[header-context]" ngProjectAs="[header-context]" />
    </ts-workspace-header>
  `,
})
export class AtPageHeader {
  readonly title = input.required<string>();
  readonly subtitle = input('');
  readonly showFloor = input(false);

  protected readonly store = inject(AssetStore);
  private readonly links = inject(AssetLinks);

  constructor() {
    // Every Indoor page has this header, so breach pop-ups start with the first page opened.
    inject(AtBreachNotifier);
  }

  protected readonly floorPicker = computed<HeaderPicker | null>(() =>
    this.showFloor() && this.store.floors().length > 1
      ? {
          options: this.store.floors().slice().reverse().map((floor) => ({ id: floor.id, label: floor.label })),
          selected: this.store.floorId(),
          label: this.store.floor().label,
        }
      : null,
  );
  protected readonly rolePicker = computed<HeaderPicker>(() => ({ options: ROLE_OPTIONS, selected: this.store.role(), label: ROLE[this.store.role()].label }));
  /** Back up the trail: the facilities portfolio, then the facility's summary. */
  protected readonly crumbs = computed<Breadcrumb[]>(() => [
    { label: 'Indoor Assets', link: this.links.portfolio() },
    { label: this.store.facility().short, link: this.links.to('') },
  ]);
  protected readonly localTime = computed(() => clock(this.store.now(), this.store.facility().timeZone));
}
