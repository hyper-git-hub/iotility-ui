import { Component, DestroyRef, OnChanges, SimpleChanges, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Dropdown, DropdownOption, Skeleton, SmoothHeight, Modal, apiErrorText } from '@iotility/shared-ui';
import { FeedbackDialogBridgeService } from '../../../shared/services/feedback-dialog-bridge.service';
import { FormFlowService } from '../../../shared/services/form-flow.service';
import {
  POI_STATUS,
  PoiApiRecord,
  PoiAssignmentType,
  PoiPayload,
  PoiTypeOption,
  PoisApiService,
  territoryCentre,
} from '../../../shared/services/pois-api.service';
import { RoutesApiService } from '../../../shared/services/routes-api.service';
import { Stepper, StepperStep } from '../../../shared/stepper/stepper';
import { PoiCoordinates, PoiLocationPicker } from './poi-location-picker';

/** fms-fleet keeps POIs of at least this radius (hypernym-fms-fe enforces the same). */
const POI_RADIUS_MIN = 50;
const POI_RADIUS_DEFAULT = 200;

/** Card copy per type_code; the names come from GET /poi/types. */
const POI_TYPE_DESCRIPTIONS: Record<string, string> = {
  depot: 'Fleet depot or operational base',
  customer: 'Customer delivery or collection site',
  fuel: 'Approved refuelling location',
  rest: 'Driver rest and break area',
  exclusion: 'Restricted vehicle area',
  unsafe: 'Known operational risk area',
  competitor: 'Competitor site or facility',
  route: 'Created from a route',
  zone: 'Created from a geozone',
  custom: 'Any other point of interest',
};

