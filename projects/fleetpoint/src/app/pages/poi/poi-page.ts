import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Skeleton, SmoothHeight, Tooltip, lingerWhileClosing } from '@iotility/shared-ui';
import { Subscription, catchError, debounceTime, distinctUntilChanged, forkJoin, map, of } from 'rxjs';
import { FeedbackDialogBridgeService } from '../../shared/services/feedback-dialog-bridge.service';
import {
  POI_STATUS,
  PoiApiRecord,
  PoiStatistics,
  PoiStatisticsRow,
  PoiTypeOption,
  PoiVisitRecord,
  PoisApiService,
  territoryCentre,
  territoryPoints,
} from '../../shared/services/pois-api.service';
import { NOT_AVAILABLE, text } from '../maintenance/maintenance.data';
import { FleetMap, MapZoneOverlay, TrackedVehicle, VehicleStatus } from '../../shared/fleet-map/fleet-map';
import { escapeHtml } from '../../shared/maps/maplibre';
import { StatCard } from '../../shared/stat-card/stat-card';
import { PoiDetails, PoiDetailsData } from './poi-details/poi-details';
import { PoiForm } from './poi-form/poi-form';

/** Type codes with their own art and colours; any other code (e.g. the system `zone`) is drawn as Custom. */
type PoiType =
  | 'depot' | 'customer' | 'fuel' | 'rest' | 'exclusion'
  | 'unsafe' | 'competitor' | 'route' | 'custom';

/**
 * Type vocabulary and icons from the `main` branch POI_TYPE_CONFIG
 * (Building2, Users, Fuel, Coffee, Shield, AlertOctagon, Zap, MapPin).
 * Inlined rather than <img> so `currentColor` applies and the chips follow the
 * app theme instead of a baked-in stroke colour.
 */
const POI_TYPE_CONFIG: Array<{ id: PoiType; label: string; paths: string[] }> = [
  { id: 'depot', label: 'Depot', paths: [
      'M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z',
      'M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2',
      'M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2',
      'M10 6h4',
      'M10 10h4',
      'M10 14h4',
      'M10 18h4',
    ] },
  { id: 'customer', label: 'Customer Site', paths: [
      'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2',
      'M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8',
      'M22 21v-2a4 4 0 0 0-3-3.87',
      'M16 3.13a4 4 0 0 1 0 7.75',
    ] },
  { id: 'fuel', label: 'Fuel Station', paths: [
      'M3 22h12',
      'M4 9h10',
      'M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18',
      'M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 2 2a2 2 0 0 0 2-2V9.83a2 2 0 0 0-.59-1.42L18 5',
    ] },
  { id: 'rest', label: 'Rest Stop', paths: [
      'M10 2v2',
      'M14 2v2',
      'M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1',
    ] },
  { id: 'exclusion', label: 'Exclusion Zone', paths: [
      'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z',
    ] },
  { id: 'unsafe', label: 'Unsafe Area', paths: [
      'M8.7 3.7 2.4 10a2 2 0 0 0 0 2.8l6.3 6.3a2 2 0 0 0 2.8 0l6.3-6.3a2 2 0 0 0 0-2.8l-6.3-6.3a2 2 0 0 0-2.8 0',
      'M12 8v4',
      'M12 16h.01',
    ] },
  { id: 'competitor', label: 'Competitor', paths: [
      'M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z',
    ] },
  { id: 'route', label: 'Route', paths: [
      'M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0',
      'M12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
    ] },
  { id: 'custom', label: 'Custom', paths: [
      'M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0',
      'M12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
    ] },
];

/** Legacy minimum accepted radius, reused as the floor for area footprints. */
const POI_RADIUS_MIN = 50;

interface PoiVisit { id: number; vehicle: string; driver: string; time: string; dwell: string; breach?: boolean; }
/**
 * Per-type map marker art. The fleet map draws whatever image the marker
 * record carries, so POIs point at the type pin/asset set instead of the
 * default vehicle silhouette.
 */
