import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { DropdownOption, FilterBar, FilterChangeEvent, FilterDropdown, StatCard } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { ListFoot } from '../../../shared/ui/list-foot/list-foot';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { AssetDrawer } from '../workspace/asset-drawer';
import { AlertKind, AlertSeverity } from '../workspace/at.model';
import { ALERT_KIND, SEVERITY, ago } from '../workspace/at.format';
import { AtAlertDrawer } from './at-alert-drawer';

const PAGE = 30;

/**
 * Alerts raised by the tracking rules: zone breaches, wandering patients, missing tags, overdue
 * returns, service, warranty, WMS conflicts, readers and contracts. Each is handled per occurrence:
 * acknowledged, snoozed or resolved, and it opens again if the condition returns.
 */
@Component({
  selector: 'app-at-alerts-page',
  imports: [FilterBar, StatCard, TsIcon, ListFoot, AtPageHeader, AssetDrawer, AtAlertDrawer],
  templateUrl: './at-alerts-page.html',
  styleUrls: ['../workspace/at-shared.css', './at-alerts-page.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtAlertsPage {
  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly kindMeta = ALERT_KIND;
  protected readonly severityMeta = SEVERITY;
  protected readonly ago = ago;

  protected readonly search = signal('');
  protected readonly status = signal('open');
  protected readonly severity = signal('all');
  protected readonly kind = signal('all');
  protected readonly selectedId = signal<string | null>(null);
  protected readonly assetId = signal<string | null>(null);
  protected readonly limit = signal(PAGE);

  constructor() {
    effect(() => {
      const params = this.query();
      untracked(() => {
        this.status.set(params.get('status') ?? 'open');
        this.severity.set(params.get('severity') ?? 'all');
        this.kind.set(params.get('kind') ?? 'all');
        this.selectedId.set(params.get('alert'));
      });
    });
    effect(() => {
      this.search();
      this.status();
      this.severity();
      this.kind();
      untracked(() => this.limit.set(PAGE));
    });
  }

  protected readonly counts = computed(() => {
    const alerts = this.store.alerts();
    return {
      open: alerts.filter((alert) => alert.status === 'open').length,
      critical: alerts.filter((alert) => alert.status === 'open' && alert.severity === 'critical').length,
      acknowledged: alerts.filter((alert) => alert.status === 'acknowledged').length,
      resolved: alerts.filter((alert) => alert.status === 'resolved').length,
    };
  });

  /** Kinds that can fire in this facility: clinical ones in hospitals, client ones in warehouses. */
  private readonly kinds = computed(() =>
    (Object.keys(ALERT_KIND) as AlertKind[]).filter((kind) => (this.store.kind() === 'hospital' ? kind !== 'wms' && kind !== 'contract' : kind !== 'wander')),
  );

  protected readonly dropdowns = computed<FilterDropdown[]>(() => {
    const status: DropdownOption[] = [
      { id: 'open', label: 'Open' },
      { id: 'acknowledged', label: 'Acknowledged' },
      { id: 'resolved', label: 'Resolved' },
      { id: 'all', label: 'All statuses' },
    ];
    const severity: DropdownOption[] = [{ id: 'all', label: 'Any severity' }, ...(Object.keys(SEVERITY) as AlertSeverity[]).map((id) => ({ id, label: SEVERITY[id] }))];
    const kind: DropdownOption[] = [{ id: 'all', label: 'All types' }, ...this.kinds().map((id) => ({ id, label: ALERT_KIND[id].label }))];
    return [
      { id: 'status', label: 'Status', options: status, selected: this.status(), mode: 'single', width: '11rem' },
      { id: 'severity', label: 'Severity', options: severity, selected: this.severity(), mode: 'single', width: '10rem' },
      { id: 'kind', label: 'Type', options: kind, selected: this.kind(), mode: 'single', width: '13rem' },
    ];
  });

  protected readonly rows = computed(() => {
    const search = this.search().trim().toLowerCase();
    return this.store.alerts().filter((alert) => {
      if (this.status() !== 'all' && alert.status !== this.status()) return false;
      if (this.severity() !== 'all' && alert.severity !== this.severity()) return false;
      if (this.kind() !== 'all' && alert.kind !== this.kind()) return false;
      return !search || `${alert.title} ${alert.detail} ${this.store.zoneName(alert.zoneId)} ${alert.handledBy ?? ''}`.toLowerCase().includes(search);
    });
  });

  protected readonly visible = computed(() => this.rows().slice(0, this.limit()));

  protected filter(event: FilterChangeEvent): void {
    const set = { status: this.status, severity: this.severity, kind: this.kind }[event.id];
    set?.set(event.option.id);
    this.syncUrl();
  }

  protected quick(status: string, severity = 'all'): void {
    this.status.set(status);
    this.severity.set(severity);
    this.kind.set('all');
    this.syncUrl();
  }

  protected clear(): void {
    this.search.set('');
    this.quick('all');
  }

  protected open(id: string | null): void {
    this.selectedId.set(id);
    this.syncUrl();
  }

  /** The alert drawer hands over to the asset's record. */
  protected openAsset(id: string): void {
    this.open(null);
    this.assetId.set(id);
  }

  private syncUrl(): void {
    const value = (signal: string, fallback: string) => (signal === fallback ? null : signal);
    void this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParams: { status: value(this.status(), 'open'), severity: value(this.severity(), 'all'), kind: value(this.kind(), 'all'), alert: this.selectedId() },
    });
  }
}
