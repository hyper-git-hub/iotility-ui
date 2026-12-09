import { DocumentEntityType, DocumentRecord, DocumentValidity } from '../../shared/services/documents-api.service';
import { NOT_AVAILABLE, displayDate, text } from '../maintenance/maintenance.data';

export type DocumentCategory = 'vehicle' | 'driver' | 'company';
export type DocumentStatus = DocumentValidity;

export interface FleetDocument {
  id: number;
  name: string;
  fileName: string;
  /** Full URLs of the uploaded files. */
  fileUrls: string[];
  fileSize: string;
  category: DocumentCategory | null;
  linkedTo: string;
  issuedBy: string;
  issueDate: string;
  /** Empty when the document does not expire. */
  expiryDate: string;
  daysUntilExpiry: number | null;
  status: DocumentStatus;
  documentNumber: string;
  uploadedBy: string;
  notes?: string;
  /** The API row, for editing and renewing. */
  record: DocumentRecord;
}

export { NOT_AVAILABLE };

const CATEGORY_BY_TYPE: Record<DocumentEntityType, DocumentCategory> = { D: 'driver', F: 'vehicle', C: 'company' };
export const ENTITY_BY_CATEGORY: Record<DocumentCategory, DocumentEntityType> = { driver: 'D', vehicle: 'F', company: 'C' };

export function toFleetDocument(record: DocumentRecord): FleetDocument {
  const fileUrls = (record.document_files ?? []).filter(Boolean);
  const names = fileUrls.map(fileName);
  const bytes = (record.document_file_sizes ?? []).reduce((total, size) => total + (Number(size) || 0), 0);
  return {
    id: record.id,
    name: text(record.document_type_name),
    fileName: names.length > 1 ? `${names[0]} (+${names.length - 1} more)` : (names[0] ?? NOT_AVAILABLE),
    fileUrls,
    fileSize: bytes ? fileSize(bytes) : NOT_AVAILABLE,
    category: CATEGORY_BY_TYPE[record.type] ?? null,
    linkedTo: text(record.entity_name || (record.type === 'C' ? 'Company' : null)),
    issuedBy: text(record.issued_by),
    issueDate: displayDate(record.issue_date),
    expiryDate: record.expiry_date ? displayDate(record.expiry_date) : '',
    daysUntilExpiry: record.days_until_expiry,
    status: record.status,
    documentNumber: text(record.document_number),
    uploadedBy: text(record.uploaded_by_user),
    notes: record.notes?.trim() || undefined,
    record,
  };
}

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Last path segment of a file URL, decoded, without any query string. */
function fileName(url: string): string {
  const segment = url.split('?')[0].split('/').filter(Boolean).pop() ?? url;
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