const POI_MARKER_ASSETS: Record<PoiType, string> = {
  depot: 'assets/fleetpoint/icons/poi-type-depot.svg',
  customer: 'assets/fleetpoint/icons/poi-type-customer.svg',
  fuel: 'assets/fleetpoint/icons/poi-type-fuel.svg',
  rest: 'assets/fleetpoint/icons/poi-type-rest.svg',
  exclusion: 'assets/fleetpoint/icons/poi-type-exclusion.svg',
  unsafe: 'assets/fleetpoint/icons/poi-type-unsafe.svg',
  competitor: 'assets/fleetpoint/icons/poi-type-competitor.svg',
  route: 'assets/fleetpoint/icons/poi-type-route.svg',
  custom: 'assets/fleetpoint/icons/poi-type-custom.svg',
};

/**
 * Types that describe an AREA rather than a single point. These are drawn on the
 * map as a geozone footprint — a filled polygon with an outline — using the POI
 * radius, instead of (or alongside) a pin. The remaining types are explicitly
 * location-based, so they keep a marker only.
 */
const POI_AREA_TYPES: Record<PoiType, boolean> = {
  depot: false,
  customer: false,
  fuel: false,
  rest: false,
  exclusion: true,
  unsafe: true,
  competitor: false,
  route: true,
  custom: false,
};

/** Map colours, matching the legend and the main-branch type palette. */
const POI_MAP_COLORS: Record<PoiType, string> = {
  depot: '#7c3aed',
  customer: '#2563eb',
  fuel: '#d97706',
  rest: '#16a34a',
  exclusion: '#dc2626',
  unsafe: '#ea580c',
  competitor: '#e11d48',
  route: '#0d9488',
  custom: '#6b7280',
};
interface PoiRecord {
  recordId: number; id: string; name: string; address: string; type: PoiType; typeName: string;
  /** Visits are only recorded through a linked geozone; without one the visit figures are not tracked. */
  geozone: boolean; visitsToday: string; assigned: string; radius: number | null; alerts: number; sla?: number;
  lat: number; lng: number; points: [number, number][]; visitsWeek: string; avgDwell: string; contact?: string; phone?: string;
  source: PoiApiRecord;
}

function visualType(code: string | null): PoiType {
  return code && Object.hasOwn(POI_MARKER_ASSETS, code) ? code as PoiType : 'custom';
}

function minutes(value: number | null | undefined): string {
  if (value == null) return NOT_AVAILABLE;
  const total = Math.round(value);
  return total < 60 ? `${total} min` : `${Math.floor(total / 60)}h ${total % 60}m`;
}

function figure(value: number | undefined): string {
  return value == null ? NOT_AVAILABLE : String(value);
}

function statisticsById(statistics: PoiStatistics | null): Map<number, PoiStatisticsRow> {
  return new Map((statistics?.pois ?? []).map((row) => [row.id, row]));
}

