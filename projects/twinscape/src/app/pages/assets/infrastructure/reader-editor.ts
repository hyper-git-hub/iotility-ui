import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Modal } from '@iotility/shared-ui';
import { AssetStore } from '../workspace/at-store';
import { Reader, TrackingTech } from '../workspace/at.model';
import { TECH } from '../workspace/at.format';
import { TsSelect } from '../../../shared/ui/select/select';

/** The two technologies the tracker supports, each with its own kind of reader. */
const READER_TECH: readonly TrackingTech[] = ['ble', 'rfid'];

/** Add a reader to a zone, or rename and move one. `reader` undefined = closed, null = new. */
@Component({
  selector: 'at-reader-editor',
  imports: [Modal, TsSelect],
  templateUrl: './reader-editor.html',
  styleUrl: '../workspace/asset-dialog.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReaderEditor {
  protected readonly store = inject(AssetStore);
  readonly reader = input<Reader | null | undefined>(undefined);
  readonly closed = output<void>();
  readonly saved = output<Reader>();

  protected readonly techs = READER_TECH.map((id) => ({ id, label: TECH[id].label, accuracy: TECH[id].accuracy }));
  protected readonly name = signal('');
  protected readonly tech = signal<TrackingTech>('ble');
  protected readonly zoneId = signal('');
  protected readonly zoneOptions = computed(() => this.store.zones().map((zone) => ({ id: zone.id, label: zone.name })));
  protected readonly tried = signal(false);

  protected readonly nameError = computed(() => (this.tried() && !this.name().trim() ? 'Name the reader so installers can find it, e.g. “BLE gateway · Dock 3”.' : ''));
  protected readonly zoneError = computed(() => (this.tried() && !this.zoneId() ? 'Pick the zone the reader covers.' : ''));

  constructor() {
    effect(() => {
      const reader = this.reader();
      if (reader === undefined) return;
      untracked(() => {
        this.name.set(reader?.name ?? '');
        this.tech.set(reader?.tech ?? 'ble');
        this.zoneId.set(reader?.zoneId ?? '');
        this.tried.set(false);
      });
    });
  }

  protected save(): void {
    this.tried.set(true);
    if (this.nameError() || this.zoneError()) return;
    this.saved.emit(this.store.saveReader({ name: this.name().trim(), tech: this.tech(), zoneId: this.zoneId() }, this.reader()?.id));
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
}
