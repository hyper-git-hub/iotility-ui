import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { DropdownOption, FilterBar, FilterChangeEvent, FilterDropdown, StatCard, Toaster } from '@iotility/shared-ui';
import { TsPageHeader } from '../../../shared/ui/page-header/page-header';
import { TsIcon } from '../../../shared/ui/icon';
import { ListFoot } from '../../../shared/ui/list-foot/list-foot';
import { SmartBuildingStore } from '../workspace/sb-store';
import { Alert, AlertCategory, AlertSeverity } from '../workspace/sb.model';
import { SwipeAction, SwipeSide, TsSwipeRow } from '../../../shared/ui/swipe/ts-swipe-row';
import { TsCheck } from '../../../shared/ui/check/ts-check';
import { SEVERITY_LABEL, ago } from '../workspace/sb.format';
import { CATEGORY_META } from './alert-meta';
import { AlertDrawer } from './alert-drawer';
import { ThresholdEditor } from './threshold-editor';

const SEVERITY_RANK: Record<AlertSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

/**
 * Alerts & Events: fire, air quality, leaks, abnormal utility use, outages and occupancy breaches,
 * with severity, location, source, time, owner and status. Operators acknowledge, assign and resolve;
 * each alert traces back to its room and device.
 */
@Component({
  selector: 'app-alerts-page',
  imports: [FilterBar, TsPageHeader, StatCard, TsIcon, TsCheck, TsSwipeRow, ListFoot, AlertDrawer, ThresholdEditor],
  templateUrl: './alerts-page.html',
  styleUrl: './alerts-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlertsPage {
  private readonly toast = inject(Toaster);
  protected readonly store = inject(SmartBuildingStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly severityLabel = SEVERITY_LABEL;
  protected readonly categories = CATEGORY_META;
  protected readonly ago = ago;

  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly search = signal('');
  protected readonly status = signal('open');
  protected readonly severity = signal('all');
  protected readonly category = signal('all');
  protected readonly selectedId = signal<string | null>(null);
  protected readonly configOpen = signal(false);
  /** Rows rendered; grows by 30 and resets whenever the filters change. */
  protected readonly limit = signal(30);

  constructor() {
    effect(() => {
      const params = this.query();
      untracked(() => {
        this.status.set(params.get('status') ?? 'open');
        this.severity.set(params.get('severity') ?? 'all');
        this.category.set(params.get('category') ?? 'all');
        this.selectedId.set(params.get('alert'));
      });
    });
    effect(() => {
      this.search();
      this.status();
      this.severity();
      this.category();
      untracked(() => this.limit.set(30));
    });
  }

  protected readonly counts = computed(() => {
    const alerts = this.store.alerts();
    const dayAgo = this.store.now() - 86_400_000;
    return {
      open: alerts.filter((alert) => alert.status === 'active').length,
      critical: alerts.filter((alert) => alert.status !== 'resolved' && alert.severity === 'critical').length,
      acknowledged: alerts.filter((alert) => alert.status === 'acknowledged').length,
      unassigned: alerts.filter((alert) => alert.status !== 'resolved' && !alert.owner).length,
      resolved: alerts.filter((alert) => alert.status === 'resolved' && alert.history.some((event) => event.action === 'Resolved' && event.at > dayAgo)).length,
    };
  });

  protected readonly dropdowns = computed<FilterDropdown[]>(() => {
    const status: DropdownOption[] = [
      { id: 'open', label: 'Open & acknowledged' },
      { id: 'active', label: 'Open only' },
      { id: 'acknowledged', label: 'Acknowledged' },
      { id: 'resolved', label: 'Resolved' },
      { id: 'all', label: 'All statuses' },
    ];
    const severity: DropdownOption[] = [{ id: 'all', label: 'Any severity' }, ...(['critical', 'high', 'medium', 'low'] as AlertSeverity[]).map((id) => ({ id, label: SEVERITY_LABEL[id] }))];
    const category: DropdownOption[] = [{ id: 'all', label: 'All types' }, ...(Object.keys(CATEGORY_META) as AlertCategory[]).map((id) => ({ id, label: CATEGORY_META[id].label }))];
    return [
      { id: 'status', label: 'Status', options: status, selected: this.status(), mode: 'single', width: '12rem' },
      { id: 'severity', label: 'Severity', options: severity, selected: this.severity(), mode: 'single', width: '10rem' },
      { id: 'category', label: 'Type', options: category, selected: this.category(), mode: 'single', width: '12rem' },
    ];
  });

  protected readonly rows = computed(() => {
    const search = this.search().trim().toLowerCase();
    const status = this.status();
    return this.store
      .alerts()
      .filter((alert) => {
        if (status === 'open' && alert.status === 'resolved') return false;
        if (status !== 'open' && status !== 'all' && alert.status !== status) return false;
        if (this.severity() !== 'all' && alert.severity !== this.severity()) return false;
        if (this.category() !== 'all' && alert.category !== this.category()) return false;
        return !search || `${alert.title} ${alert.source} ${this.store.locationLabel(alert.floorId, alert.roomId)} ${alert.owner ?? ''}`.toLowerCase().includes(search);
      })
      .slice()
      .sort((a, b) => (a.status === 'resolved' ? 1 : 0) - (b.status === 'resolved' ? 1 : 0) || SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.createdAt - a.createdAt);
  });

  protected readonly visible = computed(() => this.rows().slice(0, this.limit()));

  protected filter(event: FilterChangeEvent): void {
    if (event.id === 'status') this.status.set(event.option.id);
    if (event.id === 'severity') this.severity.set(event.option.id);
    if (event.id === 'category') this.category.set(event.option.id);
    this.syncUrl();
  }

  protected clear(): void {
    this.search.set('');
    this.status.set('all');
    this.severity.set('all');
    this.category.set('all');
    this.syncUrl();
  }

  /** Touch: swipe a row right to acknowledge it, left to resolve it (operators only). */
  protected readonly ackAction: SwipeAction = { label: 'Acknowledge', icon: 'eye', tone: 'var(--color-info)' };
  protected readonly resolveAction: SwipeAction = { label: 'Resolve', icon: 'check', tone: 'var(--color-success)', check: true };

  protected swipe(alert: Alert, side: SwipeSide): void {
    if (side === 'start') {
      this.store.acknowledge(alert.id);
      this.toast.info('Acknowledged', alert.title);
    } else {
      this.store.resolve(alert.id);
      this.toast.success('Resolved', alert.title);
    }
  }

  protected open(id: string | null): void {
    this.selectedId.set(id);
    this.syncUrl();
  }

  protected quick(status: string, severity = 'all'): void {
    this.status.set(status);
    this.severity.set(severity);
    this.category.set('all');
    this.syncUrl();
  }

  private syncUrl(): void {
    const value = (current: string, fallback: string) => (current === fallback ? null : current);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { status: value(this.status(), 'open'), severity: value(this.severity(), 'all'), category: value(this.category(), 'all'), alert: this.selectedId() },
      replaceUrl: true,
    });
  }
}
