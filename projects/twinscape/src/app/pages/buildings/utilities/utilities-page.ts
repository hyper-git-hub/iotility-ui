import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { BarChart, ChartCard, ChartSeries, LineChart, Segmented, Toaster, Tooltip } from '@iotility/shared-ui';
import { TsPageHeader } from '../../../shared/ui/page-header/page-header';
import { TsIcon, segmentIcon } from '../../../shared/ui/icon';
import { ListFoot } from '../../../shared/ui/list-foot/list-foot';
import { SmartBuildingStore } from '../workspace/sb-store';
import { WorkspaceLinks } from '../workspace/sb-links';
import { UsagePoint, Utility } from '../workspace/sb.model';
import { PERIODS, UTILITY_META, gapCount, meteredBands, sumSeries, usageSeries } from '../workspace/sb.utilities';
import { ago, grouped } from '../workspace/sb.format';
import { buildingBySlug } from '../buildings.data';
import { EsgCard } from '../components/esg-card/esg-card';
import { pdfPending } from '../../../shared/export/pdf-pending';

const UTILITIES: Utility[] = ['electricity', 'water', 'gas'];
const BAND_COLORS = ['#7c3aed', '#0ea5e9', '#f59e0b', '#21a179'];

/**
 * Utilities & Reports: electricity, water and gas over the chosen period, with units and the
 * period always named. Floors or zones are compared only where the meters support it, device
 * consumption only where a sub-meter measures it, and gaps in readings are flagged, never drawn as zero.
 */
@Component({
  selector: 'app-utilities-page',
  imports: [RouterLink, Tooltip, ChartCard, LineChart, BarChart, TsPageHeader, Segmented, TsIcon, ListFoot, EsgCard],
  templateUrl: './utilities-page.html',
  styleUrl: './utilities-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UtilitiesPage {
  protected readonly store = inject(SmartBuildingStore);
  /** The building's ESG figures (from its portfolio record); grounds and campus sites have none. */
  protected readonly esg = computed(() => buildingBySlug(this.store.buildingSlug())?.esg ?? null);
  protected readonly links = inject(WorkspaceLinks);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(Toaster);
  protected readonly ago = ago;

  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly utility = signal<Utility>('electricity');
  protected readonly utilityOptions = UTILITIES.map((id) => ({ id, label: UTILITY_META[id].label, ...segmentIcon(UTILITY_META[id].icon) }));

  constructor() {
    effect(() => {
      const value = this.query().get('utility') as Utility | null;
      untracked(() => {
        if (value && UTILITIES.includes(value)) this.utility.set(value);
      });
    });
  }

  protected readonly meta = computed(() => UTILITY_META[this.utility()]);
  protected readonly decimals = computed(() => (this.utility() === 'electricity' ? 0 : 1));
  protected readonly period = computed(() => PERIODS.find((period) => period.id === this.store.period()) ?? PERIODS[0]);
  /** e.g. "Last 7 days, daily · 1 Dec – 7 Dec 2026 · GST · UTC+4" */
  protected readonly periodRange = computed(() => {
    const points = this.series();
    const range = points.length ? `${points[0].label} – ${points[points.length - 1].label}` : '';
    return [this.period().long, range, this.store.site().zoneLabel].filter(Boolean).join(' · ');
  });

  /** Changes once a minute, so charts redraw when a reading lands, not on every clock tick. */
  private readonly minute = computed(() => Math.floor(this.store.now() / 60_000) * 60_000);
  protected readonly series = computed(() => usageSeries(this.store.site(), this.utility(), this.store.period(), 1, this.minute()));
  protected readonly categories = computed(() => this.series().map((point) => point.label));
  protected readonly gaps = computed(() => gapCount(this.series()));
  protected readonly useBars = computed(() => this.store.period() === '7d' || this.store.period() === '12m');

  protected readonly stats = computed(() => {
    const points = this.series();
    const measured = points.filter((point) => point.value !== null);
    const total = sumSeries(points);
    const peak: UsagePoint | undefined = measured.reduce<UsagePoint | undefined>((best, point) => ((point.value ?? 0) > (best?.value ?? -1) ? point : best), undefined);
    const low: UsagePoint | undefined = measured.reduce<UsagePoint | undefined>((best, point) => ((point.value ?? 0) < (best?.value ?? Infinity) ? point : best), undefined);
    const unit = this.store.period() === 'today' ? 'hour' : this.store.period() === '12m' ? 'month' : 'day';
    return { total, average: measured.length ? total / measured.length : 0, unit, peak, low, coverage: points.length ? measured.length / points.length : 1 };
  });

  protected readonly trendSeries = computed<ChartSeries[]>(() => [
    { name: `${this.meta().label} (${this.meta().unit})`, data: this.series().map((point) => point.value), color: this.meta().color },
  ]);

  /** Floor bands or zones, only where meters separate them. */
  protected readonly bands = computed(() => {
    const site = this.store.site();
    const now = this.minute();
    return meteredBands(site, this.utility()).map((band, index) => {
      const points = usageSeries(site, this.utility(), this.store.period(), band.share, now);
      return { ...band, points, total: sumSeries(points), gaps: gapCount(points), color: BAND_COLORS[index % BAND_COLORS.length] };
    });
  });
  protected readonly bandMax = computed(() => Math.max(1, ...this.bands().map((band) => band.total)));
  protected readonly bandSeries = computed<ChartSeries[]>(() => this.bands().map((band) => ({ name: band.label, data: band.points.map((point) => point.value), color: band.color })));

  /** Sub-meters that measure this utility; their readings are today's. */
  protected readonly meters = computed(() => {
    const type = `${this.utility()}-meter`;
    const meters = this.store.devices().filter((device) => device.type === type);
    const max = Math.max(1, ...meters.map((device) => device.state.reading ?? 0));
    return meters
      .map((device) => ({ device, share: (device.state.reading ?? 0) / max, location: this.store.locationLabel(device.floorId, device.roomId) }))
      .sort((a, b) => {
        if (a.device.connectivity !== b.device.connectivity) return a.device.connectivity === 'offline' ? -1 : 1;
        return (b.device.state.reading ?? 0) - (a.device.state.reading ?? 0);
      });
  });
  protected readonly meterLimit = signal(10);

  protected setUtility(id: string): void {
    this.utility.set(id as Utility);
    this.meterLimit.set(10);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { utility: id }, replaceUrl: true });
  }

  protected format(value: number | null | undefined): string {
    return value === null || value === undefined ? '—' : grouped(value, this.decimals());
  }

  /** Downloads the period's series (and floor bands where metered) as CSV; gaps stay empty, not zero. */
  protected exportCsv(): void {
    const meta = this.meta();
    const bands = this.bands();
    const header = ['Period', `${meta.label} total (${meta.unit})`, ...bands.map((band) => `${band.label} (${meta.unit})`)];
    const rows = this.series().map((point, index) => [point.label, point.value ?? '', ...bands.map((band) => band.points[index]?.value ?? '')]);
    const csv = [`# ${this.store.site().name} · ${meta.label} · ${this.periodRange()}`, header.join(','), ...rows.map((row) => row.join(','))].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${this.store.site().slug}-${this.utility()}-${this.store.period()}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  /** PDF export waits on the backend. */
  protected exportPdf(): void {
    pdfPending(this.toast);
  }
}