/** Creates (POST /api/poi) or edits (PATCH /api/poi?id=) a POI. */
@Component({
  selector: 'app-poi-form',
  imports: [Dropdown, Modal, PoiLocationPicker, ReactiveFormsModule, Skeleton, SmoothHeight, Stepper],
  templateUrl: './poi-form.html',
  styleUrl: './poi-form.css',
})
export class PoiForm implements OnChanges {
  readonly open = input(false);
  /** The POI to edit; null creates a new one. */
  readonly poi = input<PoiApiRecord | null>(null);
  readonly cancelled = output<void>();
  readonly saved = output<void>();
  private readonly api = inject(PoisApiService);
  private readonly modal = viewChild.required(Modal);
  private readonly flow = inject(FormFlowService);
  private readonly feedback = inject(FeedbackDialogBridgeService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fleets = toSignal(inject(RoutesApiService).fleets(), { initialValue: [] });
  private readonly types = signal<PoiTypeOption[]>([]);
  protected readonly typesLoading = signal(false);
  protected readonly skeletonTypes = [0, 1, 2, 3, 4, 5];
  protected readonly editing = computed(() => !!this.poi());
  protected readonly saving = signal(false);
  protected readonly radiusMin = POI_RADIUS_MIN;
  protected readonly activeStep = signal(0);
  protected readonly submitted = signal(false);
  protected readonly steps: StepperStep[] = [
    { id: 'type', label: 'POI Type', description: 'Choose category' },
    { id: 'details', label: 'Details', description: 'Name and location' },
    { id: 'rules', label: 'Assignment', description: 'Vehicles and alerts' },
    { id: 'confirm', label: 'Confirm', description: 'Review POI' },
  ];
  /** System types (zone, route) cannot be chosen, and a POI that has one cannot change type. */
  protected readonly typeLocked = computed(() => {
    const code = this.poi()?.type_code;
    return !!code && this.types().some((type) => type.code === code && !type.selectable);
  });
  protected readonly poiTypes = computed(() => this.types()
    .filter((type) => type.selectable || type.code === this.poi()?.type_code)
    .map((type) => ({ id: type.code, label: type.name, description: POI_TYPE_DESCRIPTIONS[type.code] ?? '' })));
  protected readonly assignmentOptions: DropdownOption[] = [
    { id:'all',label:'All vehicles' }, { id:'fleet',label:'Specific fleet' }, { id:'vehicle',label:'Specific vehicles' },
  ];
  protected readonly fleetOptions = computed<DropdownOption[]>(() => this.fleets().map((fleet) => ({ id: String(fleet.id), label: fleet.name })));
  /** A vehicle can sit in several fleets; list it once. */
  protected readonly vehicleOptions = computed<DropdownOption[]>(() => [
    ...new Map(this.fleets().flatMap((fleet) => fleet.vehicles).map((vehicle) => [vehicle.id, { id: String(vehicle.id), label: vehicle.name }])).values(),
  ]);
  protected readonly form;

  constructor(formBuilder: FormBuilder) {
    this.form = formBuilder.nonNullable.group({
      type: ['', Validators.required], name: ['', Validators.required], address: ['', Validators.required],
      contact: [''], phone: [''],
      radius: [POI_RADIUS_DEFAULT, [Validators.required, Validators.min(POI_RADIUS_MIN)]], latitude: ['', Validators.required],
      longitude: ['', Validators.required], assignment: ['all', Validators.required], assignedTarget: [''],
      vehicles: formBuilder.nonNullable.control<string[]>([]),
      alertOnEntry: [true], alertOnExit: [true], maxDwell: formBuilder.control<number | null>(null),
      notes: [''],
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['open'] && this.open()) {
      this.loadTypes();
      this.patch();
    }
  }

  protected chooseType(type: string): void {
    if (this.typeLocked()) return;
    this.form.controls.type.setValue(type);
    this.form.controls.type.markAsDirty();
  }
  protected setLocation({ latitude, longitude }: PoiCoordinates): void {
    this.form.controls.latitude.setValue(latitude.toFixed(6));
    this.form.controls.longitude.setValue(longitude.toFixed(6));
    // Dirty marks a moved POI, so an edit only sends the territory when it changed.
    this.form.controls.latitude.markAsDirty();
    this.form.controls.longitude.markAsDirty();
    this.form.controls.latitude.markAsTouched();
    this.form.controls.longitude.markAsTouched();
  }
  /** Where the picker starts: the chosen point, so going back a step or editing keeps the marker. */
  protected coordinates(): PoiCoordinates | null {
    const latitude = Number(this.form.controls.latitude.value), longitude = Number(this.form.controls.longitude.value);
    return this.form.controls.latitude.value && Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null;
  }
  protected select(control: 'assignment' | 'assignedTarget', option: DropdownOption): void {
    this.form.controls[control].setValue(option.id);this.form.controls[control].markAsDirty();
    if (control === 'assignment') { this.form.controls.assignedTarget.setValue(''); this.form.controls.vehicles.setValue([]); }
  }
  protected selectVehicles(ids: string[]): void {
    this.form.controls.vehicles.setValue(ids);
    this.form.controls.vehicles.markAsDirty();
  }
  protected vehiclesLabel(fallback: string): string {
    const count = this.form.controls.vehicles.value.length;
    return count ? `${count} vehicle${count === 1 ? '' : 's'} selected` : fallback;
  }
  protected optionsLabel(options: DropdownOption[], value: string, fallback: string): string {
    return options.find((option) => option.id === value)?.label ?? fallback;
  }
  protected selectedTypeLabel(): string { return this.poiTypes().find((type) => type.id === this.form.controls.type.value)?.label ?? 'Not selected'; }
  protected goToStep(index: number): void { this.activeStep.set(index); }
  protected next(): void {
    this.submitted.set(true);
    if (!this.stepValid()) return;
    this.submitted.set(false);
    this.activeStep.update((step) => Math.min(3, step + 1));
  }
  protected back(): void {
    if (this.activeStep() === 0) { this.cancel(); return; }
    this.submitted.set(false);
    this.activeStep.update((step) => step - 1);
  }
  protected submit(): void {
    if (this.form.invalid || !this.assignmentValid() || this.saving()) return;
    const value = this.form.getRawValue();
    const poi = this.poi();
    const assignment = value.assignment as PoiAssignmentType;
    const moved = this.form.controls.latitude.dirty || this.form.controls.longitude.dirty || this.form.controls.radius.dirty;
    const payload: PoiPayload = {
      name: value.name.trim(),
      address: value.address.trim(),
      contact: value.contact.trim(),
      phone: value.phone.trim(),
      notes: value.notes.trim(),
      max_dwell: value.maxDwell && value.maxDwell > 0 ? Number(value.maxDwell) : null,
      alert_on_entry: value.alertOnEntry,
      alert_on_exit: value.alertOnExit,
      assignment_type: assignment,
      fleet_id: assignment === 'fleet' ? Number(value.assignedTarget) : null,
      // Without `vehicle` a PATCH keeps the current list, which all/fleet assignments manage on the server.
      ...(assignment === 'vehicle' ? { vehicle: value.vehicles.map(Number) } : {}),
      ...(this.typeLocked() ? {} : { type_code: value.type }),
      ...(!poi || moved
        ? { territory: { lat: Number(value.latitude), lng: Number(value.longitude) }, radius: Number(value.radius) }
        : {}),
    };
    this.saving.set(true);
    const request = poi ? this.api.update(poi.id, payload) : this.api.create(payload);
    void this.flow
      .submit(this.modal(), request, {
        loading: poi ? 'Saving POI...' : 'Creating POI...',
        success: poi
          ? { title: 'POI updated', message: `${payload.name} was updated.` }
          : { title: 'POI created', message: `${payload.name} was added to your points of interest.` },
        failure: poi
          ? { title: 'Unable to update POI', message: 'The POI could not be updated. Please try again.' }
          : { title: 'Unable to create POI', message: 'The POI could not be created. Please try again.' },
        ok: (response) => response.status === (poi ? POI_STATUS.updated : POI_STATUS.created),
      })
      .then((response) => {
        this.saving.set(false);
        if (!response) return;
        this.reset();
        this.saved.emit();
      });
  }
  protected async cancel(): Promise<void> {
    if (this.saving()) return;
    if (!(await this.flow.close(this.modal(), this.form.dirty))) return;
    this.reset();
    this.cancelled.emit();
  }
  protected invalid(control: 'name'|'address'|'radius'|'latitude'|'longitude'): boolean {
    return this.submitted() && this.form.controls[control].invalid;
  }
  protected assignmentValid(): boolean {
    const assignment = this.form.controls.assignment.value;
    if (assignment === 'fleet') return !!this.form.controls.assignedTarget.value;
    return assignment !== 'vehicle' || this.form.controls.vehicles.value.length > 0;
  }
  private stepValid(): boolean {
    if (this.activeStep() === 0) return !!this.form.controls.type.value;
    if (this.activeStep() === 1) {
      this.form.controls.name.markAsTouched();
      this.form.controls.address.markAsTouched();
      this.form.controls.radius.markAsTouched();
      this.form.controls.latitude.markAsTouched();
      this.form.controls.longitude.markAsTouched();
      return !this.form.controls.name.invalid && !this.form.controls.address.invalid && !this.form.controls.radius.invalid && !this.form.controls.latitude.invalid && !this.form.controls.longitude.invalid;
    }
    return this.activeStep() !== 2 || this.assignmentValid();
  }
  private loadTypes(): void {
    if (this.types().length) return;
    this.typesLoading.set(true);
    this.api.types().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (types) => { this.types.set(types); this.typesLoading.set(false); },
      error: (error: unknown) => {
        this.typesLoading.set(false);
        void this.feedback.open({ type: 'error', title: 'Unable to load POI types', message: apiErrorText(error, 'The POI types could not be loaded. Close the form and try again.'), showCancel: false });
      },
    });
  }
  /** Fills the form from the POI being edited, or clears it for a new one. */
  private patch(): void {
    const poi = this.poi();
    const point = poi ? territoryCentre(poi.territory) : null;
    this.form.reset({
      type: poi?.type_code ?? '', name: poi?.name ?? '', address: poi?.address ?? '',
      contact: poi?.contact ?? '', phone: poi?.phone ?? '',
      radius: Number(poi?.radius) || POI_RADIUS_DEFAULT,
      latitude: point ? point.lat.toFixed(6) : '', longitude: point ? point.lng.toFixed(6) : '',
      assignment: poi?.assignment_type ?? 'all',
      assignedTarget: poi?.fleet_id != null ? String(poi.fleet_id) : '',
      vehicles: (poi?.vehicle ?? []).map(String),
      alertOnEntry: poi?.alert_on_entry ?? true, alertOnExit: poi?.alert_on_exit ?? true,
      maxDwell: poi?.max_dwell ?? null, notes: poi?.notes ?? '',
    });
    this.activeStep.set(0); this.submitted.set(false);
  }
  private reset(): void {
    this.form.reset({ type:'',name:'',address:'',contact:'',phone:'',radius:POI_RADIUS_DEFAULT,latitude:'',longitude:'',assignment:'all',assignedTarget:'',vehicles:[],alertOnEntry:true,alertOnExit:true,maxDwell:null,notes:'' });
    this.activeStep.set(0); this.submitted.set(false);
  }
}
