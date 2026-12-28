import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Modal } from '@iotility/shared-ui';
import { zoneOffset } from '../../buildings/workspace/sb.seed';
import { AssetStore } from '../workspace/at-store';
import { Facility, FacilityKind } from '../workspace/at.model';
import { ACTIVE_KINDS, FACILITY_WORD } from '../workspace/at.seed';
import { TsSelect } from '../../../shared/ui/select/select';

const ALL_KINDS: readonly { id: FacilityKind; label: string }[] = [
  { id: 'warehouse', label: 'Warehouse' },
  { id: 'hospital', label: 'Hospital' },
];
/** Only kinds whose module is switched on can be created. */
const KINDS = ALL_KINDS.filter((option) => ACTIVE_KINDS.has(option.id));
const LOCAL_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const TIME_ZONES = [...new Set([LOCAL_ZONE, ...Intl.supportedValuesOf('timeZone')])].map((id) => ({ id, label: id.replaceAll('_', ' ') }));
const MAX_FLOORS = 20;

/** The Add facility form: the new facility starts empty, ready for its zones, readers and assets. */
@Component({
  selector: 'at-facility-editor',
  imports: [Modal, TsSelect],
  templateUrl: './facility-editor.html',
  styleUrl: '../../buildings/building-editor/building-editor.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FacilityEditor {
  private readonly store = inject(AssetStore);
  readonly open = input(false);
  readonly closed = output<void>();
  readonly created = output<Facility>();

  protected readonly kinds = KINDS;
  protected readonly word = FACILITY_WORD;
  protected readonly timeZones = TIME_ZONES;

  protected readonly name = signal('');
  protected readonly short = signal('');
  protected readonly kind = signal<FacilityKind>('warehouse');
  protected setKind(id: string): void {
    const pick = KINDS.find((option) => option.id === id);
    if (pick) this.kind.set(pick.id);
  }
  protected readonly address = signal('');
  protected readonly timeZone = signal(LOCAL_ZONE);
  protected readonly zoneOffset = computed(() => zoneOffset(this.timeZone()));
  protected readonly floors = signal('1');
  protected readonly tried = signal(false);

  protected readonly nameError = computed(() => (this.tried() && !this.name().trim() ? `Give the ${FACILITY_WORD.noun} a name your team will recognise.` : ''));
  protected readonly addressError = computed(() => (this.tried() && !this.address().trim() ? 'Add the address, e.g. “Port Qasim, Karachi”.' : ''));
  protected readonly floorsError = computed(() => {
    const floors = Number(this.floors());
    if (!this.tried() || (Number.isInteger(floors) && floors >= 1 && floors <= MAX_FLOORS)) return '';
    return `Enter a whole number from 1 to ${MAX_FLOORS}.`;
  });
  protected readonly invalid = computed(() => !!(this.nameError() || this.addressError() || this.floorsError()));

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => this.reset());
    });
  }

  protected save(): void {
    this.tried.set(true);
    if (this.invalid()) return;
    const facility = this.store.addFacility({
      name: this.name().trim(),
      short: this.short().trim() || this.name().trim(),
      kind: this.kind(),
      address: this.address().trim(),
      timeZone: this.timeZone(),
      floors: Number(this.floors()),
    });
    this.created.emit(facility);
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  private reset(): void {
    this.name.set('');
    this.short.set('');
    this.kind.set('warehouse');
    this.address.set('');
    this.timeZone.set(LOCAL_ZONE);
    this.floors.set('1');
    this.tried.set(false);
  }
}
