import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { Modal } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { zoneOffset } from '../workspace/sb.seed';
import { Building, NewBuildingDraft, createBuilding, isAddedBuilding, updateBuilding } from '../buildings.data';
import { TsSelect } from '../../../shared/ui/select/select';

const TYPES = [
  { id: 'mixed', label: 'Mixed use' },
  { id: 'commercial', label: 'Commercial' },
  { id: 'residential', label: 'Residential' },
] as const;

const LOCAL_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const TIME_ZONES = [...new Set([LOCAL_ZONE, ...Intl.supportedValuesOf('timeZone')])].map((id) => ({ id, label: id.replaceAll('_', ' ') }));
const MAX_FLOORS = 200;

const CERTIFICATIONS = ['LEED Gold', 'LEED Silver', 'BREEAM Excellent', 'GSAS 3-Star', 'Estidama Pearl 3', 'Not certified'] as const;

/**
 * The Add building form: property facts only. Live figures (people, power, devices) start at
 * zero until the site's integrations report, so the card it produces says "not connected yet"
 * instead of inventing numbers — and the new building is immediately ready for its floor plan.
 */
@Component({
  selector: 'app-building-editor',
  imports: [Modal, TsIcon, TsSelect],
  templateUrl: './building-editor.html',
  styleUrl: './building-editor.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BuildingEditor {
  readonly open = input(false);
  /** Set to edit that building; null adds a new one. */
  readonly building = input<Building | null>(null);
  readonly closed = output<void>();
  readonly created = output<Building>();
  readonly saved = output<string>();

  protected readonly types = TYPES;
  protected readonly certifications = CERTIFICATIONS.map((id) => ({ id, label: id }));
  protected readonly timeZones = TIME_ZONES;

  protected readonly name = signal('');
  protected readonly address = signal('');
  protected readonly location = signal('');
  protected readonly timeZone = signal(LOCAL_ZONE);
  protected readonly zoneOffset = computed(() => zoneOffset(this.timeZone()));
  protected readonly type = signal<string>('mixed');
  protected readonly certification = signal<string>('LEED Gold');
  protected readonly floors = signal('12');
  protected readonly area = signal('20000');
  protected readonly units = signal('40');
  protected readonly occupied = signal('0');
  protected readonly tried = signal(false);
  /** A demo building's floors come from its plans, so the count can't be typed over. */
  protected readonly floorsLocked = computed(() => !!this.building() && !isAddedBuilding(this.building()!.slug));

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => this.reset());
    });
  }

  protected readonly nameError = computed(() => (this.tried() && !this.name().trim() ? 'Give the building a name operators will recognise.' : ''));
  protected readonly addressError = computed(() => (this.tried() && !this.address().trim() ? 'Add the street address shown on the card.' : ''));
  protected readonly locationError = computed(() => (this.tried() && !this.location().trim() ? 'Add the city and country, e.g. “Dubai, UAE”.' : ''));
  protected readonly floorsError = computed(() => {
    const floors = Number(this.floors());
    if (!this.tried() || (Number.isInteger(floors) && floors >= 1 && floors <= MAX_FLOORS)) return '';
    return `Enter a whole number from 1 to ${MAX_FLOORS}.`;
  });
  protected readonly unitsError = computed(() => (this.tried() && !(Number(this.units()) >= 1) ? 'A building needs at least one unit.' : ''));
  protected readonly occupiedError = computed(() =>
    this.tried() && Number(this.occupied()) > Number(this.units()) ? 'Occupied units cannot exceed the total.' : '',
  );
  protected readonly invalid = computed(
    () => !!(this.nameError() || this.addressError() || this.locationError() || this.floorsError() || this.unitsError() || this.occupiedError()),
  );

  protected save(): void {
    this.tried.set(true);
    if (this.invalid()) return;
    const draft: NewBuildingDraft = {
      name: this.name(),
      address: this.address(),
      location: this.location(),
      timeZone: this.timeZone(),
      type: this.type(),
      certification: this.certification(),
      floors: Number(this.floors()) || 1,
      area: Number(this.area()) || 0,
      units: Number(this.units()) || 1,
      occupied: Number(this.occupied()) || 0,
    };
    const current = this.building();
    if (current) {
      updateBuilding(current.slug, this.floorsLocked() ? { ...draft, floors: current.floors } : draft);
      this.saved.emit(current.slug);
      return;
    }
    this.created.emit(createBuilding(draft));
    this.reset();
  }

  protected cancel(): void {
    this.closed.emit();
  }

  /** Empty for a new building, or the edited building's facts. */
  private reset(): void {
    const b = this.building();
    const units = b ? b.occupancy.occupied + b.occupancy.vacant : 40;
    this.name.set(b?.name ?? '');
    this.address.set(b?.address ?? '');
    this.location.set(b?.location ?? '');
    this.timeZone.set(b?.timeZone ?? LOCAL_ZONE);
    this.type.set(b?.type ?? 'mixed');
    this.certification.set(b?.certification ?? 'LEED Gold');
    this.floors.set(String(b?.floors ?? 12));
    this.area.set(String(b?.area ?? 20000));
    this.units.set(String(units));
    this.occupied.set(String(b?.occupancy.occupied ?? 0));
    this.tried.set(false);
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
}
