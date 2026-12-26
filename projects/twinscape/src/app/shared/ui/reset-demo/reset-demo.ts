import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { Modal } from '@iotility/shared-ui';
import { resetDemoData } from '../../state/demo-storage';

/** Settings card that wipes every change saved during demos, after a confirm. */
@Component({
  selector: 'ts-reset-demo',
  imports: [Modal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ui-card block' },
  template: `
    <header class="ui-card-head">
      <div>
        <h2 class="ui-card-title">Demo data</h2>
        <p class="ui-card-sub">Everything added or changed is kept in this browser until you reset it.</p>
      </div>
    </header>
    <div class="px-5 pb-5">
      <button type="button" class="ui-btn ui-btn-secondary" (click)="asking.set(true)">Reset demo data</button>
    </div>

    <ui-modal [open]="asking()" labelledBy="reset-demo-title" (closed)="asking.set(false)">
      <div modal-header>
        <h2 id="reset-demo-title" class="ui-card-title">Reset demo data?</h2>
      </div>
      <p class="text-sm text-muted">Buildings, warehouses, assets, tenants, alerts and settings go back to the original demo. This can't be undone.</p>
      <div modal-footer class="flex w-full justify-end gap-2">
        <button type="button" class="ui-btn ui-btn-secondary" (click)="asking.set(false)">Cancel</button>
        <button type="button" class="ui-btn ui-btn-danger" (click)="reset()">Reset and reload</button>
      </div>
    </ui-modal>
  `,
})
export class TsResetDemo {
  protected readonly asking = signal(false);

  protected reset(): void {
    resetDemoData();
  }
}
