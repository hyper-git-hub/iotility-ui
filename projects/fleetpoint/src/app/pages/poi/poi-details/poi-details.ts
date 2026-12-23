import { Component, DestroyRef, computed, effect, inject, input, linkedSignal, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { Skeleton, Drawer, apiErrorText } from '@iotility/shared-ui';
import { Subscription, catchError, of } from 'rxjs';
import { GeozonesApiService } from '../../../shared/services/geozones-api.service';
import {
  PoiApiRecord,
  PoiStatistics,
  PoiStatisticsPeriod,
  PoiStatisticsRow,
  PoiVisitRecord,
  PoisApiService,
  territoryCentre,
  territoryPoints,
} from '../../../shared/services/pois-api.service';
import { RoutesApiService } from '../../../shared/services/routes-api.service';
import { NOT_AVAILABLE } from '../../maintenance/maintenance.data';

/** What the POI page hands the drawer: the record plus the figures it already loaded. */
export interface PoiDetailsData {
  source: PoiApiRecord;
  /** Visual type, for the icon and badge colours. */
  type: string;
  typeName: string;
  iconPaths: string[];
  today?: PoiStatisticsRow;
  week?: PoiStatisticsRow;
}

interface VisitRow {
  id: number;
  vehicle: string;
  driver: string;
  date: string;
  time: string;
  dwell: string;
  inside: boolean;
  breach: boolean;
}

const VISIT_PAGE = 20;
/** Types whose visits are violations rather than service stops. */
const RESTRICTED_TYPES = new Set(['exclusion', 'unsafe']);

function minutes(value: number | null | undefined): string {
  if (value == null) return NOT_AVAILABLE;
  const total = Math.round(value);
  return total < 60 ? `${total} min` : `${Math.floor(total / 60)}h ${total % 60}m`;
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function toVisitRow(visit: PoiVisitRecord): VisitRow {
  const inside = visit.status === 'inside';
  const exit = visit.status === 'completed' && visit.exit_time ? clock(visit.exit_time) : inside ? 'now' : 'no exit';
  return {
    id: visit.id,
    vehicle: visit.vehicle_name?.trim() || `Vehicle ${visit.vehicle}`,
    driver: visit.driver_name?.trim() || 'No driver',
    date: new Date(visit.entry_time).toLocaleDateString([], { day: 'numeric', month: 'short' }),
    time: `${clock(visit.entry_time)} – ${exit}`,
    dwell: minutes(visit.dwell_minutes),
    inside,
    breach: visit.sla_breach,
  };
}

/** Everything about one POI: live figures, visit history by period, rules, location, assignment and notes. */
@Component({
  selector: 'app-poi-details',
  imports: [Drawer, Skeleton],
  templateUrl: './poi-details.html',
  styleUrl: './poi-details.css',
})
export class PoiDetails {
  readonly open = input(false);
  /** Kept by the page while the drawer animates shut, so the content does not empty mid-slide. */
  readonly poi = input<PoiDetailsData | null>(null);
  readonly closed = output<void>();
  readonly edit = output<PoiApiRecord>();

  private readonly api = inject(PoisApiService);
  private readonly geozones = inject(GeozonesApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly fleets = toSignal(inject(RoutesApiService).fleets(), { initialValue: [] });
  private visitsRequest?: Subscription;
  private geozoneRequest?: Subscription;
  private monthRequest?: Subscription;

  protected readonly periods: { id: PoiStatisticsPeriod; label: string }[] = [
    { id: 'today', label: 'Today' },
    { id: 'week', label: 'This week' },
    { id: 'month', label: 'This month' },
  ];
  protected readonly skeletonVisits = [0, 1, 2];

  private readonly poiId = computed(() => this.poi()?.source.id ?? null);
  protected readonly hasGeozone = computed(() => this.poi()?.source.geo_zone != null);
  protected readonly restricted = computed(() => RESTRICTED_TYPES.has(this.poi()?.type ?? ''));
  /** Back to today whenever another POI opens. */
  protected readonly period = linkedSignal<number | null, PoiStatisticsPeriod>({ source: this.poiId, computation: () => 'today' });

  protected readonly visits = signal<VisitRow[]>([]);
  protected readonly visitCount = signal(0);
  protected readonly visitsLoading = signal(false);
  protected readonly loadingMore = signal(false);
  protected readonly visitsError = signal('');
  protected readonly hasMoreVisits = computed(() => this.visits().length < this.visitCount());

  private readonly month = signal<PoiStatistics | null>(null);
  protected readonly monthLoading = signal(false);
  protected readonly geozoneName = signal<string | null>(null);
  protected readonly geozoneLoading = signal(false);

  /** The period's visit, dwell and breach figures for this POI. */
  protected readonly periodStats = computed<PoiStatisticsRow | undefined>(() => {
    const poi = this.poi();
    if (!poi) return undefined;
    const period = this.period();
    if (period === 'today') return poi.today;
    if (period === 'week') return poi.week;
    return this.month()?.pois.find((row) => row.id === poi.source.id);
  });
  protected readonly statsLoading = computed(() => this.period() === 'month' && this.monthLoading());

  protected readonly location = computed(() => {
    const source = this.poi()?.source;
    if (!source) return null;
    const points = territoryPoints(source.territory);
    const centre = territoryCentre(source.territory);
    const radius = source.radius == null || source.radius === '' ? null : Number(source.radius) || null;
    return {
      coordinates: centre ? `${centre.lat.toFixed(5)}, ${centre.lng.toFixed(5)}` : NOT_AVAILABLE,
      mapsUrl: centre ? `https://www.google.com/maps?q=${centre.lat},${centre.lng}` : null,
      footprint: points.length > 2 ? `Polygon, ${points.length} points` : radius ? `${radius} m radius` : 'No radius set',
    };
  });

  protected readonly assignment = computed(() => {
    const source = this.poi()?.source;
    if (!source) return null;
    const fleets = this.fleets();
    const names = new Map(fleets.flatMap((fleet) => fleet.vehicles).map((vehicle) => [vehicle.id, vehicle.name]));
    const vehicles = (source.vehicle ?? []).map((id) => names.get(id) || `Vehicle ${id}`).sort((a, b) => a.localeCompare(b));
    const fleet = fleets.find((item) => item.id === source.fleet_id)?.name;
    const label = source.assignment_type === 'fleet' ? `Fleet: ${fleet ?? `#${source.fleet_id}`}`
      : source.assignment_type === 'vehicle' ? 'Selected vehicles' : 'All vehicles';
    return { label, vehicles };
  });

  constructor() {
    effect(() => {
      const id = this.poiId(), geozone = this.poi()?.source.geo_zone ?? null, open = this.open();
      untracked(() => { if (open && id != null) this.loadGeozone(geozone); });
    });
    effect(() => {
      this.api.version();
      const id = this.poiId(), period = this.period(), geozone = this.hasGeozone(), open = this.open();
      untracked(() => { if (open && id != null) this.loadVisits(id, period, geozone); });
    });
    effect(() => {
      this.api.version();
      const wantsMonth = this.open() && this.period() === 'month';
      untracked(() => { if (wantsMonth) this.loadMonth(); });
    });
  }

  protected loadMore(): void {
    const id = this.poiId();
    if (id == null || this.loadingMore()) return;
    this.loadingMore.set(true);
    this.visitsRequest?.unsubscribe();
    this.visitsRequest = this.api.visits(id, this.period(), VISIT_PAGE, this.visits().length)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.visits.update((rows) => [...rows, ...(page?.data ?? []).map(toVisitRow)]);
          this.visitCount.set(page?.count ?? 0);
          this.loadingMore.set(false);
        },
        error: () => this.loadingMore.set(false),
      });
  }

  protected figure(value: number | null | undefined): string {
    return value == null ? NOT_AVAILABLE : String(value);
  }

  protected dwell(value: number | null | undefined): string {
    return minutes(value);
  }

  private loadVisits(id: number, period: PoiStatisticsPeriod, geozone: boolean): void {
    this.visitsRequest?.unsubscribe();
    this.visits.set([]);
    this.visitCount.set(0);
    this.visitsError.set('');
    this.loadingMore.set(false);
    // Visits are recorded through a linked geozone; without one there is nothing to ask for.
    if (!geozone) { this.visitsLoading.set(false); return; }
    this.visitsLoading.set(true);
    this.visitsRequest = this.api.visits(id, period, VISIT_PAGE)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.visits.set((page?.data ?? []).map(toVisitRow));
          this.visitCount.set(page?.count ?? 0);
          this.visitsLoading.set(false);
        },
        error: (error: unknown) => { this.visitsError.set(apiErrorText(error, 'Visits could not be loaded. Close and reopen to try again.')); this.visitsLoading.set(false); },
      });
  }

  private loadGeozone(id: number | null): void {
    this.geozoneRequest?.unsubscribe();
    this.geozoneName.set(null);
    if (id == null) { this.geozoneLoading.set(false); return; }
    this.geozoneLoading.set(true);
    this.geozoneRequest = this.geozones.get(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((zone) => {
        this.geozoneName.set(zone?.name?.trim() || `Geozone #${id}`);
        this.geozoneLoading.set(false);
      });
  }

  /** Month figures are only fetched once the month tab is picked; the page already has today and this week. */
  private loadMonth(): void {
    this.monthRequest?.unsubscribe();
    this.monthLoading.set(true);
    this.monthRequest = this.api.statistics('month')
      .pipe(catchError(() => of(null)), takeUntilDestroyed(this.destroyRef))
      .subscribe((statistics) => {
        this.month.set(statistics);
        this.monthLoading.set(false);
      });
  }
}
