import { AfterViewInit, Component, ElementRef, OnDestroy, input, output, signal, viewChild } from '@angular/core';
import maplibregl, { Map } from 'maplibre-gl';
import {
  LatLng,
  createIotMap,
  timezoneCenter,
  fitLatLngs,
  lineFeature,
  markerElement,
  popup,
  removeGeoJson,
  upsertGeoJson,
  routeCasingColor,
} from '../../../shared/maps/maplibre';
import { MapControls } from '../../../shared/map-overlays/map-controls';
import { environment } from '../../../../environments/environment';

export interface RoutePoint { lat: number; lng: number; type: 'start' | 'stop' | 'end'; label: string; }

/** A calculated road route; distance in metres, duration in seconds, one leg per pair of consecutive points. */
export interface RouteCalculation {
  points: RoutePoint[];
  path: LatLng[];
  distance: number;
  duration: number;
  legs: { distance: number; duration: number; path: LatLng[] }[];
}

interface OsrmRoute {
  distance: number;
  duration: number;
  geometry?: { coordinates?: [number, number][] };
  legs?: { distance: number; duration: number; steps?: { geometry?: { coordinates?: [number, number][] } }[] }[];
}

@Component({
  selector: 'app-route-builder-map',
  imports: [MapControls],
  host: { '[class.is-fullscreen]': 'isFullscreen()' },
  template: `
    <div #map class="map-host" aria-label="Build route on map"></div>
    <div class="map-overlays">
      <app-map-controls
        class="overlay-controls"
        [fullscreen]="isFullscreen()"
        (zoomIn)="zoomIn()"
        (zoomOut)="zoomOut()"
        (toggle3D)="onToggle3D()"
        (resetNorth)="onResetNorth()"
        [map]="mapRef()"
        (fullscreenToggle)="onFullscreenToggle()"
      />
    </div>
  `,
  styleUrl: './route-builder-map.css',
})
export class RouteBuilderMap implements AfterViewInit, OnDestroy {
  readonly mode = input.required<'start' | 'stop' | 'end'>();
  readonly pointSelected = output<RoutePoint>();
  private readonly element = viewChild.required<ElementRef<HTMLElement>>('map');
  private map?: Map;
  protected readonly mapRef = signal<Map | undefined>(undefined);
  private markers: maplibregl.Marker[] = [];
  private points: RoutePoint[] = [];
  private routePath: LatLng[] = [];
  private resizeObserver?: ResizeObserver;
  /** The last successful calculation, cleared whenever the points change. */
  calculation: RouteCalculation | null = null;

