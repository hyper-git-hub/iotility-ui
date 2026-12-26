import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { Modal } from '@iotility/shared-ui';
import { count, stamp } from '../workspace/sb.format';
import { SmartBuildingStore } from '../workspace/sb-store';
import { PlanEditor } from './plan-editor';

/** Earlier published plans of the open floor. Restoring one opens it as a draft to check first. */
@Component({
  selector: 'app-versions-dialog',
  imports: [Modal],
  template: `
    <ui-modal [open]="open()" labelledBy="versions-title" (closed)="closed.emit()">
      <div modal-header>
        <p class="ui-eyebrow">{{ store.floor().label }}</p>
        <h2 id="versions-title" class="title">Published versions</h2>
      </div>

      <div class="body">
        <ol class="versions">
          @for (version of editor.versions(); track version.id; let live = $first) {
            <li>
              <div class="min-w-0 flex-1">
                <p>
                  <strong>{{ version.by === 'Original' ? 'Original plan' : stamp(version.at, store.site().timeZone) }}</strong>
                  @if (live) { <span class="ui-chip" data-tone="success">Live now</span> }
                </p>
                <small>{{ count(version.plan.rooms.length, 'room') }} · {{ count(version.plan.devices.length, 'device') }}@if (version.by !== 'Original') { · {{ version.by }} }</small>
              </div>
              @if (!live) {
                <button type="button" class="ui-btn ui-btn-secondary ui-btn-sm" (click)="restored.emit(version.id)">Restore</button>
              }
            </li>
          }
        </ol>
        <p class="ui-hint">A restored version opens as a draft. Publish it to make it live.</p>
      </div>

      <div modal-footer class="flex w-full justify-end">
        <button type="button" class="ui-btn ui-btn-secondary" (click)="closed.emit()">Close</button>
      </div>
    </ui-modal>
  `,
  styleUrl: './plan-dialogs.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VersionsDialog {
  readonly open = input(false);
  readonly closed = output<void>();
  readonly restored = output<string>();

  protected readonly store = inject(SmartBuildingStore);
  protected readonly editor = inject(PlanEditor);
  protected readonly count = count;
  protected readonly stamp = stamp;
}
