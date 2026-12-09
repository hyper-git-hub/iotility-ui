import { Component, DestroyRef, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { DateTimePicker, Dropdown, DropdownOption } from '@iotility/shared-ui';
import { catchError, forkJoin, of } from 'rxjs';
import { Modal } from '../../../shared/modal/modal';
import { FormFlowService } from '../../../shared/services/form-flow.service';
import {
  DOCUMENT_STATUS,
  DocumentEntityType,
  DocumentRecord,
  DocumentTypeOption,
  DocumentsApiService,
  MAX_DOCUMENT_FILES,
  MAX_DOCUMENT_FILE_BYTES,
} from '../../../shared/services/documents-api.service';

/** What the form opens for: a new document (optionally pre-filled), an edit, or a renewal. */
export type DocumentFormTarget =
  | { mode: 'create'; preset?: { entity: DocumentEntityType; entityId: number; entityName: string; documentType: number } }
  | { mode: 'edit'; record: DocumentRecord }
  | { mode: 'renew'; id: number; title: string };

export interface DocumentSaved {
  mode: DocumentFormTarget['mode'];
  /** The saved document (for a renewal, the new current version), when the API returns it. */
  record: DocumentRecord | null;
}

/** A "Linked To" choice: a vehicle (grouped by fleet), a driver (grouped by driver group) or the company. */
interface LinkedRecord {
  entity: DocumentEntityType;
  id: number | null;
  name: string;
  groupId: number | string | null;
}

type Field = 'documentType' | 'linkedTo' | 'files' | 'expiryDate';

const COMPANY: LinkedRecord = { entity: 'C', id: null, name: 'Company', groupId: null };
const DETAIL_FIELDS = {
  issueDate: 'issue_date',
  expiryDate: 'expiry_date',
  issuedBy: 'issued_by',
  documentNumber: 'document_number',
  notes: 'notes',
} as const;

@Component({
  selector: 'app-upload-document-form',
  imports: [DateTimePicker, Dropdown, Modal, ReactiveFormsModule],
  templateUrl: './upload-document-form.html',
  styleUrl: './upload-document-form.css',
})
export class UploadDocumentForm {
  readonly open = input(false);
  readonly target = input<DocumentFormTarget>({ mode: 'create' });
  readonly cancelled = output<void>();
  readonly saved = output<DocumentSaved>();
  private readonly api = inject(DocumentsApiService);
  private readonly modal = viewChild.required(Modal);
  private readonly flow = inject(FormFlowService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly submitted = signal(false);
  protected readonly files = signal<File[]>([]);
  protected readonly maxFiles = MAX_DOCUMENT_FILES;
  private saving = false;
  private readonly records = signal<LinkedRecord[]>([]);
  private readonly types = signal<DocumentTypeOption[]>([]);
  /** The pre-selected owner, in case it is not among the active vehicles and drivers. */
  private readonly current = signal<LinkedRecord | null>(null);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    documentType: [''],
    linkedTo: [''],
    issueDate: [''],
    expiryDate: [''],
    issuedBy: [''],
    documentNumber: [''],
    notes: [''],
  });

  /** Document types that fit the chosen owner (`applies_to`). */
  protected get typeOptions(): DropdownOption[] {
    const entity = this.linked(this.form.controls.linkedTo.value)?.entity;
    return this.types()
      .filter((type) => !entity || type.applies_to.includes(entity))
      .map((type) => ({ id: String(type.id), label: type.name }));
  }

  /** Company, vehicles and drivers, narrowed to the owners the chosen type applies to. */
  protected get linkedOptions(): DropdownOption[] {
    const type = this.documentType();
    return this.linkedRecords()
      .filter((record) => !type || type.applies_to.includes(record.entity))
      .map((record) => ({ id: key(record), label: record.name, description: OWNER_LABEL[record.entity] }));
  }

  protected get fileLabel(): string {
    const [first, ...rest] = this.files();
    if (!first) return this.target().mode === 'create' ? 'Click to upload or drag and drop' : 'Keep the current files, or click to replace them';
    return rest.length ? `${first.name} (+${rest.length} more)` : first.name;
  }

  constructor() {
    // Lookups load the first time the modal opens rather than with the page.
    let fetched = false;
    effect(() => {
      if (!this.open()) return;
      untracked(() => this.prepare(this.target()));
      if (fetched) return;
      fetched = true;
      untracked(() =>
        forkJoin({
          vehicles: this.api.fleetVehicles().pipe(catchError(() => of([]))),
          groups: this.api.driverGroups().pipe(catchError(() => of([]))),
          types: this.api.types().pipe(catchError(() => of(null))),
        })
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe(({ vehicles, groups, types }) => {
            this.types.set(types?.document_types ?? []);
            this.records.set([
              COMPANY,
              ...vehicles.map((vehicle) => ({ entity: 'F' as const, id: vehicle.id, name: vehicle.name, groupId: vehicle.fleetId })),
              ...groups.flatMap((group) =>
                (group.drivers ?? []).map((driver) => ({ entity: 'D' as const, id: driver.id, name: driver.name, groupId: group.id })),
              ),
            ]);
          }),
      );
    });
  }

  protected title(): string {
    return { create: 'Upload Document', edit: 'Edit Document', renew: 'Renew Document' }[this.target().mode];
  }

  protected subtitle(): string {
    const target = this.target();
    if (target.mode === 'edit') return `${target.record.document_type_name ?? 'Document'} for ${target.record.entity_name ?? 'Company'}`;
    if (target.mode === 'renew') return `${target.title}: the current version is kept as history`;
    return 'Attach a document to a vehicle, driver or your company';
  }

  protected select(control: 'documentType' | 'linkedTo', option: DropdownOption): void {
    this.form.controls[control].setValue(option.id);
    this.form.controls[control].markAsDirty();
    // Keep the pair consistent: drop the other choice when it no longer fits.
    const type = this.documentType();
    const owner = this.linked(this.form.controls.linkedTo.value);
    if (type && owner && !type.applies_to.includes(owner.entity)) {
      this.form.controls[control === 'documentType' ? 'linkedTo' : 'documentType'].setValue('');
    }
  }

  protected label(options: DropdownOption[], value: string, fallback: string): string {
    return options.find((option) => option.id === value)?.label ?? fallback;
  }

  protected pickFiles(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.files.set([...(input.files ?? [])]);
    // Cleared so choosing the same file again still fires `change`.
    input.value = '';
  }

  protected error(field: Field): string {
    return this.submitted() ? (this.validate()[field] ?? '') : '';
  }

  protected submit(): void {
    this.submitted.set(true);
    if (Object.keys(this.validate()).length || this.saving) return;
    const target = this.target();
    const body = this.body(target);
    if (!body) return;
    const typeName = this.documentType()?.name ?? 'Document';
    const owner = this.linked(this.form.controls.linkedTo.value)?.name ?? '';
    const request =
      target.mode === 'edit'
        ? { call: this.api.update(target.record.id, body), ok: DOCUMENT_STATUS.updated, loading: 'Saving document...', done: 'Document updated', message: `${typeName} for ${owner} was updated.`, failure: 'Unable to save' }
        : target.mode === 'renew'
          ? { call: this.api.renew(target.id, body), ok: DOCUMENT_STATUS.created, loading: 'Renewing document...', done: 'Document renewed', message: `${target.title} was renewed. The previous version is kept as history.`, failure: 'Unable to renew' }
          : { call: this.api.create(body), ok: DOCUMENT_STATUS.created, loading: 'Uploading document...', done: 'Document uploaded', message: `${typeName} for ${owner} was uploaded successfully.`, failure: 'Unable to upload' };
    this.saving = true;
    void this.flow
      .submit(this.modal(), request.call, {
        loading: request.loading,
        ok: (response) => response.status === request.ok,
        success: { title: request.done, message: request.message },
        failure: { title: request.failure, message: 'The document could not be saved. Please try again.' },
      })
      .then((response) => {
        this.saving = false;
        if (!response) return;
        this.saved.emit({ mode: target.mode, record: response.data?.id ? response.data : null });
      });
  }

  protected async cancel(): Promise<void> {
    if (this.saving) return;
    if (!(await this.flow.close(this.modal(), this.form.dirty || this.files().length > 0))) return;
    this.cancelled.emit();
  }

  private prepare(target: DocumentFormTarget): void {
    this.form.reset();
    this.files.set([]);
    this.submitted.set(false);
    this.current.set(null);
    if (target.mode === 'create' && target.preset) {
      const { entity, entityId, entityName, documentType } = target.preset;
      const owner: LinkedRecord = entity === 'C' ? COMPANY : { entity, id: entityId, name: entityName, groupId: null };
      this.current.set(owner);
      this.form.patchValue({ documentType: String(documentType), linkedTo: key(owner) });
    }
    if (target.mode === 'edit') {
      const record = target.record;
      const owner: LinkedRecord =
        record.type === 'C'
          ? COMPANY
          : { entity: record.type, id: record.type === 'D' ? record.driver : record.vehicle, name: record.entity_name ?? '', groupId: record.entity_group_id };
      this.current.set(owner);
      this.form.patchValue({
        documentType: String(record.document_type),
        linkedTo: key(owner),
        issueDate: record.issue_date ?? '',
        expiryDate: record.expiry_date ?? '',
        issuedBy: record.issued_by ?? '',
        documentNumber: record.document_number ?? '',
        notes: record.notes ?? '',
      });
    }
  }

  private validate(): Partial<Record<Field, string>> {
    const mode = this.target().mode;
    const value = this.form.getRawValue();
    const files = this.files();
    const errors: Partial<Record<Field, string>> = {};
    if (mode !== 'renew' && !value.documentType) errors.documentType = 'Select a document type.';
    if (mode !== 'renew' && !this.linked(value.linkedTo)) errors.linkedTo = 'Choose a linked record.';
    if (mode === 'renew' && !value.expiryDate) errors.expiryDate = 'Enter the new expiry date.';
    else if (value.issueDate && value.expiryDate && value.expiryDate < value.issueDate)
      errors.expiryDate = 'The expiry date cannot be before the issue date.';
    if (mode === 'create' && !files.length) errors.files = 'Select a document to upload.';
    else if (files.length > MAX_DOCUMENT_FILES) errors.files = `Attach up to ${MAX_DOCUMENT_FILES} files.`;
    else if (files.some((file) => file.size >= MAX_DOCUMENT_FILE_BYTES)) errors.files = 'Each file must be smaller than 5 MB.';
    return errors;
  }

  /**
   * Multipart body. A create or renewal only carries the details that were filled in (a renewal copies the
   * rest from the old version); an edit sends every detail, where an empty value clears it.
   */
  private body(target: DocumentFormTarget): FormData | null {
    const value = this.form.getRawValue();
    const body = new FormData();
    for (const file of this.files()) body.append('files', file);
    if (target.mode !== 'renew') {
      const owner = this.linked(value.linkedTo);
      if (!owner) return null;
      body.append('type', owner.entity);
      body.append('document_type', value.documentType);
      if (owner.entity !== 'C') {
        body.append(owner.entity === 'D' ? 'driver' : 'vehicle', String(owner.id));
        body.append('entity_name', owner.name);
        if (owner.groupId !== null) body.append('entity_group_id', String(owner.groupId));
      }
      // Moving a document to another kind of owner releases the previous one.
      const previous = target.mode === 'edit' ? target.record.type : null;
      if (previous && previous !== owner.entity && previous !== 'C') body.append(previous === 'D' ? 'driver' : 'vehicle', '');
    }
    for (const [control, field] of Object.entries(DETAIL_FIELDS) as [keyof typeof DETAIL_FIELDS, string][]) {
      const text = value[control].trim();
      if (text || target.mode === 'edit') body.append(field, text);
    }
    return body;
  }

  private documentType(): DocumentTypeOption | undefined {
    const id = this.form.controls.documentType.value;
    return this.types().find((type) => String(type.id) === id);
  }

  private linkedRecords(): LinkedRecord[] {
    const current = this.current();
    const records = this.records();
    return current && !records.some((record) => key(record) === key(current)) ? [...records, current] : records;
  }

  private linked(value: string): LinkedRecord | undefined {
    return value ? this.linkedRecords().find((record) => key(record) === value) : undefined;
  }
}

const OWNER_LABEL: Record<DocumentEntityType, string> = { F: 'Vehicle', D: 'Driver', C: 'Your company' };

function key(record: LinkedRecord): string {
  return record.entity === 'C' ? 'C' : `${record.entity}:${record.id}`;
}