  ngAfterViewInit(): void {
    // Default map center to Pakistan; will override if geolocation succeeds
    this.map = createIotMap(this.element().nativeElement, timezoneCenter(), 6);
    this.mapRef.set(this.map);
    // A route shown for editing before the map existed.
    if (this.points.length) this.drawPoints();
    // Attempt live geolocation, overriding the default on success
    else if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          // Fires seconds later — the component may already be destroyed.
          this.map?.easeTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 14, duration: 700 });
        },
        () => {},
        { enableHighAccuracy: true, timeout: 8000 },
      );
    }
    this.map.on('click', ({ lngLat }) => this.addPoint(lngLat.lat, lngLat.lng));
    this.map.on('style.load', () => this.renderLine());
    this.resizeObserver = new ResizeObserver(() => this.map?.resize());
    this.resizeObserver.observe(this.element().nativeElement);
  }

  protected readonly isFullscreen = signal(false);

  protected zoomIn(): void {
    this.map?.zoomIn();
  }

  protected zoomOut(): void {
    this.map?.zoomOut();
  }

  // Button behaviour mirrors the shared fleet map so every map in the app
  // responds to the overlay identically.
  protected onToggle3D(): void {
    if (!this.map) return;
    this.map.easeTo({ pitch: this.map.getPitch() > 0 ? 0 : 60, duration: 500 });
  }

  protected onResetNorth(): void {
    this.map?.easeTo({ bearing: 0, duration: 500 });
  }


  protected onFullscreenToggle(): void {
    this.isFullscreen.update((value) => !value);
    // The host changes size, so MapLibre must re-measure after layout.
    requestAnimationFrame(() => requestAnimationFrame(() => this.map?.resize()));
  }

  reset(): void {
    this.markers.forEach((item) => item.remove());
    this.markers = [];
    this.points = [];
    this.routePath = [];
    this.calculation = null;
    if (this.map?.isStyleLoaded()) removeGeoJson(this.map, 'builder-route', ['builder-outline', 'builder-line']);
  }

  /** Shows a saved route (points and road path) without counting it as a new calculation. */
  show(points: RoutePoint[], path: LatLng[]): void {
    this.reset();
    this.points = [...points];
    this.routePath = path;
    if (this.map) this.drawPoints();
  }

  async calculateRoute(): Promise<boolean> {
    if (!this.map || this.points.length < 2) return false;
    const coordinates = this.points.map((point) => `${point.lng},${point.lat}`).join(';');
    for (const baseUrl of [environment.osrmBaseUrl]) {
      try {
        const response = await fetch(`${baseUrl}/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=true`);
        if (!response.ok) continue;
        const result = await response.json() as { code?: string; routes?: OsrmRoute[] };
        const best = result.code === 'Ok' ? result.routes?.[0] : undefined;
        const route = best?.geometry?.coordinates;
        if (!best || !route?.length) continue;
        const toLatLng = ([lng, lat]: [number, number]) => [lat, lng] as LatLng;
        const roadPath = route.map(toLatLng);
        if (!this.matchesEndpoints(roadPath)) continue;
        this.routePath = roadPath;
        this.calculation = {
          points: [...this.points],
          path: roadPath,
          distance: best.distance,
          duration: best.duration,
          legs: (best.legs ?? []).map((leg) => ({
            distance: leg.distance,
            duration: leg.duration,
            path: (leg.steps ?? []).flatMap((step) => (step.geometry?.coordinates ?? []).map(toLatLng)),
          })),
        };
        this.renderLine(false);
        fitLatLngs(this.map, roadPath, 42, 14);
        return true;
      } catch { continue; }
    }
    return false;
  }

  private renderLine(dashed = this.routePath.length === 0): void {
    if (!this.map?.isStyleLoaded()) return;
    const path: LatLng[] = this.routePath.length
      ? this.routePath
      : this.points.map(({ lat, lng }) => [lat, lng] as LatLng);
    if (path.length < 2) return;
    upsertGeoJson(this.map, 'builder-route', lineFeature(path), [
      {
        id: 'builder-outline', type: 'line',
        paint: { 'line-color': routeCasingColor(), 'line-width': dashed ? 0 : 8, 'line-opacity': .9 },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      },
      {
        id: 'builder-line', type: 'line',
        paint: {
          'line-color': '#8b5cf6', 'line-width': dashed ? 4 : 5,
          ...(dashed ? { 'line-dasharray': [2, 1.5] } : {}),
        },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      },
    ]);
  }

  private matchesEndpoints(path: LatLng[]): boolean {
    const start = this.points[0], end = this.points.at(-1);
    return !!start && !!end &&
      this.distanceKm(path[0], [start.lat, start.lng]) < 8 &&
      this.distanceKm(path.at(-1)!, [end.lat, end.lng]) < 8;
  }

  private distanceKm(a: LatLng, b: LatLng): number {
    const rad = (value: number) => value * Math.PI / 180;
    const dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
    const value = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
  }

  private addPoint(lat: number, lng: number): void {
    const type = this.mode();
    if ((type === 'start' && this.points.some((point) => point.type === 'start')) ||
      (type === 'end' && this.points.some((point) => point.type === 'end'))) return;
    const stopNumber = this.points.filter((point) => point.type === 'stop').length + 1;
    const label = type === 'start' ? 'Start' : type === 'end' ? 'End' : `Stop ${stopNumber}`;
    const point = { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), type, label };
    this.points.push(point);
    this.routePath = [];
    this.calculation = null;
    this.markers.push(this.marker(point));
    this.renderLine(true);
    this.pointSelected.emit(point);
  }

  private drawPoints(): void {
    this.markers = this.points.map((point) => this.marker(point));
    this.renderLine();
    fitLatLngs(this.map!, this.routePath.length ? this.routePath : this.points.map(({ lat, lng }) => [lat, lng] as LatLng), 42, 14);
  }

  private marker({ lat, lng, type, label }: RoutePoint): maplibregl.Marker {
    const color = type === 'start' ? '#10b981' : type === 'end' ? '#ef4444' : '#8b5cf6';
    const element = markerElement(`<span style="display:block;width:16px;height:16px;border:3px solid #fff;border-radius:50%;background:${color}"></span>`);
    return new maplibregl.Marker({ element }).setLngLat([lng, lat]).setPopup(popup(label)).addTo(this.map!);
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    this.map?.remove();
    this.map = undefined;
  }
}
