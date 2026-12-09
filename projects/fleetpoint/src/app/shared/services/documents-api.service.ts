import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Observable, OperatorFunction, catchError, map, of, shareReplay, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ExportFormat } from '@iotility/shared-ui';
import { ApiResponse } from './fleet-dashboard-api.service';

const DOCUMENT_API = `${environment.fleetBaseUrl}/api/document`;
const FLEET_API = `${environment.fleetBaseUrl}/api/fleet`;
const DRIVER_API = `${environment.driverBaseUrl}/driver`;

type ListResponse<T> = ApiResponse<{ count: number; data: T[] }>;

/** Success codes of the document endpoints; anything else is an error. */
export const DOCUMENT_STATUS = { ok: 1000, created: 1100, updated: 1102, deleted: 1105 } as const;

/** Limits the API enforces on uploads (codes 1104 / 1109); checked client-side first. */
export const MAX_DOCUMENT_FILES = 10;
export const MAX_DOCUMENT_FILE_BYTES = 5 * 1024 * 1024;

/** Owner of a document: D = driver, F = fleet (vehicle), C = company. */
export type DocumentEntityType = 'D' | 'F' | 'C';
/** Computed by the API from the expiry date; a document with no expiry date is `valid`. */
export type DocumentValidity = 'valid' | 'expiring' | 'expired';
export type DocumentOrderBy = 'expiry_date' | 'issue_date' | 'issued_by' | 'document_number' | 'updated_at';

/** GET fms-fleet/api/document row. */
export interface DocumentRecord {
  id: number;
  type: DocumentEntityType;
  entity_name: string | null;
  entity_group_id: number | string | null;
  driver: number | null;
  driver_name: string | null;
  vehicle: number | null;
  vehicle_name: string | null;
  document_type: number;
  document_type_name: string | null;
  uploaded_documents_count: number | null;
  /** Full URLs of the uploaded files. */
  document_files: string[] | null;
  /** Bytes, in the same order as `document_files`. */
  document_file_sizes: number[] | null;
  updated_at: string | null;
  uploaded_by_user: string | null;
  issue_date: string | null;
  expiry_date: string | null;
  issued_by: string | null;
  document_number: string | null;
  notes: string | null;
  status: DocumentValidity;
  /** Negative when overdue; null without an expiry date. */
  days_until_expiry: number | null;
  is_current: boolean;
  previous_version: number | null;
}

export interface DocumentQuery {
  limit: number;
  offset: number;
  search?: string;
  type?: DocumentEntityType[];
  documentType?: number[];
  status?: DocumentValidity[];
  orderBy?: DocumentOrderBy;
  order?: 'asc' | 'desc';
}

export interface DocumentPage {
  count: number;
  data: DocumentRecord[];
}

export interface DocumentSummary {
  total: number;
  valid: number;
  expiring: number;
  expired: number;
  requiring_attention: number;
  by_type: Partial<Record<DocumentEntityType, number>>;
  expiring_days: number;
}

export interface DocumentTypeOption {
  id: number;
  code: string;
  name: string;
  applies_to: DocumentEntityType[];
  required_for: DocumentEntityType[];
}

export interface DocumentTypesLookup {
  document_types: DocumentTypeOption[];
  entity_types: { code: DocumentEntityType; name: string }[];
  expiring_days: number;
}

/** Only vehicles and drivers have required documents. */
export type ComplianceEntityType = 'F' | 'D';

export interface ComplianceGap {
  document_type: number;
  document_type_name: string;
  issue: 'missing' | 'expired' | 'expiring';
  /** Null when the document is missing. */
  document_id: number | null;
  expiry_date: string | null;
  days_until_expiry: number | null;
}

export interface ComplianceEntity {
  entity_type: ComplianceEntityType;
  entity_id: number;
  entity_name: string;
  gaps: ComplianceGap[];
}

export interface ComplianceGaps {
  count: number;
  summary: {
    missing: number;
    expired: number;
    expiring: number;
    entities_with_gaps: number;
    fully_compliant: number;
    by_entity_type: Partial<Record<ComplianceEntityType, { entities_with_gaps: number }>>;
  };
  resp_data: ComplianceEntity[];
}

export interface NamedOption {
  id: number;
  name: string;
}

export interface FleetVehicle extends NamedOption {
  fleetId: number;
}

export interface DriverGroup extends NamedOption {
  drivers?: NamedOption[];
}

/** User-facing text per error code; validation errors (1001) carry their own text in `data.error`. */
const ERROR_TEXT: Record<number, string> = {
  996: 'This document no longer exists.',
  904: 'This document does not belong to your company.',
  1104: 'Each file must be smaller than 5 MB.',
  1109: `You can attach up to ${MAX_DOCUMENT_FILES} files.`,
};

/** fms-fleet document endpoints plus the lookups the upload form needs. */
@Injectable({ providedIn: 'root' })
export class DocumentsApiService {
  private readonly http = inject(HttpClient);

  /** Bumped after a write so the page reloads. */
  readonly version = signal(0);

  /** The lookup rarely changes, so one request serves the page and the form. */
  private readonly types$ = this.http.get<ApiResponse<DocumentTypesLookup>>(`${DOCUMENT_API}/types`).pipe(
    map((response) => response.data),
    shareReplay(1),
  );

  changed(): void {
    this.version.update((value) => value + 1);
  }