/** One POI from GET /poi, with today's and this week's figures from GET /poi/statistics. */
function toPoiRecord(poi: PoiApiRecord, typeName: string, today?: PoiStatisticsRow, week?: PoiStatisticsRow): PoiRecord | null {
  const point = territoryCentre(poi.territory);
  if (!point) return null;
  const geozone = poi.geo_zone != null;
  const vehicles = poi.assigned_trucks_count ?? 0;
  const radius = poi.radius == null || poi.radius === '' ? null : Number(poi.radius) || null;
  const weekVisits = week?.visits ?? 0;
  return {
    recordId: poi.id, id: `POI${String(poi.id).padStart(2, '0')}`, name: text(poi.name), address: text(poi.address),
    type: visualType(poi.type_code), typeName, geozone,
    visitsToday: geozone ? figure(today?.visits) : NOT_AVAILABLE,
    assigned: `${vehicles} vehicle${vehicles === 1 ? '' : 's'}`,
    radius, alerts: today?.active_alerts ?? 0,
    // Compliance against the POI's max dwell, over the week so a single visit does not swing it.
    sla: poi.max_dwell != null && weekVisits > 0
      ? Math.max(0, Math.round(((weekVisits - (week?.sla_breaches ?? 0)) / weekVisits) * 100)) : undefined,
    lat: point.lat, lng: point.lng, points: territoryPoints(poi.territory).map(({ lat, lng }) => [lat, lng]),
    visitsWeek: geozone ? figure(week?.visits) : NOT_AVAILABLE,
    avgDwell: geozone && weekVisits ? minutes(week?.avg_dwell_minutes) : NOT_AVAILABLE,
    contact: poi.contact?.trim() || undefined, phone: poi.phone?.trim() || '',
    source: poi,
  };
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function toPoiVisit(visit: PoiVisitRecord): PoiVisit {
  const exit = visit.status === 'completed' && visit.exit_time ? clock(visit.exit_time)
    : visit.status === 'inside' ? 'now' : 'no exit recorded';
  return {
    id: visit.id, vehicle: text(visit.vehicle_name), driver: visit.driver_name?.trim() || '',
    time: `${clock(visit.entry_time)} – ${exit}`,
    dwell: visit.status === 'inside' ? `${minutes(visit.dwell_minutes)} · inside` : minutes(visit.dwell_minutes),
    breach: visit.sla_breach,
  };
}

/** The API body of a failed request: the HTTP error's body, or a non-1000 response thrown by the service. */
function errorBody(error: unknown): { status?: number; message?: string } | undefined {
  return error instanceof HttpErrorResponse ? error.error ?? undefined : error as { status?: number; message?: string };
}

/** Lucide icon paths from the `main` branch POI card (Clock, Users, MapPin, ShieldCheck, ChevronDown). */
const ICONS: Record<string, string[]> = {
  clock: ['M12 6v6l4 2', 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20'],
  users: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8', 'M22 21v-2a4 4 0 0 0-3-3.87'],
  pin: ['M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0', 'M12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6'],
  shield: ['M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z', 'm9 12 2 2 4-4'],
  chevron: ['m6 9 6 6 6-6'],
  eye: ['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6'],
  pencil: ['M12 20h9', 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z'],
  trash: ['M3 6h18', 'M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2', 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6', 'M10 11v6', 'M14 11v6'],
};

@Component({
  selector: 'app-poi-page',
  imports: [FleetMap, PoiDetails, PoiForm, Skeleton, SmoothHeight, StatCard, Tooltip],
  templateUrl: './poi-page.html',
  styleUrl: './poi-page.css',
})
export class PoiPage {
  private readonly api = inject(PoisApiService);
  private readonly feedback = inject(FeedbackDialogBridgeService);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;
  private statsRequest?: Subscription;
  private visitsRequest?: Subscription;
  /** False until the first POI response; the list shows skeletons. */
  protected readonly loaded = signal(false);
  /** True while a changed type tab or search is being fetched; a plain refresh keeps the current list on screen. */
  private readonly filtering = signal(false);
  private lastQuery: string | null = null;
  /** The type and search behind the rows on screen; set when their response arrives. */
  private readonly loadedQuery = signal('');
  /** The list (and its "shown" count) shows skeletons. */
  protected readonly listLoading = computed(() => !this.loaded() || this.filtering());
  /** False until the first statistics response; every figure it feeds shows a skeleton. */
  protected readonly statsLoaded = signal(false);
  private readonly statsFailed = signal(false);
  protected readonly skeletonCards = [0, 1, 2, 3];
  protected readonly skeletonTabs = [0, 1, 2];
  protected readonly skeletonVisits = [0, 1];
  protected readonly search = signal('');
  /** The search box, settled, so the server is not queried on every keystroke. */
  private readonly searchTerm = toSignal(
    toObservable(this.search).pipe(debounceTime(300), map((value) => value.trim()), distinctUntilChanged()),
    { initialValue: '' },
  );
  /** 'all' or a type_code. */
  protected readonly typeFilter = signal('all');
  protected readonly expandedId = signal<string | null>(null);
  /** The POI open in the details drawer. */
  private readonly detailsId = signal<number | null>(null);
  protected readonly poiFormOpen = signal(false);
  /** The POI being edited, or null when the form creates one. */
  protected readonly editingPoi = signal<PoiApiRecord | null>(null);
  private readonly types = toSignal(this.api.types().pipe(catchError(() => of<PoiTypeOption[]>([]))), { initialValue: [] });
  private readonly rows = signal<PoiApiRecord[]>([]);
  private readonly today = signal<PoiStatistics | null>(null);
  private readonly week = signal<PoiStatistics | null>(null);
  protected readonly visits = signal<PoiVisit[]>([]);
  protected readonly visitsLoading = signal(false);
  private readonly typeCounts = computed(() => new Map((this.today()?.by_type ?? []).map((type) => [type.type_code, type.count])));
  protected readonly typeTabs = computed<Array<{ id: string; label: string }>>(() => {
    const types = this.types().length
      ? this.types().map((type) => ({ id: type.code, label: type.name }))
      : (this.today()?.by_type ?? []).map((type) => ({ id: type.type_code, label: type.name }));
    return [{ id: 'all', label: 'All POIs' }, ...types];
  });
  /** Types with POIs, plus the selected one; every type when the counts could not be loaded. */
  protected readonly visibleTabs = computed(() => this.typeTabs().filter((tab) => tab.id === 'all'
    || tab.id === this.typeFilter() || this.statsFailed() || (this.typeCounts().get(tab.id) ?? 0) > 0));
  protected readonly total = computed(() => figure(this.today()?.summary.total_pois));
  protected readonly visitsToday = computed(() => figure(this.today()?.summary.visits));
  protected readonly activeAlerts = computed(() => figure(this.today()?.summary.active_alerts));
  protected readonly slaBreaches = computed(() => figure(this.today()?.summary.sla_breaches));
  protected readonly exclusionViolations = computed(() => figure(this.today()?.summary.exclusion_violations));
  /** The list as the server filtered it, with each POI's figures joined in. */
  protected readonly records = computed(() => {
    const names = new Map(this.types().map((type) => [type.code, type.name]));
    const today = statisticsById(this.today()), week = statisticsById(this.week());
    return this.rows()
      .map((poi) => toPoiRecord(poi, names.get(poi.type_code ?? '') ?? text(poi.type_name), today.get(poi.id), week.get(poi.id)))
      .filter((poi): poi is PoiRecord => !!poi);
  });
  /** The drawer's POI with the figures already loaded for it; null once it is closed or the POI is gone. */
  private readonly detailsData = computed<PoiDetailsData | null>(() => {
    const id = this.detailsId();
    const poi = id == null ? undefined : this.records().find((record) => record.recordId === id);
    if (!poi) return null;
    return {
      source: poi.source, type: poi.type, typeName: poi.typeName, iconPaths: this.typeIconPaths(poi.type),
      today: statisticsById(this.today()).get(poi.recordId), week: statisticsById(this.week()).get(poi.recordId),
    };
  });
  protected readonly detailsOpen = computed(() => this.detailsData() !== null);
  /** Drawer content stays rendered while the drawer animates shut. */
  protected readonly shownDetails = lingerWhileClosing(this.detailsData);
  /**
   * Filter signature handed to the fleet map. The type tabs and the search box
   * reshape the visible POI set, so the map must re-frame on them — without
   * this the camera stays parked on whichever POI was last focused and a
   * filtered set that does not contain it renders off-screen. It is built from
   * the query that produced the loaded rows and their ids, never from the live
   * tab or search: those change before the response lands, and the map would
   * frame the old POIs and then keep that view when the new set has the same count.
   */
  protected readonly mapFilterKey = computed(
    () => `${this.loadedQuery()}|${this.rows().map((poi) => poi.id).join(',')}`,
  );
  protected readonly mapPois = computed<TrackedVehicle[]>(() => this.records().map((poi) => ({
    id: poi.id, model: poi.name, driver: poi.typeName, status: this.mapStatus(poi),
    speed: 0, fuel: 0, location: poi.address, updated: this.visitsTodayLabel(poi),
    lat: poi.lat, lng: poi.lng, image: POI_MARKER_ASSETS[poi.type],
  })));
  /** True when the POI covers an area rather than a single location. */
  protected isArea(poi: PoiRecord): boolean { return POI_AREA_TYPES[poi.type] || poi.points.length > 2; }
  /**
   * Area POIs are handed to the map as zone overlays, so they render as a
   * geozone footprint (filled area + outline): their polygon, or a circle built
   * from the radius. Their pin is kept as well, so the marker stays clickable
   * and the popup keeps working exactly as it does for point POIs.
   */
  protected readonly mapZones = computed<MapZoneOverlay[]>(() => this.records()
    .filter((poi) => this.isArea(poi))
    .map((poi) => poi.points.length > 2
      ? { id: poi.id, label: poi.name, geometry: 'polygon' as const, color: POI_MAP_COLORS[poi.type], points: poi.points }
      : {
          id: poi.id,
          label: poi.name,
          geometry: 'circle' as const,
          color: POI_MAP_COLORS[poi.type],
          center: [poi.lat, poi.lng] as [number, number],
          radius: Math.max(POI_RADIUS_MIN, poi.radius ?? 0),
        }));
  /**
   * Popup body for a POI marker, matching the `main` design: title, address,
   * type with today's visit count, and an alert line when the POI has active
   * alerts. Colours come from the app theme tokens, so it follows light/dark.
   */
  protected readonly poiPopupTemplate = (item: TrackedVehicle): string => {
    const poi = this.records().find((record) => record.id === item.id);
    const visits = poi ? this.visitsTodayLabel(poi) : `${NOT_AVAILABLE} visits today`;
    const alerts = poi?.alerts ?? 0;
    const alertRow = alerts
      ? `<p class="poi-popup-alert"><span aria-hidden="true">⚠</span> ${alerts} active alert${alerts === 1 ? '' : 's'}</p>`
      : '';
    return `
      <div class="poi-popup">
        <h4 class="poi-popup-title">${escapeHtml(item.model)}</h4>
        <p class="poi-popup-address">${escapeHtml(item.location)}</p>
        <p class="poi-popup-meta"><span>${escapeHtml(item.driver)}</span><b>·</b><span>${visits}</span></p>
        ${alertRow}
      </div>`;
  };
  protected updateSearch(event: Event): void { this.search.set((event.target as HTMLInputElement).value); }
  protected selectType(type: string): void { this.typeFilter.set(type); this.expandedId.set(null); }
  protected toggle(poi: PoiRecord): void { this.expandedId.update((id) => id === poi.id ? null : poi.id); }
  protected selectFromMap(item: TrackedVehicle): void { this.expandedId.set(item.id); }
  protected openDetails(poi: PoiRecord): void { this.detailsId.set(poi.recordId); }
  protected closeDetails(): void { this.detailsId.set(null); }
  /** The form opens as a modal, under the drawer's layer, so the drawer closes first. */
  protected editFromDetails(poi: PoiApiRecord): void { this.closeDetails(); this.editingPoi.set(poi); this.poiFormOpen.set(true); }
  protected openPoiForm(): void { this.editingPoi.set(null); this.poiFormOpen.set(true); }
  protected edit(poi: PoiRecord): void { this.editingPoi.set(poi.source); this.poiFormOpen.set(true); }
  protected closePoiForm(): void { this.poiFormOpen.set(false); }
  protected savePoi(): void { this.closePoiForm(); this.api.changed(); }
  protected count(type: string): number | string { return type === 'all' ? this.total() : this.typeCounts().get(type) ?? 0; }
  protected visitsTodayLabel(poi: PoiRecord): string { return poi.geozone ? `${poi.visitsToday} visits today` : 'Visits not tracked'; }

  constructor() {
    effect(() => {
      this.api.version();
      const search = this.searchTerm(), type = this.typeFilter();
      untracked(() => this.load(search, type));
    });
    effect(() => {
      this.api.version();
      untracked(() => this.loadStatistics());
    });
    effect(() => {
      const id = this.expandedId();
      untracked(() => this.loadVisits(id));
    });
  }

  protected async remove(poi: PoiRecord): Promise<void> {
    const confirmed = await this.feedback.open({ type: 'warning', title: 'Delete POI?', message: `${poi.name} will be permanently deleted.`, confirmText: 'Delete', cancelText: 'Cancel', showCancel: true });
    if (!confirmed) return;
    const failed = (message?: string) => void this.feedback.open({ type: 'error', title: 'Unable to delete', message: message || 'The POI could not be deleted. Please try again.', showCancel: false });
    const removed = () => {
      if (this.expandedId() === poi.id) this.expandedId.set(null);
      this.api.changed();
    };
    this.api.delete(poi.recordId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (response) => response.status === POI_STATUS.deleted ? removed() : failed(response.message),
      error: (error: unknown) => {
        const body = errorBody(error);
        // Already deleted elsewhere: the outcome the user asked for, so just refresh.
        if (body?.status === POI_STATUS.notFound) return removed();
        failed(body?.message);
      },
    });
  }

  private load(search: string, type: string): void {
    this.request?.unsubscribe();
    const query = `${type}|${search}`;
    if (query !== this.lastQuery) this.filtering.set(true);
    this.lastQuery = query;
    this.request = this.api.list({ search, poiType: type === 'all' ? undefined : type })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => { this.loadedQuery.set(query); this.rows.set(page?.data ?? []); this.loaded.set(true); this.filtering.set(false); },
        error: (error: unknown) => {
          this.loadedQuery.set(query);
          this.rows.set([]);
          this.loaded.set(true);
          this.filtering.set(false);
          this.loadFailed('Unable to load POIs', 'The points of interest could not be loaded. Please try again.', error);
        },
      });
  }

  /** Today feeds the cards, tab counts and per-POI daily figures; the week feeds the visit summary and SLA rate. */
  private loadStatistics(): void {
    this.statsRequest?.unsubscribe();
    this.statsRequest = forkJoin([this.api.statistics('today'), this.api.statistics('week')])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ([today, week]) => {
          this.today.set(today);
          this.week.set(week);
          this.statsFailed.set(false);
          this.statsLoaded.set(true);
        },
        error: (error: unknown) => {
          this.today.set(null);
          this.week.set(null);
          this.statsFailed.set(true);
          this.statsLoaded.set(true);
          this.loadFailed('Unable to load POI statistics', 'Visit and alert figures could not be loaded. Please try again.', error);
        },
      });
  }

  /** Only POIs with a linked geozone record visits, so the others are not queried. */
  private loadVisits(id: string | null): void {
    this.visitsRequest?.unsubscribe();
    this.visits.set([]);
    const poi = id ? this.records().find((record) => record.id === id) : undefined;
    if (!poi?.geozone) { this.visitsLoading.set(false); return; }
    this.visitsLoading.set(true);
    this.visitsRequest = this.api.visits(poi.recordId, 'today')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => { this.visits.set((page?.data ?? []).map(toPoiVisit)); this.visitsLoading.set(false); },
        error: (error: unknown) => {
          this.visitsLoading.set(false);
          this.loadFailed('Unable to load visits', 'Recent visits for this POI could not be loaded. Please try again.', error);
        },
      });
  }

  private loadFailed(title: string, fallback: string, error: unknown): void {
    void this.feedback.open({ type: 'error', title, message: errorBody(error)?.message || fallback, showCancel: false });
  }
  protected typeIconPaths(type: string): string[] {
    return POI_TYPE_CONFIG.find((config) => config.id === type)?.paths ?? POI_TYPE_CONFIG[8].paths;
  }

  protected icon(name: keyof typeof ICONS): string[] { return ICONS[name]; }
  protected typeIconPath(type: PoiType): string {
    return ({
      depot: 'M4 20V7l8-4 8 4v13M8 20v-4h8v4M8 9h.01M12 9h.01M16 9h.01M8 12h.01M12 12h.01M16 12h.01',
      customer: 'M3.5 19c.4-3.8 2.2-5.7 5.5-5.7s5.1 1.9 5.5 5.7M6 8a3 3 0 1 0 6 0 3 3 0 0 0-6 0M16 7v5M13.5 9.5h5',
      fuel: 'M5 20V5h9v15M7.5 8h4M3 20h13M14 8l3 3v6a2 2 0 0 0 4 0V9l-2-2',
      rest: 'M5 9h12v4a6 6 0 0 1-12 0V9M17 11h1.5a2.5 2.5 0 0 1 0 5H16M8 5v2m3-3v3m3-2v2',
      exclusion: 'M12 3 5 6v6c0 4 2.8 7 7 9 4.2-2 7-5 7-9V6l-7-3ZM9 9l6 6m0-6-6 6',
      unsafe: 'M10.2 4.7 3.5 17a2 2 0 0 0 1.8 3h13.4a2 2 0 0 0 1.8-3L13.8 4.7a2 2 0 0 0-3.6 0ZM12 9v4m0 3h.01',
      custom: 'M20 10c0 5-5.4 9.1-7.3 10.4a1.2 1.2 0 0 1-1.4 0C9.4 19.1 4 15 4 10a8 8 0 1 1 16 0ZM12 7.5v5M9.5 10h5',
    } as Record<PoiType, string>)[type];
  }
  private mapStatus(poi: PoiRecord): VehicleStatus { return poi.alerts ? 'Alert' : poi.type === 'depot' ? 'Moving' : poi.type === 'customer' ? 'Idling' : 'Offline'; }
}
