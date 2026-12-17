import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TsIcon } from '../../../shared/ui/icon';
import { WorkspaceLinks } from './sb-links';
import { SmartBuildingStore } from './sb-store';

/** Shown wherever a floor's map would be, until someone publishes a plan for it. */
@Component({
  selector: 'app-no-plan',
  imports: [TsIcon],
  template: `
    <div class="ui-empty">
      <ts-icon name="map" class="mb-1 text-4xl text-brand-300 dark:text-brand-700" />
      <strong>No floor plan for {{ store.floor().label }} yet</strong>
      @if (store.isAdmin()) {
        <p>Trace a plan image or draw the rooms, place the devices, then publish.</p>
        <button type="button" class="ui-btn ui-btn-primary ui-btn-sm mt-2" (click)="links.go('floor-plan')"><ts-icon name="edit" />Create floor plan</button>
      } @else {
        <p>An administrator can create one in the Floor Plan Editor.</p>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NoPlan {
  protected readonly store = inject(SmartBuildingStore);
  protected readonly links = inject(WorkspaceLinks);
}
