import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { TsIcon } from '../../../shared/ui/icon';
import { Modal } from '@iotility/shared-ui';
import { count } from '../workspace/sb.format';
import { SmartBuildingStore } from '../workspace/sb-store';
import { PlanEditor } from './plan-editor';

/** Copies the open floor to others, for towers where many levels are alike. Copies arrive as drafts. */
@Component({
  selector: 'app-copy-floor-dialog',
  imports: [Modal, TsIcon],
  template: `
    <ui-modal [open]="open()" labelledBy="copy-floor-title" (closed)="closed.emit()">
      <div modal-header>
        <p class="ui-eyebrow">{{ store.floor().label }}</p>
        <h2 id="copy-floor-title" class="title">Copy this floor to…</h2>
      </div>

      <div class="body">
        <label class="check">
          <input type="checkbox" [checked]="withDevices()" (change)="withDevices.set(!withDevices())" />
          <span>Copy devices too <small>each copy gets its own device IDs</small></span>
        </label>
        <div class="bar">
          <p>{{ count(chosen().size, 'floor') }} selected</p>
          <button type="button" class="ui-btn ui-btn-ghost ui-btn-sm" [disabled]="!empty().length" (click)="chooseEmpty()">Select all empty</button>
        </div>
        <ul class="floors">
          @for (floor of floors(); track floor.id) {
            <li>
              <label class="check">
                <input type="checkbox" [checked]="chosen().has(floor.id)" (change)="toggle(floor.id)" />
                <span>{{ floor.label }}</span>
                @if (floor.status !== 'empty') {
                  <span class="ui-chip" data-tone="warning">{{ floor.status === 'draft' ? 'Replaces its draft' : 'Replaces its plan' }}</span>
                }
              </label>
            </li>
          }
        </ul>
        <p class="ui-hint">Copies are drafts. Nothing changes on the live map until you publish them.</p>
      </div>

      <div modal-footer class="flex w-full justify-end gap-2">
        <button type="button" class="ui-btn ui-btn-secondary" (click)="closed.emit()">Cancel</button>
        <button type="button" class="ui-btn ui-btn-primary" [disabled]="!chosen().size" (click)="copy()"><ts-icon name="copy" />Copy</button>
      </div>
    </ui-modal>
  `,
  styleUrl: './plan-dialogs.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CopyFloorDialog {
  readonly open = input(false);
  readonly closed = output<void>();
  /** How many floors received a copy. */
  readonly copied = output<number>();

  protected readonly store = inject(SmartBuildingStore);
  private readonly editor = inject(PlanEditor);
  protected readonly count = count;
  protected readonly withDevices = signal(true);
  protected readonly chosen = signal<ReadonlySet<string>>(new Set());

  protected readonly floors = computed(() =>
    this.store
      .siteFloors()
      .filter((floor) => floor.id !== this.store.floorId())
      .map((floor) => ({ ...floor, status: this.editor.statusOf(floor.id) })),
  );
  protected readonly empty = computed(() => this.floors().filter((floor) => floor.status === 'empty'));

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.chosen.set(new Set()));
    });
  }

  protected toggle(id: string): void {
    this.chosen.update((chosen) => {
      const next = new Set(chosen);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected chooseEmpty(): void {
    this.chosen.set(new Set(this.empty().map((floor) => floor.id)));
  }

  protected copy(): void {
    const floors = [...this.chosen()];
    this.editor.copyTo(floors, this.withDevices());
    this.copied.emit(floors.length);
  }
}
