import { AfterViewInit, Component, ElementRef, OnDestroy, effect, input, signal, viewChild } from '@angular/core';
import maplibregl, { Map } from 'maplibre-gl';
import {
  LatLng,
  createIotMap,
  removeGeoJson,
  timezoneCenter,
  fitLatLngs,
  lineFeature,
  markerElement,
  popup,
  upsertGeoJson,
  routeCasingColor,
} from '../../../shared/maps/maplibre';
import { MapControls } from '../../../shared/map-overlays/map-controls';

export interface AdherenceStop { name: string; latitude: number; longitude: number; reached: boolean; }
interface AdherenceLayers { planned: LatLng[]; actual: LatLng[]; deviated: LatLng[][]; stops: AdherenceStop[]; }

@Component({
  selector: 'app-route-adherence-map',
  imports: [MapControls],
  host: { '[class.is-fullscreen]': 'isFullscreen()' },
  template: `
    <div #map class="map-host" aria-label="Route adherence map"></div>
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
  styleUrl: './route-adherence-map.css',
})
/** Planned route (dashed) for the selected run, the path the vehicle drove over it, its off-route stretches and the stops. */
export class RouteAdherenceMap implements AfterViewInit, OnDestroy {
  /** Planned road path as [lat, lng] pairs. */
  readonly planned = input<LatLng[]>([]);
  readonly actual = input<LatLng[]>([]);
  /** Off-route stretches of the actual path. */
  readonly deviated = input<LatLng[][]>([]);
  readonly stops = input<AdherenceStop[]>([]);
  private readonly element = viewChild.required<ElementRef<HTMLElement>>('map');
  private map?: Map;
  protected readonly mapRef = signal<Map | undefined>(undefined);
  private markers: maplibregl.Marker[] = [];
  private ready = false;

  constructor() {
    effect(() => {
      const layers = this.layers();
      if (this.ready) this.render(layers, true);
    });
  }

  ngAfterViewInit(): void {
    // Default map center to Pakistan; will override if geolocation succeeds
    this.map = createIotMap(this.element().nativeElement, timezoneCenter(), 7);
    this.mapRef.set(this.map);
    this.map.on('click', () => {});
    // Attempt live geolocation when there is no route to show
    if (!this.planned().length && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          this.map!.easeTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 14, duration: 700 });
        },
        () => {},
        { enableHighAccuracy: true, timeout: 8000 },
      );
    }
    this.map.on('style.load', () => this.render(this.layers(), false));
    this.map.once('load', () => {
      this.ready = true;
      this.render(this.layers(), true);
    });
  }

  private layers(): AdherenceLayers {
    return { planned: this.planned(), actual: this.actual(), deviated: this.deviated(), stops: this.stops() };
  }

  private render({ planned, actual, deviated, stops }: AdherenceLayers, fit: boolean): void {
    if (!this.map?.isStyleLoaded()) return;
    this.markers.forEach((marker) => marker.remove());
    this.markers = [];
    const lines = [
      planned.length > 1 ? lineFeature(planned, { kind: 'planned' }) : null,
      actual.length > 1 ? lineFeature(actual, { kind: 'actual' }) : null,
      ...deviated.map((segment) => lineFeature(segment, { kind: 'deviation' })),
    ].filter((feature) => !!feature);
    if (!lines.length) {
      removeGeoJson(this.map, 'adherence-routes', ['adherence-outline', 'adherence-planned', 'adherence-actual', 'adherence-deviation']);
      return;
    }
    upsertGeoJson(this.map, 'adherence-routes', { type: 'FeatureCollection', features: lines }, [
      {
        id: 'adherence-outline', type: 'line',
        paint: { 'line-color': routeCasingColor(), 'line-width': 8, 'line-opacity': 0.9 },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      },
      {
        id: 'adherence-planned', type: 'line', filter: ['==', ['get', 'kind'], 'planned'],
        paint: { 'line-color': '#3b82f6', 'line-width': 5, 'line-dasharray': [2, 1.5] },
      },
      {
        id: 'adherence-actual', type: 'line', filter: ['==', ['get', 'kind'], 'actual'],
        paint: { 'line-color': '#22c55e', 'line-width': 5 },
      },
      {
        id: 'adherence-deviation', type: 'line', filter: ['==', ['get', 'kind'], 'deviation'],
        paint: { 'line-color': '#ef4444', 'line-width': 6 },
      },
    ]);
    const path = actual.length ? actual : planned;
    this.markers = [
      this.endpoint(path[0], '#22c55e', 'Route start'),
      this.endpoint(path.at(-1)!, '#ef4444', 'Route end'),
      ...stops.map((stop) => this.endpoint([stop.latitude, stop.longitude], stop.reached ? '#22c55e' : '#94a3b8', `${stop.name}: ${stop.reached ? 'reached' : 'not reached'}`)),
    ];
    if (fit) fitLatLngs(this.map, [...planned, ...actual], 35);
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

  private endpoint(point: LatLng, color: string, label: string): maplibregl.Marker {
    const element = markerElement(`<span style="display:block;width:14px;height:14px;border:3px solid white;border-radius:50%;background:${color}"></span>`);
    return new maplibregl.Marker({ element })
      .setLngLat([point[1], point[0]])
      .setPopup(popup(label))
      .addTo(this.map!);
  }

  ngOnDestroy(): void {
    this.map?.remove();
  }
}
