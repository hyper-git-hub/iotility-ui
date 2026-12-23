import { DataTableSkeleton, Drawer, ExportFormat, ExportMenu, PageHeader, Skeleton, lingerWhileClosing, StatCard } from '@iotility/shared-ui';
import { TabIndicator, apiErrorText } from '@iotility/shared-ui';
import { Component, DestroyRef, computed, effect, inject, linkedSignal, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import {
  DataTable,
  DataTableCellTemplate,
  DropdownOption,
  FilterBar,
  FilterChangeEvent,
  FilterDropdown,
  TableAction,
  TableColumn,
  TableRow,
} from '@iotility/shared-ui';
import { Subscription, catchError, debounceTime, distinctUntilChanged, map, of } from 'rxjs';
import {
  ComplianceEntityType,
  ComplianceGap,
  ComplianceGaps,
  DOCUMENT_STATUS,
  DocumentOrderBy,
  DocumentPage,
  DocumentQuery,
  DocumentRecord,
  DocumentSummary,
  DocumentsApiService,
} from '../../shared/services/documents-api.service';
import { ExportRunnerService } from '../../shared/services/export-runner.service';
import { FeedbackDialogBridgeService } from '../../shared/services/feedback-dialog-bridge.service';
import { DocumentCategory, DocumentStatus, ENTITY_BY_CATEGORY, FleetDocument, NOT_AVAILABLE, toFleetDocument } from './documents.data';
import { DocumentsCategoryStore } from './documents-category.store';
import { DocumentFormTarget, DocumentSaved, UploadDocumentForm } from './upload-document-form/upload-document-form';

const PAGE_SIZE = 20;
const ATTENTION_LIMIT = 12;
/** Entities with gaps fetched at once; the cards scroll, and anything beyond shows as "+N more". */
const GAP_ENTITY_LIMIT = 100;
/** Most placeholder rows shown while a page or filter change loads: a hint, not a wall. */
const SKELETON_ROWS = 6;

type SortId = 'updated' | 'expiry-asc' | 'expiry-desc' | 'issue-desc';
const SORTS: Record<SortId, { label: string; orderBy: DocumentOrderBy; order: 'asc' | 'desc' }> = {
  updated: { label: 'Recently updated', orderBy: 'updated_at', order: 'desc' },
  'expiry-asc': { label: 'Expiry date (soonest)', orderBy: 'expiry_date', order: 'asc' },
  'expiry-desc': { label: 'Expiry date (latest)', orderBy: 'expiry_date', order: 'desc' },
  'issue-desc': { label: 'Issue date (newest)', orderBy: 'issue_date', order: 'desc' },
};

interface GapRow {
  key: string;
  entityType: ComplianceEntityType;
  entityId: number;
  entityName: string;
  gap: ComplianceGap;
}

@Component({
  selector: 'app-documents-page',
  imports: [
    PageHeader,
    TabIndicator,
    DataTable,
    DataTableCellTemplate,
    DataTableSkeleton,
    Drawer,
    ExportMenu,
    FilterBar,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    Skeleton,
    StatCard,
    UploadDocumentForm,
  ],
  templateUrl: './documents-page.html',
  styleUrl: './documents-page.css',
})
export class DocumentsPage {
  private readonly api = inject(DocumentsApiService);
  private readonly feedback = inject(FeedbackDialogBridgeService);
  private readonly exporter = inject(ExportRunnerService);
  protected readonly exporting = signal<ExportFormat | null>(null);
  private readonly destroyRef = inject(DestroyRef);
  private listRequest?: Subscription;
  private overviewRequest?: Subscription;
  private gapsRequest?: Subscription;
  protected readonly pageSize = PAGE_SIZE;
  protected readonly category = inject(DocumentsCategoryStore).category;
  protected readonly status = signal<'all' | DocumentStatus>('all');
  protected readonly documentType = linkedSignal<'all' | DocumentCategory, string>({
    source: this.category,
    computation: () => 'all',
  });
  protected readonly sort = signal<SortId>('updated');
  protected readonly search = signal('');
  private readonly searchText = toSignal(
    toObservable(this.search).pipe(
      debounceTime(300),
      map((value) => value.trim()),
      distinctUntilChanged(),
    ),
    { initialValue: '' },
  );
  /** Back to the first page whenever the filters change. */
  protected readonly page = linkedSignal({
    source: () => [this.category(), this.status(), this.documentType(), this.sort(), this.searchText()],
    computation: () => 1,
  });
  private readonly query = computed<DocumentQuery>(() => {
    const category = this.category();
    const status = this.status();
    const documentType = this.documentType();
    const sort = SORTS[this.sort()];
    return {
      limit: PAGE_SIZE,
      offset: (this.page() - 1) * PAGE_SIZE,
      search: this.searchText(),
      type: category === 'all' ? [] : [ENTITY_BY_CATEGORY[category]],
      documentType: documentType === 'all' ? [] : [Number(documentType)],
      status: status === 'all' ? [] : [status],
      orderBy: sort.orderBy,
      order: sort.order,
    };
  });
  private readonly listing = signal<DocumentPage>({ count: 0, data: [] });
  protected readonly total = computed(() => this.listing().count);
  protected readonly loading = signal(true);
  /** Only the first load swaps in the whole-table skeleton; later loads keep the table and skeleton its rows. */
  protected readonly listLoaded = signal(false);
  protected readonly documents = computed(() => this.listing().data.map(toFleetDocument));
  protected readonly summary = signal<DocumentSummary | null>(null);
  // Cleared once: a refresh keeps the current figures on screen until the new ones arrive.
  protected readonly summaryLoading = signal(true);
  protected readonly attentionLoading = signal(true);
  private readonly attentionRecords = signal<DocumentRecord[]>([]);
  protected readonly attention = computed(() => this.attentionRecords().map(toFleetDocument));
  protected readonly attentionMore = computed(() =>
    Math.max(0, (this.summary()?.requiring_attention ?? 0) - this.attention().length),
  );
  private readonly types = toSignal(this.api.types().pipe(catchError(() => of(null))), { initialValue: null });
  /** Owners whose required documents the compliance section checks; the company has none. */
  protected readonly gapScope = computed<ComplianceEntityType[]>(() => {
    const category = this.category();
    return category === 'all' ? ['F', 'D'] : category === 'vehicle' ? ['F'] : category === 'driver' ? ['D'] : [];
  });
  protected readonly gaps = signal<ComplianceGaps | null>(null);
  /** Scope the current gaps belong to: a tab switch shows skeletons, a refresh of the same scope doesn't. */
  private readonly loadedGapScope = signal<string | null>(null);
  protected readonly gapsLoading = computed(
    () => this.gapScope().length > 0 && this.loadedGapScope() !== this.gapScope().join(),
  );
  protected readonly gapCards = computed(() => {
    const gaps = this.gaps();
    const loading = this.gapsLoading();
    return this.gapScope().map((entity) => {
      const entities = (gaps?.resp_data ?? []).filter((item) => item.entity_type === entity);
      const withGaps = gaps?.summary.by_entity_type?.[entity]?.entities_with_gaps ?? entities.length;
      return {
        entity,
        title: entity === 'F' ? 'Vehicles' : 'Drivers',
        icon: entity === 'F' ? 'truck' : 'user',
        loaded: gaps !== null && !loading,
        rows: entities.flatMap((item) =>
          item.gaps.map<GapRow>((gap) => ({
            key: `${entity}:${item.entity_id}:${gap.document_type}`,
            entityType: entity,
            entityId: item.entity_id,
            entityName: item.entity_name,
            gap,
          })),
        ),
        more: Math.max(0, withGaps - entities.length),
      };
    });
  });
  protected readonly complianceNote = computed(() => {
    if (!this.gapScope().length) return 'company documents have no required types';
    const summary = this.gaps()?.summary;
    if (!summary) return '— missing required documents';
    return `${summary.entities_with_gaps} with missing, expired or expiring required documents · ${summary.fully_compliant} fully compliant`;
  });
  protected readonly selected = signal<FleetDocument | null>(null);
  /** Drawer content stays rendered while the drawer animates shut. */
  protected readonly shownDocument = lingerWhileClosing(this.selected);
  /** Varied widths so placeholders read as text rather than a grid of bars. */
  protected readonly attentionSkeletons = ['13rem', '10.5rem', '14.5rem', '11.5rem'];
  protected readonly gapSkeletons = ['10rem', '8rem', '11.5rem', '9rem', '7.5rem'];
  protected readonly formOpen = signal(false);
  protected readonly formTarget = signal<DocumentFormTarget>({ mode: 'create' });
  /** Missing documents are not rows (they are compliance gaps), so the list filters on the three validities. */
  protected readonly statusOptions: DropdownOption[] = [
    { id: 'all', label: 'All statuses' },
    { id: 'valid', label: 'Valid' },
    { id: 'expiring', label: 'Expiring soon' },
    { id: 'expired', label: 'Expired' },
  ];
  protected readonly columns: TableColumn[] = [
    { key: 'document', label: 'Document' },
    { key: 'categoryLabel', label: 'Category' },
    { key: 'linkedTo', label: 'Linked To' },
    { key: 'issuedBy', label: 'Issued By' },
    { key: 'issueDate', label: 'Issue Date' },
    { key: 'expiry', label: 'Expiry' },
    { key: 'statusLabel', label: 'Status' },
    { key: 'actions', label: 'Actions', type: 'actions' },
  ];
  protected readonly columnLabels = this.columns.map((column) => column.label);
  /** `upload` renews the row's document. */
  protected readonly actions: TableAction[] = ['view', 'upload', 'edit', 'delete'];
  protected readonly counts = computed(() => {
    const summary = this.summary();
    const value = (count: number | undefined) => (summary ? (count ?? 0) : NOT_AVAILABLE);
    return {
      total: value(summary?.total),
      valid: value(summary?.valid),
      expiring: value(summary?.expiring),
      expired: value(summary?.expired),
      vehicle: value(summary?.by_type?.F),
      driver: value(summary?.by_type?.D),
      company: value(summary?.by_type?.C),
    };
  });
  protected readonly rows = computed<TableRow[]>(() => {
    // Placeholder rows keep the header and pagination in place while the next page loads.
    if (this.loading()) {
      const count = Math.min(this.listing().data.length || SKELETON_ROWS, SKELETON_ROWS);
      return Array.from({ length: count }, (_, index) => ({ id: `skeleton-${index}`, skeleton: true }));
    }
    return this.documents().map((item) => ({
      id: item.id,
      document: item.name,
      file: item.fileName,
      size: item.fileSize,
      category: item.category ?? '',
      categoryLabel: this.categoryLabel(item.category),
      linkedTo: item.linkedTo,
      issuedBy: item.issuedBy,
      issueDate: item.issueDate,
      expiry: item.expiryDate || 'No expiry',
      days: item.daysUntilExpiry ?? '',
      status: item.status,
      statusLabel: this.statusLabel(item.status),
      actions: '',
    }));
  });
  protected readonly filterDropdowns = computed<FilterDropdown[]>(() => {
    const category = this.category();
    const owner = category === 'all' ? null : ENTITY_BY_CATEGORY[category];
    const types = (this.types()?.document_types ?? []).filter((type) => !owner || type.applies_to.includes(owner));
    return [
      {
        id: 'status',
        ariaLabel: 'Filter by status',
        options: this.statusOptions,
        selected: this.status(),
        placeholder: 'All statuses',
        width: '11.875rem',
      },
      {
        id: 'documentType',
        ariaLabel: 'Filter by document type',
        options: [{ id: 'all', label: 'All document types' }, ...types.map((type) => ({ id: String(type.id), label: type.name }))],
        selected: this.documentType(),
        placeholder: 'All document types',
        width: '13rem',
      },
      {
        id: 'sort',
        ariaLabel: 'Sort documents',
        options: (Object.keys(SORTS) as SortId[]).map((id) => ({ id, label: SORTS[id].label })),
        selected: this.sort(),
        placeholder: SORTS.updated.label,
        width: '12rem',
      },
    ];
  });

  constructor() {
    let previous = this.category();
    effect(() => {
      const current = this.category();
      if (current !== previous) {
        this.selected.set(null);
        previous = current;
      }
    });
    effect(() => {
      const query = this.query();
      this.api.version();
      untracked(() => this.loadList(query));
    });
    effect(() => {
      this.api.version();
      untracked(() => this.loadOverview());
    });
    effect(() => {
      const scope = this.gapScope();
      this.api.version();
      untracked(() => this.loadGaps(scope));
    });
  }

  protected setStatus(value: 'all' | DocumentStatus): void {
    this.status.set(value);
  }
  protected chooseFilter(event: FilterChangeEvent): void {
    if (event.id === 'status') this.setStatus(event.option.id as 'all' | DocumentStatus);
    if (event.id === 'documentType') this.documentType.set(event.option.id);
    if (event.id === 'sort') this.sort.set(event.option.id as SortId);
  }
  protected clearFilters(): void {
    this.status.set('all');
    this.documentType.set('all');
    this.sort.set('updated');
    this.search.set('');
  }
  protected selectRow(row: TableRow): void {
    this.selected.set(this.selected()?.id === row['id'] ? null : this.find(row));
  }
  protected show(item: FleetDocument): void {
    this.selected.set(item);
  }
  protected find(row: TableRow): FleetDocument | null {
    return this.documents().find((item) => item.id === row['id']) ?? null;
  }
  protected tableAction(event: { action: TableAction; row: TableRow }): void {
    if (event.action === 'delete') {
      void this.remove(event.row);
      return;
    }
    const item = this.find(event.row);
    if (!item) return;
    if (event.action === 'upload') this.renew(item);
    if (event.action === 'edit') this.openForm({ mode: 'edit', record: item.record });
    if (event.action === 'view') this.show(item);
  }
  protected export(format: ExportFormat): void {
    const query = { ...this.query(), limit: Math.max(1, this.total()), offset: 0 };
    this.exporter.run(this.api.export(format, query), 'Documents', format, this.exporting);
  }

  protected openForm(target: DocumentFormTarget): void {
    this.formTarget.set(target);
    this.formOpen.set(true);
  }
  protected renew(item: FleetDocument): void {
    this.openForm({ mode: 'renew', id: item.id, title: `${item.name} for ${item.linkedTo}` });
  }
  /** A missing document is uploaded; an expired or expiring one is renewed. */
  protected resolveGap(row: GapRow): void {
    const { gap } = row;
    if (gap.document_id !== null && gap.issue !== 'missing') {
      this.openForm({ mode: 'renew', id: gap.document_id, title: `${gap.document_type_name} for ${row.entityName}` });
      return;
    }
    this.openForm({
      mode: 'create',
      preset: { entity: row.entityType, entityId: row.entityId, entityName: row.entityName, documentType: gap.document_type },
    });
  }
  protected saved(event: DocumentSaved): void {
    this.formOpen.set(false);
    const record = event.record;
    const selected = this.selected();
    // A renewal replaces the shown document with its new version.
    if (record && selected && (selected.id === record.id || selected.id === record.previous_version)) {
      this.selected.set(toFleetDocument(record));
    }
    this.api.changed();
  }
  /** Opens the uploaded file in a new tab. */
  protected viewFile(item: FleetDocument): void {
    if (item.fileUrls[0]) window.open(item.fileUrls[0], '_blank', 'noopener');
  }
  protected statusLabel(value: DocumentStatus): string {
    return { valid: 'Valid', expiring: 'Expiring Soon', expired: 'Expired' }[value] ?? NOT_AVAILABLE;
  }
  protected statusTone(value: DocumentStatus): string | null {
    return { valid: 'success', expiring: 'warning', expired: 'danger' }[value] ?? null;
  }
  protected categoryLabel(value: DocumentCategory | null): string {
    return value ? { vehicle: 'Vehicle', driver: 'Driver', company: 'Company' }[value] : NOT_AVAILABLE;
  }
  protected deadline(item: FleetDocument): string {
    return days(item.daysUntilExpiry);
  }
  protected gapLabel(gap: ComplianceGap): string {
    if (gap.issue === 'missing') return 'Missing';
    const left = days(gap.days_until_expiry);
    return gap.issue === 'expired' ? `Expired${left ? ` (${left})` : ''}` : `Expiring${left ? ` (${left})` : ''}`;
  }

  private loadList(query: DocumentQuery): void {
    this.listRequest?.unsubscribe();
    this.loading.set(true);
    this.listRequest = this.api
      .list(query)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.listing.set(page);
          this.loading.set(false);
          this.listLoaded.set(true);
          // Keep the drawer on the refreshed copy when the document is on this page.
          const selected = this.selected();
          const fresh = selected && this.documents().find((item) => item.id === selected.id);
          if (fresh) this.selected.set(fresh);
        },
        error: () => {
          this.listing.set({ count: 0, data: [] });
          this.loading.set(false);
          this.listLoaded.set(true);
        },
      });
  }

  private loadOverview(): void {
    this.overviewRequest?.unsubscribe();
    const attention: DocumentQuery = {
      limit: ATTENTION_LIMIT,
      offset: 0,
      status: ['expiring', 'expired'],
      orderBy: 'expiry_date',
      order: 'asc',
    };
    this.overviewRequest = new Subscription();
    this.overviewRequest.add(
      this.api
        .summary()
        .pipe(catchError(() => of(null)), takeUntilDestroyed(this.destroyRef))
        .subscribe((summary) => {
          this.summary.set(summary);
          this.summaryLoading.set(false);
        }),
    );
    this.overviewRequest.add(
      this.api
        .list(attention)
        .pipe(catchError(() => of({ count: 0, data: [] })), takeUntilDestroyed(this.destroyRef))
        .subscribe((page) => {
          this.attentionRecords.set(page.data);
          this.attentionLoading.set(false);
        }),
    );
  }

  private loadGaps(scope: ComplianceEntityType[]): void {
    this.gapsRequest?.unsubscribe();
    if (!scope.length) return;
    this.gapsRequest = this.api
      .complianceGaps(scope, GAP_ENTITY_LIMIT)
      .pipe(catchError(() => of(null)), takeUntilDestroyed(this.destroyRef))
      .subscribe((gaps) => {
        this.gaps.set(gaps);
        this.loadedGapScope.set(scope.join());
      });
  }

  private async remove(row: TableRow): Promise<void> {
    const confirmed = await this.feedback.open({
      type: 'warning',
      title: 'Delete document?',
      message: `${row['document']} for ${row['linkedTo']} will be removed from the document library.`,
      confirmText: 'Delete',
      cancelText: 'Cancel',
      showCancel: true,
    });
    if (!confirmed) return;
    const failed = (message?: string) =>
      void this.feedback.open({
        type: 'error',
        title: 'Unable to delete',
        message: message || 'The document could not be deleted. Please try again.',
        showCancel: false,
      });
    this.api
      .delete(Number(row['id']))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          if (response.status !== DOCUMENT_STATUS.deleted) return failed(response.message);
          if (this.selected()?.id === row['id']) this.selected.set(null);
          this.api.changed();
        },
        error: (error: unknown) => failed(apiErrorText(error)),
      });
  }
}

/** "12d left" / "3d overdue"; empty without an expiry date. */
function days(value: number | null): string {
  if (value === null) return '';
  return value < 0 ? `${Math.abs(value)}d overdue` : `${value}d left`;
}
