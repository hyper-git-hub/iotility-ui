import { ExportFormat, ExportMenu, PageHeader, TabIndicator, StatCard } from '@iotility/shared-ui';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ActivatedRoute, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Skeleton } from '@iotility/shared-ui';
import { ManualViolationForm } from './manual-violation-form/manual-violation-form';
import {
  ViolationPageSummary,
  ViolationScope,
  ViolationSummary,
  ViolationsApiService,
  violationDateRange,
} from '../../shared/services/violations-api.service';
import { ExportRunnerService } from '../../shared/services/export-runner.service';
import { formatViolationMoney } from './violations.data';
import { MaintenanceApiService } from '../../shared/services/maintenance-api.service';

/** Scope used before any tab has published one (same as All Violations' default: today). */
function defaultScope(): ViolationScope {
  return {
    ...violationDateRange('today'),
    time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    group: '0',
  };
}

@Component({
  selector: 'app-violations-page',
  imports: [TabIndicator, ExportMenu, ManualViolationForm, PageHeader, RouterLink, RouterLinkActive, RouterOutlet, Skeleton, StatCard],
  templateUrl: './violations-page.html',
  styleUrl: './violations-page.css',
})
export class ViolationsPage {
  private readonly api = inject(ViolationsApiService);
  private readonly exporter = inject(ExportRunnerService);
  private readonly route = inject(ActivatedRoute);
  /** The list's filters without paging/sort, as a string so a page change doesn't refetch the summary. */
  private readonly publishedScope = computed(() => {
    const filters = this.api.exportFilters();
    if (!filters) return null;
    const { offset, limit, order_by, order, ...scope } = filters;
    return JSON.stringify(scope);
  });
  /** Scope the cards describe: the last one the list published (kept while another tab is open). */
  private readonly summaryScope = signal<string | null>(null);
  private readonly refreshTick = signal(0);
  /** GET /violation/summary for summaryScope; 'failed' falls back to the list-derived pageSummary. */
  private readonly remote = signal<{ state: 'loading' | 'ready' | 'failed'; summary: ViolationSummary | null }>({
    state: 'loading',
    summary: null,
  });
  /** The account's currency, for fines the server sends without one (matches the Fines tab). */
  private readonly accountCurrency = inject(MaintenanceApiService).currency;
  /** The routed tab, so a saved manual violation can ask it to reload. */
  private activeTab: unknown = null;

  /** Server summary when it answered; otherwise the current derivation (total from the list, rest '—'). */
  protected readonly summary = computed<ViolationPageSummary>(() => {
    const fallback = this.api.pageSummary();
    const { state, summary } = this.remote();
    if (state !== 'ready' || !summary) return fallback;
    return {
      total: summary.total ?? fallback.total,
      critical: summary.critical ?? fallback.critical,
      pending: summary.pendingReview ?? fallback.pending,
      finesPending: summary.finesPending ?? fallback.finesPending,
      totalFines: summary.totalFines != null ? formatViolationMoney(summary.totalFines, summary.currency || this.accountCurrency()) : fallback.totalFines,
      scoreImpact: summary.scoreImpact ?? fallback.scoreImpact,
    };
  });
  // Card values become skeletons while the summary loads, or (fallback) while the list re-fetches;
  // all page text stays visible.
  protected readonly summaryLoading = computed(() => {
    const state = this.remote().state;
    return state === 'loading' || (state === 'failed' && this.api.pageSummaryLoading());
  });
  protected readonly manualViolationOpen = signal(false);
  protected readonly exporting = signal<ExportFormat | null>(null);
  /** Only the All Violations list publishes filters; there must be something in range to export. */
  protected readonly canExport = computed(
    () => !!this.api.exportFilters() && !this.summaryLoading() && Number(this.summary().total) > 0,
  );

  constructor() {
    effect(() => {
      const scope = this.publishedScope();
      if (scope) this.summaryScope.set(scope);
    });
    effect((onCleanup) => {
      const scope = this.summaryScope();
      this.refreshTick();
      this.api.summaryChanged();
      if (!scope) return;
      untracked(() => this.remote.update((current) => ({ ...current, state: 'loading' })));
      const subscription = this.api.getSummary(JSON.parse(scope) as ViolationScope).subscribe({
        next: (summary) => this.remote.set({ state: 'ready', summary }),
        error: () => this.remote.set({ state: 'failed', summary: null }),
      });
      onCleanup(() => subscription.unsubscribe());
    });
  }

  protected tabActivated(component: unknown): void {
    this.activeTab = component;
    // All Violations publishes its own scope once its filters are ready; other tabs opened first get
    // the default (today) so the cards aren't left empty.
    if (this.route.firstChild?.snapshot.routeConfig?.path !== 'all' && !this.summaryScope()) {
      this.summaryScope.set(JSON.stringify(defaultScope()));
    }
  }

  protected tabDeactivated(): void {
    this.activeTab = null;
  }

  /** The form saved the violation on the server: close it, reload the open tab and the cards. */
  protected manualViolationCreated(): void {
    this.manualViolationOpen.set(false);
    const tab = this.activeTab as { refresh?: () => void } | null;
    if (typeof tab?.refresh === 'function') tab.refresh();
    this.refreshTick.update((tick) => tick + 1);
  }

  protected export(format: ExportFormat): void {
    const filters = this.api.exportFilters();
    if (!filters) return;
    // Every record in the filtered range, not just the page on screen.
    const all = { ...filters, offset: 0, limit: Math.max(Number(this.summary().total) || 0, filters.limit) };
    const request = format === 'pdf' ? this.api.exportPdf(all) : this.api.exportXls(all);
    this.exporter.run(request, 'Violations', format, this.exporting);
  }
}
