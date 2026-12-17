import { NgTemplateOutlet } from '@angular/common';
import {
  AfterViewInit,
  Component,
  Directive,
  ElementRef,
  NgZone,
  OnDestroy,
  TemplateRef,
  computed,
  contentChild,
  contentChildren,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Dropdown, DropdownOption } from '../dropdown/dropdown';
import { Tooltip } from '../tooltip/tooltip';
import { ExportMenu } from '../export-menu/export-menu';
import { ExportFormat } from '../export-menu/export-file';
import { DataTablePagination } from './data-table-pagination';

export interface DataTablePaginationConfig {
  totalItems: number;
  pageSize: number;
  page: number;
  loading?: boolean;
}
export type TableColumnType =
  | 'text'
  | 'user'
  | 'email'
  | 'date'
  | 'status'
  | 'priority'
  | 'tasks'
  | 'actions'
  | 'vehicle'
  | 'fleet'
  | 'fuel'
  | 'mot'
  | 'alert'
  | 'score'
  | 'violations'
  | 'categories';
export interface TableColumn {
  key: string;
  label: string;
  type?: TableColumnType;
  secondaryKey?: string;
  imageKey?: string;
  widthClass?: string;
  clickable?: boolean;
  clickableWhenKey?: string;
}
export type TableRow = Record<string, string | number | boolean>;
export type TableAction = 'view' | 'upload' | 'map' | 'phone' | 'history' | 'edit' | 'delete' | 'dispatch';
export interface ExpandedRowContext {
  $implicit: TableRow;
  row: TableRow;
}
@Directive({ selector: 'ng-template[tableExpandedRow]' })
export class DataTableExpandedRow {
  readonly template = inject<TemplateRef<ExpandedRowContext>>(TemplateRef);
}
@Directive({ selector: 'ng-template[tableBottomPanel]' })
export class DataTableBottomPanel {
  readonly template = inject<TemplateRef<unknown>>(TemplateRef);
}
export interface TableCellContext {
  $implicit: TableRow;
  row: TableRow;
  column: TableColumn;
}
@Directive({ selector: 'ng-template[tableCell]' })
export class DataTableCellTemplate {
  readonly key = input.required<string>({ alias: 'tableCell' });
  readonly template = inject<TemplateRef<TableCellContext>>(TemplateRef);
}
@Component({
  selector: 'shared-data-table',
  imports: [DataTablePagination, Dropdown, ExportMenu, NgTemplateOutlet, Tooltip],
  templateUrl: './data-table.html',
  styleUrl: './data-table.css',
  // The card header already renders the title, so keep it out of the browser's native tooltip.
  host: { '[attr.title]': 'null' },
})
export class DataTable implements AfterViewInit, OnDestroy {
  readonly title = input('Data');
  readonly subtitle = input('');
  readonly columns = input.required<TableColumn[]>();
  readonly rows = input.required<TableRow[]>();
  readonly searchPlaceholder = input('Search');
  readonly emptyMessage = input('No matching records found.');
  readonly primaryActionLabel = input('Add new');
  readonly headerActionLabel = input('');
  readonly headerFilterOptions = input<DropdownOption[]>([]);
  readonly headerFilterSelected = input<string[]>([]);
  readonly headerFilterTitle = input('Filter');
  readonly headerFilterLabel = input('Filters');
  readonly showToolbar = input(true);
  /** Hides just the toolbar search box, for pages that own search in a filter bar. */
  readonly showSearch = input(true);
  readonly showHeader = input(true);
  /** Opt-in: shows the shared Export menu; the page handles (exportFormat) and passes back [exporting]. */
  readonly showExport = input(false);
  readonly exportFormats = input<ExportFormat[]>(['xls', 'pdf']);
  readonly exporting = input<ExportFormat | null>(null);
  readonly showPrimaryAction = input(true);
  readonly clientSideSearch = input(true);
  readonly actions = input<TableAction[]>([]);
  readonly rowsClickable = input(false);
  readonly expandableRows = input(false);
  /**
   * The row whose details are open (a drawer or panel), highlighted with the accent bar. Bind it, even
   * to null, on tables whose rows open or select something in place: only those rows get the bar.
   * Rows that just navigate away leave it unbound and get the hover tint without the bar.
   */
  readonly selectedRowId = input<string | number | null | undefined>(undefined);
  /** Rows that open, select or expand in place show the accent bar on hover and while selected. */
  protected readonly rowsSelectable = computed(() => this.expandableRows() || this.selectedRowId() !== undefined);
  readonly rowIdentityKey = input('id');
  readonly viewportHeight = input<number | null>(null);
  readonly cardHeight = input<number | null>(null);
  readonly minTableWidth = input(760);
  readonly bodyBottomPadding = input(0);
  readonly showBottomPanel = input(true);
  readonly pagination = input<DataTablePaginationConfig | null>(null);
  readonly clientSidePagination = input(false);
  readonly pageChange = output<number>();
  readonly primaryAction = output<void>();
  readonly exportFormat = output<ExportFormat>();
  readonly searchChange = output<string>();
  readonly headerFilterChange = output<DropdownOption>();
  readonly rowAction = output<{ action: TableAction; row: TableRow }>();
  readonly rowSelected = output<TableRow>();
  readonly cellSelected = output<{ column: TableColumn; row: TableRow }>();
  readonly rowExpanded = output<TableRow | null>();
  readonly scrollEnd = output<void>();
  private readonly expandedTemplate = contentChild(DataTableExpandedRow);
  private readonly bottomPanel = contentChild(DataTableBottomPanel);
  private readonly cellTemplates = contentChildren(DataTableCellTemplate);
  protected readonly expandedRowIdentity = signal<string | null>(null);
  private readonly tableBody = viewChild.required<ElementRef<HTMLElement>>('tableBody');
  protected readonly searchTerm = signal('');
  protected readonly bodyHeight = signal<number | null>(null);
  protected readonly heightReady = signal(false);
  private resizeObserver?: ResizeObserver;
  private readonly zone = inject(NgZone);
  private scrollEndAtHeight = -1;
  private readonly onScroll = (): void => {
    const element = this.tableBody().nativeElement;
    const nearEnd = element.scrollHeight - element.scrollTop - element.clientHeight <= 160;
    if (!nearEnd) {
      this.scrollEndAtHeight = -1; // scrolled away: allow a retry (e.g. after a failed load)
      return;
    }
    if (this.scrollEndAtHeight === element.scrollHeight) return;
    this.scrollEndAtHeight = element.scrollHeight;
    this.zone.run(() => this.scrollEnd.emit());
  };
  protected readonly filteredRows = computed(() => {
    if (!this.clientSideSearch()) return this.rows();
    const q = this.searchTerm().trim().toLowerCase();
    return q
      ? this.rows().filter((r) => Object.values(r).some((v) => String(v).toLowerCase().includes(q)))
      : this.rows();
  });
  protected readonly displayedRows = computed(() => {
    const rows = this.filteredRows();
    const pagination = this.pagination();
    if (!this.clientSidePagination() || !pagination) return rows;
    const start = (pagination.page - 1) * pagination.pageSize;
    return rows.slice(start, start + pagination.pageSize);
  });
  protected readonly resolvedBodyHeight = computed(
    () => this.viewportHeight() ?? this.bodyHeight(),
  );
  protected updateSearch(e: Event): void {
    const value = (e.target as HTMLInputElement).value;
    this.searchTerm.set(value);
    this.searchChange.emit(value);
  }
  protected statusClass(v: unknown): string {
    const value = String(v).toLowerCase();
    if (/^\d+\s+available$/.test(value)) return 'status-available';
    return `status-${value.replaceAll(' ', '-')}`;
  }
  protected actionLabel(action: TableAction): string {
    return action.charAt(0).toUpperCase() + action.slice(1);
  }
  protected priorityClass(v: unknown): string {
    return `priority-${String(v).toLowerCase().replaceAll(' ', '-')}`;
  }
  protected taskProgress(v: unknown): number {
    const [completed, total] = String(v).split('/').map(Number);
    return total > 0 ? Math.min(100, Math.max(0, (completed / total) * 100)) : 0;
  }
  protected motClass(v: unknown): string {
    const value = String(v).toLowerCase();
    return value === 'expired' || Number.parseInt(value, 10) <= 30
      ? 'mot-danger'
      : Number.parseInt(value, 10) <= 90
        ? 'mot-warning'
        : 'mot-success';
  }
  protected scoreClass(value: unknown): string {
    const score = Number(value);
    return score >= 90 ? 'score-high' : score >= 75 ? 'score-medium' : 'score-low';
  }
  protected violationsClass(value: unknown): string {
    const count = Number(value);
    return count > 10 ? 'violations-high' : count > 5 ? 'violations-medium' : 'violations-low';
  }
  protected categoryValues(value: unknown): string[] {
    return String(value).split(',').map((item) => item.trim()).filter(Boolean);
  }
  protected useFallbackImage(event: Event): void {
    const image = event.target as HTMLImageElement;
    image.onerror = null;
    image.src = 'assets/fleetpoint/vehicle.svg';
  }
  protected selectCell(event: Event, column: TableColumn, row: TableRow): void {
    if (!this.isCellClickable(column, row)) return;
    event.stopPropagation();
    this.cellSelected.emit({ column, row });
  }
  protected isCellClickable(column: TableColumn, row: TableRow): boolean {
    return Boolean(column.clickable && (!column.clickableWhenKey || row[column.clickableWhenKey]));
  }
  protected isSelectedRow(row: TableRow): boolean {
    const selected = this.selectedRowId();
    return selected !== null && selected !== undefined && String(row[this.rowIdentityKey()]) === String(selected);
  }
  protected isExpandedRow(row: TableRow): boolean {
    return this.expandedRowIdentity() === String(row[this.rowIdentityKey()]);
  }
  protected selectRow(row: TableRow): void {
    if (this.expandableRows()) {
      const next = this.isExpandedRow(row) ? null : String(row[this.rowIdentityKey()]);
      this.expandedRowIdentity.set(next);
      this.rowExpanded.emit(next === null ? null : row);
    }
    if (this.rowsClickable()) this.rowSelected.emit(row);
  }
  protected expandedRowTemplate(): TemplateRef<ExpandedRowContext> | null {
    return this.expandedTemplate()?.template ?? null;
  }
  protected bottomPanelTemplate(): TemplateRef<unknown> | null {
    return this.bottomPanel()?.template ?? null;
  }
  /** Looked up per cell on every check, so it reads a prebuilt map instead of searching the templates. */
  private readonly cellTemplateByKey = computed(
    () => new Map(this.cellTemplates().map((item) => [item.key(), item.template] as const)),
  );
  protected cellTemplate(key: string): TemplateRef<TableCellContext> | null {
    return this.cellTemplateByKey().get(key) ?? null;
  }
  ngAfterViewInit(): void {
    const element = this.tableBody().nativeElement;
    this.bodyHeight.set(element.getBoundingClientRect().height);
    this.resizeObserver = new ResizeObserver(([entry]) => {
      this.bodyHeight.set(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height);
    });
    this.resizeObserver.observe(element);
    // Scroll is listened to outside Angular: a template (scroll) binding ran change detection for the
    // whole page on every scroll frame. Re-enter only when nearing the end, once per content height.
    this.zone.runOutsideAngular(() => element.addEventListener('scroll', this.onScroll, { passive: true }));
    requestAnimationFrame(() => this.heightReady.set(true));
  }
  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    this.tableBody().nativeElement.removeEventListener('scroll', this.onScroll);
  }
}