  list(query: DocumentQuery): Observable<DocumentPage> {
    return this.http
      .get<ApiResponse<DocumentPage>>(DOCUMENT_API, { params: listParams(query) })
      .pipe(map((response) => response.data ?? { count: 0, data: [] }));
  }

  /** The filtered list as a file (`export=xls|pdf` on the list endpoint). */
  export(format: ExportFormat, query: DocumentQuery): Observable<Blob> {
    return this.http.get(DOCUMENT_API, { params: listParams(query).set('export', format), responseType: 'blob' });
  }

  summary(): Observable<DocumentSummary> {
    return this.http
      .get<ApiResponse<DocumentSummary>>(`${DOCUMENT_API}/summary`, { params: { time_zone: timeZone() } })
      .pipe(map((response) => response.data));
  }

  types(): Observable<DocumentTypesLookup> {
    return this.types$;
  }

  complianceGaps(type: ComplianceEntityType[], limit: number): Observable<ComplianceGaps> {
    const params = new HttpParams()
      .set('type', type.join(','))
      .set('limit', limit)
      .set('offset', 0)
      .set('time_zone', timeZone());
    return this.http
      .get<ApiResponse<ComplianceGaps>>(`${DOCUMENT_API}/compliance-gaps`, { params })
      .pipe(map((response) => response.data));
  }

  /** Multipart: `files` (repeated) plus the document fields. Success is 1100. */
  create(body: FormData): Observable<ApiResponse<DocumentRecord>> {
    return this.http.post<ApiResponse<DocumentRecord>>(DOCUMENT_API, body).pipe(settled());
  }

  /** Multipart; attached files are kept unless new ones are sent. Success is 1102. */
  update(id: number, body: FormData): Observable<ApiResponse<DocumentRecord>> {
    return this.http
      .patch<ApiResponse<DocumentRecord>>(DOCUMENT_API, body, { params: new HttpParams().set('id', id) })
      .pipe(settled());
  }

  /** Multipart with `expiry_date`; answers 1100 with the new current version. */
  renew(id: number, body: FormData): Observable<ApiResponse<DocumentRecord>> {
    return this.http
      .post<ApiResponse<DocumentRecord>>(`${DOCUMENT_API}/renew`, body, { params: new HttpParams().set('id', id) })
      .pipe(settled());
  }

  /** Soft delete. Success is 1105. */
  delete(id: number): Observable<ApiResponse<unknown>> {
    return this.http
      .delete<ApiResponse<unknown>>(DOCUMENT_API, { params: new HttpParams().set('id', id) })
      .pipe(settled());
  }

  /** Driver groups with their drivers; a driver document's entity_group_id is its group. */
  driverGroups(): Observable<DriverGroup[]> {
    return this.http
      .get<ListResponse<DriverGroup>>(`${DRIVER_API}/groups`)
      .pipe(map((response) => response.data?.data ?? []));
  }

  /** Active vehicles with their fleet; a vehicle document's entity_group_id is its fleet. */
  fleetVehicles(): Observable<FleetVehicle[]> {
    return this.http
      .get<ListResponse<NamedOption & { assigned_vehicles?: (NamedOption & { status?: number | string })[] | null }>>(FLEET_API)
      .pipe(
        map((response) =>
          (response.data?.data ?? []).flatMap((fleet) =>
            (fleet.assigned_vehicles ?? [])
              .filter((vehicle) => vehicle.status === undefined || Number(vehicle.status) === 1)
              .map(({ id, name }) => ({ id, name, fleetId: fleet.id })),
          ),
        ),
      );
  }
}

function timeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function listParams(query: DocumentQuery): HttpParams {
  let params = new HttpParams().set('limit', query.limit).set('offset', query.offset).set('time_zone', timeZone());
  if (query.search) params = params.set('search_text', query.search);
  if (query.type?.length) params = params.set('type', query.type.join(','));
  if (query.documentType?.length) params = params.set('document_type', query.documentType.join(','));
  if (query.status?.length) params = params.set('status', query.status.join(','));
  if (query.orderBy) params = params.set('order_by', query.orderBy).set('order', query.order ?? 'asc');
  return params;
}

/**
 * Write errors arrive as HTTP 400/401 with the usual envelope; they are passed on as responses so callers
 * check `status`, with `message` replaced by text chosen from the code (empty for unknown codes, so callers
 * fall back to their own wording).
 */
function settled<T>(): OperatorFunction<ApiResponse<T>, ApiResponse<T>> {
  return (source) =>
    source.pipe(
      catchError((error: HttpErrorResponse) => {
        const body = error.error as ApiResponse<T> | null;
        return body && typeof body === 'object' && typeof body.status === 'number'
          ? of(body)
          : throwError(() => error);
      }),
      map((response) =>
        (Object.values(DOCUMENT_STATUS) as number[]).includes(response.status)
          ? response
          : { ...response, message: errorText(response) },
      ),
    );
}

function errorText(response: ApiResponse<unknown>): string {
  // Field errors come in data.error; rule refusals (duplicate type, already renewed) only in message.
  if (response.status === 1001)
    return validationText((response.data as { error?: unknown } | null)?.error) || response.message || '';
  return ERROR_TEXT[response.status] ?? '';
}

/** `data.error` may be a sentence, a list, or field → messages. */
function validationText(error: unknown): string {
  if (typeof error === 'string') return error;
  if (Array.isArray(error)) return error.map(validationText).filter(Boolean).join(' ');
  if (error && typeof error === 'object') return Object.values(error).map(validationText).filter(Boolean).join(' ');
  return '';
}
