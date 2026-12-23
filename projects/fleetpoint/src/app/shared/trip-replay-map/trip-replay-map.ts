import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  effect,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { LayersList, PickingInfo } from '@deck.gl/core';
import { TripsLayer } from '@deck.gl/geo-layers';
import { ScatterplotLayer } from '@deck.gl/layers';
import { MapboxOverlay } from '@deck.gl/mapbox';
import maplibregl, { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import {
  LatLng,
  createIotMap,
  fitLatLngs,
  lineFeature,
  markerElement,
  popup,
  removeGeoJson,
  routeCasingColor,
  timezoneCountryCenter,
  upsertGeoJson,
} from '../maps/maplibre';
import { prefersReducedMotion } from '../maps/smooth-track';
import {
  GROUND_LAYER_PARAMETERS,
  Rgba,
  VehicleRenderer,
  vehicleLighting,
} from '../maps/vehicle-model';
import { attachTooltip } from '@iotility/shared-ui';
import { MapControls } from '../map-overlays/map-controls';
import { environment } from '../../../environments/environment';
import { REPLAY_SPEEDS, ReplayClock } from './replay-clock';
import {
  MonotoneCurve,
  StopRun,
  buildMotionCurve,
  formatStopDuration,
  roundCorners,
  sampleRoadDistances,
  stationaryRuns,
  stopRunAt,
} from './replay-motion';

/** Trail colours by speed (km/h): green while slow, through amber, to red from 120. */
const SPEED_COLOR_STOPS: Array<[number, [number, number, number]]> = [
  [0, [16, 185, 129]],
  [60, [34, 197, 94]],
  [80, [245, 158, 11]],
  [100, [249, 115, 22]],
  [120, [239, 68, 68]],
];

function speedColor(kph: number, alpha: number): [number, number, number, number] {
  const stops = SPEED_COLOR_STOPS;
  if (kph <= stops[0][0]) return [...stops[0][1], alpha];
  for (let index = 1; index < stops.length; index++) {
    const [to, high] = stops[index];
    if (kph > to) continue;
    const [from, low] = stops[index - 1];
    const t = (kph - from) / (to - from);
    return [0, 1, 2].map((k) => Math.round(low[k] + (high[k] - low[k]) * t)).concat(alpha) as [number, number, number, number];
  }
  return [...stops[stops.length - 1][1], alpha];
}
/**
 * Before a trip loads (and when one has no positions) the map shows the user's whole country,
 * as live tracking does: the middle of Pakistan for Asia/Karachi, at a zoom that fits it.
 */
const DEFAULT_MAP_CENTER: LatLng = timezoneCountryCenter();
const DEFAULT_MAP_ZOOM = 4.7;
const NAVIGATION_PITCH = 52;
const NAVIGATION_ZOOM = 16.5;
const CAMERA_BEARING_DAMPING = 4.2;
const CAMERA_FRAMING_DAMPING = 2.4;
// Speed readings are blended between samples first, so this only rounds them off.
const SPEED_DAMPING = 8;
const VEHICLE_HEADING_DAMPING = 10;
const CAMERA_BEARING_DEAD_ZONE = 1.2;
const CAMERA_MAX_ROTATION_SPEED = 100;
const CAMERA_SETTLE_SECONDS = 1.25;
const CAMERA_CENTER_DAMPING = 5;
// Roughly a metre: closer than this the camera centre has arrived.
const CAMERA_CENTER_EPSILON_DEGREES = 0.00001;
const CAMERA_ZOOM_EPSILON = 0.008;
const CAMERA_PITCH_EPSILON = 0.08;
const OSRM_REQUEST_TIMEOUT_MS = 10000;
/** OSRM requests in flight at once; the rest wait their turn, in route order. */
const OSRM_PARALLEL_REQUESTS = 6;
/** With every piece of road already back, the pen draws the whole trip in about this long. */
const ROUTE_REVEAL_SECONDS = 1.6;
/** How hard the pen catches up when it is far behind the road that has arrived, per second. */
const ROUTE_REVEAL_CATCH_UP = 2.5;
const OVERVIEW_CAMERA = { pitch: 42, bearing: -20 };
// The camera stays closest at the slowest speed.
const SLOWEST_PLAYBACK_SPEED = REPLAY_SPEEDS[0];
const MAX_PLAYBACK_PULL_BACK = 2.5;
const SEEK_GLIDE_MAX_M = 300;
const SEEK_GLIDE_DAMPING = 12;
const SEEK_GLIDE_END_M = 0.05;
const ROUTE_LAYER_OPACITY: Record<string, number> = {
  'trip-route-bg': 0.85,
  'trip-route-line': 0.5,
  'trip-route-estimated': 0.8,
};
const ROUTE_LAYER_IDS = Object.keys(ROUTE_LAYER_OPACITY);
const TRAIL_WIDTH_PX = 5;
const TRAIL_CASING_WIDTH_PX = 8;
const TRAIL_GLOW_WIDTH_PX = 15;
const TRAIL_COLOR_LIGHT: [number, number, number, number] = [139, 25, 245, 255];
const TRAIL_COLOR_DARK: [number, number, number, number] = [196, 181, 253, 255];
const TRAIL_CASING_LIGHT: [number, number, number, number] = [255, 255, 255, 240];
const TRAIL_CASING_DARK: [number, number, number, number] = [14, 12, 20, 240];
const TRAIL_GLOW_LIGHT: [number, number, number, number] = [139, 25, 245, 56];
const TRAIL_GLOW_DARK: [number, number, number, number] = [196, 181, 253, 64];

// Trail-drawing tunables — ported from hypernym-fms-fe QE-demo-fixes
// google-map.component.ts + OsrmTrailUtils.ts (side-by-side verified trail).
const IDLE_DISTANCE_M = 8;
const IDLE_MIN_RUN = 3;
const LEG_GAP_SECONDS = 180;
const LEG_GAP_DISTANCE_M = 100;
const TELEPORT_MPS = 45;
// Moderate impossible transitions usually mean missed packets: retain the new
// point as a new leg. Only extreme excursions are treated as corrupt fixes.
// The 100 m floor matters: with sparse reporting (multi-day trails), a fast
// driven loop's consecutive fixes can imply > 45 m/s over 50–100 m — splitting
// those shatters a real loop into 2-point straight-chord fragments.
const TELEPORT_DROP_DISTANCE_M = 20_000;
const MATCH_CONFIDENCE_MIN = 0.1;
const MATCH_BATCH_SIZE = 100;
const MATCH_BATCH_OVERLAP = 3;
// Two-attempt matching: tight radius first, wider on retry (sparse road
// coverage in industrial/desert areas needs more room to find a mapped road).
const MATCH_RADIUS_M = 15;
const MATCH_RADIUS_WIDE_M = 30;
// Last-resort radius before the raw fallback — sparse industrial/desert road
// networks sometimes need this much room to anchor the leg onto a mapped road
// (legacy OsrmTrailUtils tunables used 60 m as the wide radius).
const MATCH_RADIUS_LAST_M = 60;
const DETOUR_RATIO_MAX = 1.35;
// A match must stay inside the raw GPS corridor: matched vertices that drift
// off the recorded fix polyline mean OSRM invented a shortcut/detour.
const MATCH_CORRIDOR_MAX_M = 45;
const MATCH_CORRIDOR_P95_M = 30;
const MATCH_CORRIDOR_OUTLIER_FRACTION = 0.08;

interface OsrmTrailPoint {
  lat: number;
  lng: number;
  _ts: number;
  speed: number;
  /** The point right after a preserved moderate jump — always starts a new leg. */
  _afterDrop?: boolean;
}
/** A stretch of matched road (or a dashed gap estimate) waiting for the loading pen to draw it. */
interface RoutePiece {
  feature: GeoJSON.Feature;
  kind: 'route' | 'estimated';
  points: LatLng[];
  /** Metres along this piece at each point. */
  distances: number[];
  /** Metres along the whole trip where this piece starts. */
  start: number;
}
/** The matched road drawing itself in while the trip loads. */
interface RouteReveal {
  pieces: RoutePiece[];
  /** Metres of road that have arrived, from the start, with no gaps. */
  length: number;
  /** Metres the pen has drawn. */
  shown: number;
  /** The pen's steady speed, metres per second. */
  speed: number;
  /** Every piece has arrived. */
  complete: boolean;
  lastFrame?: number;
}

/**
 * Runs at most `limit` tasks at a time, starting waiting ones in the order they were queued. A
 * finishing task hands its slot straight to the next one, so the limit can never be overshot.
 */
function taskQueue(limit: number) {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active < limit) active++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

interface TrailPath {
  path: Array<[longitude: number, latitude: number]>;
  /** Metres along the road at each point: the trail's clock. */
  distances: number[];
  /** Per-point colours by the speed driven there, for the speed-coloured trail. */
  speedColors: Rgba[];
  speedGlowColors: Rgba[];
}
const getTrailPath = (trail: TrailPath) => trail.path;
const getTrailDistances = (trail: TrailPath) => trail.distances;
const getTrailSpeedColors = (trail: TrailPath) => trail.speedColors;
const getTrailSpeedGlowColors = (trail: TrailPath) => trail.speedGlowColors;
export interface TripPosition {
  lat: number;
  lng: number;
  speed: number;
  heading: number;
  time: string;
  timestamp?: string;
  location?: string;
  driver?: string;
}
export interface TripReplayEvent {
  id: string;
  label: string;
  type: 'violation' | 'dashcam' | 'stop';
  positionIndex: number;
  detail: string;
  /** Inner SVG markup for the violation icon (from the Violations page set). */
  icon?: string;
}
/** An event drawn as a dot on the deck canvas, where the vehicle passes it. */
interface EventDot {
  event: TripReplayEvent;
  position: [longitude: number, latitude: number];
  color: Rgba;
  /** Radius in pixels; stops are smaller and have no white ring. */
  radius: number;
}
const EVENT_DOT_COLORS: Record<TripReplayEvent['type'], { variable: string; fallback: string }> = {
  violation: { variable: '--color-danger', fallback: '#df405e' },
  dashcam: { variable: '--color-warning', fallback: '#eca91f' },
  stop: { variable: '--color-info', fallback: '#397bd5' },
};
const EVENT_RING: Rgba = [255, 255, 255, 255];
const EVENT_SELECTED_RING: Rgba = [139, 25, 245, 255];
const getEventPosition = (dot: EventDot) => dot.position;
const getEventColor = (dot: EventDot) => dot.color;

/** A #rgb / #rrggbb colour as RGBA, or null for anything else (oklch, named…). */
function hexToRgba(value: string): Rgba | null {
  const hex = value.trim().replace('#', '');
  const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return [0, 2, 4].map((index) => parseInt(full.slice(index, index + 2), 16)).concat(255) as Rgba;
}

@Component({
  selector: 'app-trip-replay-map',
  templateUrl: './trip-replay-map.html',
  styleUrl: './trip-replay-map.css',
  imports: [MapControls],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TripReplayMap implements AfterViewInit, OnDestroy {
  readonly positions = input.required<TripPosition[]>();
  readonly events = input<TripReplayEvent[]>([]);
  readonly selectedEventId = input<string | null>(null);
  /** Drives the vehicle along the trail. Without one the map is a static view of the trip. */
  readonly clock = input<ReplayClock>();
  /** Colours the travelled trail by speed instead of the brand colour. */
  readonly speedTrail = input(false);
  readonly eventSelected = output<TripReplayEvent>();
  readonly routeLoadingChange = output<boolean>();
  readonly displayedSpeedChange = output<number>();
  readonly ready = output<void>();
  private readonly mapElement = viewChild.required<ElementRef<HTMLElement>>('map');
  private map?: MapLibreMap;
  private vehicleOverlay?: MapboxOverlay;
  /** The 3D vehicle (model, shadow, body motion), shared with the vehicle detail live map. */
  private readonly vehicle = new VehicleRenderer('trip-vehicle', () => this.renderOverlay());
  /** Road distance the body motion last measured from. */
  private bodyDistance?: number;
  private vehicleVisible = false;
  private endpointMarkers: maplibregl.Marker[] = [];
  /**
   * Event dots live on the deck canvas as one GPU layer: hundreds of them cost nothing per frame,
   * where HTML markers each had to be moved on every camera frame.
   */
  private eventDots: EventDot[] = [];
  /** Hover cards, built the first time each event is hovered. */
  private readonly eventCards = new Map<string, HTMLElement>();
  private hoveredEventId: string | null = null;
  // One shared, theme-aware detail card reused for every event dot: hovering a
  // dot previews it, clicking pins it until another event is selected.
  private readonly eventCard = new maplibregl.Popup({
    closeButton: false,
    closeOnClick: false,
    offset: 16,
  });
  private eventCardHideTimer?: number;
  // The trail the road below was matched for: new events on the same trail
  // (stops load separately on vehicle detail) don't need a second match.
  private renderedPositions?: TripPosition[];
  private roadCoordinates: LatLng[] = [];
  private roadSegments: LatLng[][] = [];
  private legEnds: Array<[OsrmTrailPoint, OsrmTrailPoint]> = [];
  // Chronological leg records [startTs, endTs, startIndex, endIndex] into the
  // merged road coordinates (which interleave the estimated gap trails).
  private legTimeRanges: Array<[number, number, number, number]> = [];
  // OSRM /route bridges across leg gaps — drawn dashed, and interleaved into
  // the marker's coordinate stream so playback drives over the gaps too.
  private estimatedGapSegments: LatLng[][] = [];
  private roadSegmentRanges: Array<[number, number]> = [];
  private roadDistances: number[] = [];
  // Metres along the road where each GPS sample really was.
  private sampleDistances: number[] = [];
  private stopRuns: StopRun[] = [];
  // Replay time to metres along the road: the vehicle's whole motion.
  private motion?: MonotoneCurve;
  private trailPaths: TrailPath[] = [];
  private routeRequest?: AbortController;
  private readonly osrmQueue = taskQueue(OSRM_PARALLEL_REQUESTS);
  private reveal?: RouteReveal;
  private revealFrame?: number;
  private readyFallback?: ReturnType<typeof setTimeout>;
  private readyEmitted = false;
  private routeVersion = 0;
  private cameraFrame?: number;
  private lastCameraFrameTime?: number;
  private cameraSettledFor = 0;
  // Nav mode (camera locked onto the vehicle with speed-based zoom/pitch) only
  // takes over once the replay actually starts. A freshly loaded trip first
  // frames the whole trail so the route is readable before the zoom onto the
  // 3D marker, which happens on the first play.
  private navCameraEngaged = false;
  /* The user panned, zoomed or rotated during playback: the camera is theirs until Recenter
     (or the replay stops). A pointer held down pauses following so a drag isn't fought. */
  private cameraReleased = false;
  private userGesture = false;
  private unbindCameraInput?: () => void;
  readonly recenterVisible = signal(false);
  // Always damped, so nav mode takes over and seeks arrive with a glide.
  private displayedCameraCenter?: [number, number];
  /** Where the vehicle is drawn: [lng, lat] and compass heading. */
  private readonly vehicleAt = { lng: 0, lat: 0, heading: 0 };
  private seenSeeks = 0;
  // Metres the vehicle is still gliding from a short seek; decays to nothing.
  private seekOffset = 0;
  private readonly displayedPosition: LatLng = [0, 0];
  private displayedRoadDistance = 0;
  private displayedHeading?: number;
  private displayedCameraBearing?: number;
  private displayedCameraZoom?: number;
  private displayedCameraPitch?: number;
  private displayedSpeedKph = 0;
  private targetSpeedKph = 0;
  private lastEmittedSpeedKph = -1;
  // Scratch buffers reused across animation frames instead of allocating new
  // tuples ~5-6 times per rAF tick (bearing lookups + camera centering).
  private readonly bearingFromScratch: LatLng = [0, 0];
  private readonly bearingToScratch: LatLng = [0, 0];
  private readonly cameraPointScratch: LatLng = [0, 0];
  private readonly cameraCenterScratch: [number, number] = [0, 0];

  private stopChip?: { marker: maplibregl.Marker; element: HTMLElement; label: Element };
  private activeStop?: StopRun;
  private themeObserver?: MutationObserver;
  private readonly reducedMotion = prefersReducedMotion();

  constructor(private readonly zone: NgZone) {
    effect(() => {
      const positions = this.positions(),
        events = this.events();
      if (this.map) void this.renderRoute(positions, events);
    });
    effect(() => {
      const offsets = this.clock()?.timeline();
      if (offsets) this.rebuildMotion(offsets);
    });
    // Pressing play, seeking while paused and retiming all need frames again.
    effect(() => {
      const clock = this.clock();
      clock?.playing();
      clock?.seeks();
      this.startCameraLoop();
    });
    effect(() => {
      if (!this.map) return;
      this.selectedEventId();
      this.applyEventSelection();
    });
    effect(() => {
      if (this.clock()?.atRest()) this.showOverview();
    });
    // Fetch the model straight away, so it is ready before Play.
    this.vehicle.preload();
    // A new trail colouring shows at once, even while paused.
    effect(() => {
      this.speedTrail();
      untracked(() => this.renderOverlay());
    });
  }

  ngAfterViewInit(): void {
    this.map = createIotMap(this.mapElement().nativeElement, DEFAULT_MAP_CENTER, DEFAULT_MAP_ZOOM);
    this.vehicleOverlay = new MapboxOverlay({
      // A separate Deck canvas is more reliable than an interleaved custom layer
      // when this component is loaded through native module federation.
      interleaved: false,
      layers: [],
      effects: [vehicleLighting()],
      onError: (error) => console.error('Trip vehicle model could not be rendered.', error),
    });
    this.map.addControl(this.vehicleOverlay as unknown as maplibregl.IControl);
    // The shadow is sized in metres to match the model's on-screen size, so a zoom
    // while paused must redraw it.
    this.zone.runOutsideAngular(() =>
      this.map?.on('zoom', () => {
        // While the replay runs, its own frame loop redraws every frame anyway.
        if (this.cameraFrame === undefined) this.renderOverlay();
      }),
    );
    this.map.on('style.load', () => this.renderRouteLayers());
    this.zone.runOutsideAngular(() => this.bindCameraInput(this.map!));
    this.watchTheme();
    this.map.once('load', () => {
      void this.renderRoute(this.positions(), this.events());
      this.map?.once('idle', () => this.emitReady());
      this.readyFallback = setTimeout(() => this.emitReady(), 1200);
    });
  }

  private emitReady(): void {
    if (this.readyEmitted) return;
    this.readyEmitted = true;
    clearTimeout(this.readyFallback);
    this.ready.emit();
  }

  zoomIn(): void {
    this.releaseCamera();
    this.map?.zoomIn();
  }

  /** Back onto the vehicle: the follow camera seeds from where the user left it and glides in. */
  recenter(): void {
    this.cameraReleased = false;
    this.userGesture = false;
    this.displayedCameraCenter = undefined;
    this.displayedCameraBearing = undefined;
    this.displayedCameraZoom = undefined;
    this.displayedCameraPitch = undefined;
    this.zone.run(() => this.recenterVisible.set(false));
    this.startCameraLoop();
  }

  /* Only while the camera is following the replay; the overview before Play is already free. */
  private releaseCamera(): void {
    if (!this.navCameraEngaged || this.cameraReleased) return;
    this.cameraReleased = true;
    this.zone.run(() => this.recenterVisible.set(true));
  }

  private resetCameraRelease(): void {
    this.cameraReleased = false;
    this.userGesture = false;
    if (this.recenterVisible()) this.zone.run(() => this.recenterVisible.set(false));
  }

  /* User input on the map, told apart from the follow camera's own jumpTo by originalEvent. */
  private bindCameraInput(map: maplibregl.Map): void {
    const container = map.getCanvasContainer();
    const onPointerDown = () => {
      if (this.navCameraEngaged && !this.cameraReleased) this.userGesture = true;
    };
    // Released without moving the map: a click, keep following.
    const onPointerUp = () => (this.userGesture = false);
    const onWheel = () => this.releaseCamera();
    container.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
    container.addEventListener('wheel', onWheel, { capture: true, passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });
    const onUserMove = (event: { originalEvent?: unknown }) => {
      if (event.originalEvent) this.releaseCamera();
    };
    map.on('movestart', onUserMove);
    map.on('rotatestart', onUserMove);
    map.on('pitchstart', onUserMove);
    map.on('dragstart', () => this.releaseCamera());
    this.unbindCameraInput = () => {
      container.removeEventListener('pointerdown', onPointerDown, { capture: true });
      container.removeEventListener('wheel', onWheel, { capture: true });
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }

  zoomOut(): void {
    this.releaseCamera();
    this.map?.zoomOut();
  }

  private async renderRoute(positions: TripPosition[], events: TripReplayEvent[]): Promise<void> {
    if (!this.map) return;
    if (positions.length && positions === this.renderedPositions) {
      if (this.roadCoordinates.length) this.renderEventMarkers(events);
      return;
    }
    this.renderedPositions = positions;
    const version = ++this.routeVersion;
    this.clearMarkers();
    this.clearRoute();
    if (!positions.length) {
      this.routeRequest?.abort();
      this.routeLoadingChange.emit(false);
      this.map.jumpTo({
        center: [DEFAULT_MAP_CENTER[1], DEFAULT_MAP_CENTER[0]],
        zoom: DEFAULT_MAP_ZOOM,
      });
      return;
    }
    this.routeLoadingChange.emit(true);
    let coordinates: LatLng[];
    // Everything after the loading flag goes up runs inside the try, so a failure anywhere
    // still takes it down again instead of leaving "Matching trip to roads" up for good.
    try {
      const rawPoints = this.showRawPreview(positions);
      this.reveal = {
        pieces: [],
        length: 0,
        shown: 0,
        speed: Math.max(1, this.pathDistance(rawPoints)) / ROUTE_REVEAL_SECONDS,
        complete: false,
      };
      coordinates = await this.getRoadCoordinates(positions);
    } finally {
      if (version === this.routeVersion) this.routeLoadingChange.emit(false);
    }
    if (!this.map || version !== this.routeVersion) return;
    this.roadCoordinates = coordinates;
    if (!this.roadSegments.length) this.roadSegments = [coordinates];
    // Solid trail segments are the matched legs; the interleaved gap bridges
    // live between them in `roadCoordinates` but are never drawn solid. Ranges
    // come from the recorded leg indices because cumulative segment lengths no
    // longer line up once gap geometry sits between legs.
    this.roadSegmentRanges = this.legTimeRanges.map(([, , start, end]) => [
      start,
      end,
    ] as [number, number]);
    if (!this.roadSegmentRanges.length) this.roadSegmentRanges = [[0, coordinates.length - 1]];
    this.roadDistances = this.buildRoadDistances(coordinates);
    this.stopRuns = stationaryRuns(positions);
    this.sampleDistances = sampleRoadDistances(
      positions,
      coordinates,
      this.roadDistances,
      this.stopRuns,
    );
    this.trailPaths = this.roadSegmentRanges.map(([start, end]) => {
      const distances = this.roadDistances.slice(start, end + 1);
      const speeds = distances.map((distance) => this.speedAtRoadDistance(distance, positions));
      return {
        path: coordinates.slice(start, end + 1).map(([lat, lng]) => [lng, lat] as [number, number]),
        distances,
        speedColors: speeds.map((speed) => speedColor(speed, 255)),
        speedGlowColors: speeds.map((speed) => speedColor(speed, 64)),
      };
    });
    const offsets = this.clock()?.timeline();
    if (offsets) this.rebuildMotion(offsets);
    this.completeReveal();
    const colors = getComputedStyle(document.documentElement);
    this.endpointMarkers = [
      this.circleMarker(
        this.roadSegments[0]?.[0] ?? coordinates[0],
        colors.getPropertyValue('--color-success').trim() || '#20a77d',
        'Trip start',
      ),
      this.circleMarker(
        this.roadSegments.at(-1)?.at(-1) ?? coordinates.at(-1)!,
        // Softer than the violations danger red so End reads distinct from events.
        'color-mix(in srgb, var(--color-danger) 65%, white)',
        'Trip end',
      ),
    ];
    this.renderEventMarkers(this.events());
    fitLatLngs(this.map, coordinates, 40, 14, OVERVIEW_CAMERA);
    this.placeVehicle();
  }

  /** Speed (km/h) where the trail is `distance` metres along the road, between the samples either side. */
  private speedAtRoadDistance(distance: number, positions: TripPosition[]): number {
    const samples = this.sampleDistances;
    if (!samples.length) return 0;
    let low = 0, high = samples.length - 1;
    if (distance <= samples[0]) return positions[0]?.speed ?? 0;
    if (distance >= samples[high]) return positions[high]?.speed ?? 0;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (samples[middle] <= distance) low = middle;
      else high = middle;
    }
    const span = samples[high] - samples[low];
    const from = positions[low]?.speed ?? 0, to = positions[high]?.speed ?? from;
    return span > 0 ? from + (to - from) * ((distance - samples[low]) / span) : Math.max(from, to);
  }

  private clearRoute(): void {
    this.roadCoordinates = [];
    this.roadSegments = [];
    this.estimatedGapSegments = [];
    this.legTimeRanges = [];
    this.roadSegmentRanges = [];
    this.roadDistances = [];
    this.sampleDistances = [];
    this.stopRuns = [];
    this.trailPaths = [];
    this.motion = undefined;
    this.reveal = undefined;
    if (this.revealFrame !== undefined) cancelAnimationFrame(this.revealFrame);
    this.revealFrame = undefined;
    if (!this.map || !this.styleReady()) return;
    removeGeoJson(this.map, 'trip-route', ROUTE_LAYER_IDS);
    removeGeoJson(this.map, 'trip-route-raw', ['trip-route-raw-line']);
  }

  // Not map.isStyleLoaded(): that is also false whenever tiles are loading, and
  // a route skipped for that reason would never be drawn.
  private styleReady(): boolean {
    return !!this.map?.getStyle();
  }

  private routeColor(): string {
    return document.documentElement.classList.contains('dark') ? '#c4b5fd' : '#8b19f5';
  }

  // The recorded points draw straight away, so the trip is on screen while OSRM
  // matches it to the road; the matched route then fades in over them.
  private showRawPreview(positions: TripPosition[]): LatLng[] {
    const points = positions
      .map(({ lat, lng }) => [Number(lat), Number(lng)] as LatLng)
      .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0));
    if (!this.map || !this.styleReady() || points.length < 2) return points;
    upsertGeoJson(this.map, 'trip-route-raw', lineFeature(points), [
      {
        id: 'trip-route-raw-line',
        type: 'line',
        paint: { 'line-color': this.routeColor(), 'line-width': 3, 'line-opacity': 0.35 },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      },
    ]);
    fitLatLngs(this.map, points, 40, 14, OVERVIEW_CAMERA);
    return points;
  }

  private fadeOutRawPreview(): void {
    if (this.map?.getLayer('trip-route-raw-line'))
      this.map.setPaintProperty('trip-route-raw-line', 'line-opacity', 0);
  }

  private renderEventMarkers(events: TripReplayEvent[]): void {
    if (!this.map) return;
    this.clearEventMarkers();
    const styles = getComputedStyle(document.documentElement);
    const colors = Object.fromEntries(
      Object.entries(EVENT_DOT_COLORS).map(([type, { variable, fallback }]) => [
        type,
        hexToRgba(styles.getPropertyValue(variable)) ?? hexToRgba(fallback)!,
      ]),
    ) as Record<TripReplayEvent['type'], Rgba>;
    // Placed where the sample really was on the road, the same place the vehicle
    // passes through at that moment of the replay.
    this.eventDots = events.map((event) => {
      const [lat, lng] = this.coordinateAtDistance(this.sampleDistances[event.positionIndex] ?? 0);
      return {
        event,
        position: [lng, lat],
        color: colors[event.type],
        radius: event.type === 'stop' ? 6 : 8,
      };
    });
    this.renderOverlay();
  }

  private clearEventMarkers(): void {
    this.eventDots = [];
    this.eventCards.clear();
    this.hoveredEventId = null;
    this.hideEventCard();
  }

  /**
   * The event dots, on top of the travelled trail and under the vehicle. The selected one grows
   * and takes a brand ring; hovering one shows its card, clicking selects it.
   */
  private eventLayers(): LayersList {
    if (!this.eventDots.length) return [];
    const selectedId = this.selectedEventId();
    return [
      new ScatterplotLayer<EventDot>({
        id: 'trip-events',
        data: this.eventDots,
        getPosition: getEventPosition,
        getFillColor: getEventColor,
        getRadius: (dot) => (dot.event.id === selectedId ? dot.radius * 1.45 : dot.radius),
        getLineColor: (dot) => (dot.event.id === selectedId ? EVENT_SELECTED_RING : EVENT_RING),
        getLineWidth: (dot) => (dot.event.type === 'stop' && dot.event.id !== selectedId ? 0 : 2),
        radiusUnits: 'pixels',
        lineWidthUnits: 'pixels',
        stroked: true,
        billboard: true,
        pickable: true,
        parameters: GROUND_LAYER_PARAMETERS,
        updateTriggers: {
          getRadius: [selectedId],
          getLineColor: [selectedId],
          getLineWidth: [selectedId],
        },
        onHover: (info) => this.hoverEventDot(info),
        onClick: (info) => {
          if (info.object) this.eventSelected.emit(info.object.event);
        },
      }),
    ];
  }

  private hoverEventDot(info: PickingInfo<EventDot>): void {
    const dot = info.object;
    if (this.map) this.map.getCanvas().style.cursor = dot ? 'pointer' : '';
    if (!dot) {
      if (this.hoveredEventId) this.queueHideEventCard();
      this.hoveredEventId = null;
      return;
    }
    if (dot.event.id === this.hoveredEventId) return;
    this.hoveredEventId = dot.event.id;
    this.showEventCard(dot);
  }

  // The road the vehicle has yet to drive, plus the dashed gap estimates. The
  // travelled part is drawn on top by the deck overlay (see trailLayers).
  private renderRouteLayers(): void {
    if (!this.map || !this.styleReady()) return;
    // Still drawing in: the pen redraws what it has (after a theme change wiped the layers).
    if (this.reveal) {
      this.queueRevealFrame();
      return;
    }
    if (this.roadCoordinates.length < 2) return;
    const features: GeoJSON.Feature[] = [];
    for (const [segmentStart, segmentEnd] of this.roadSegmentRanges) {
      const points = this.roadCoordinates.slice(segmentStart, segmentEnd + 1);
      if (points.length >= 2) features.push(lineFeature(points, { kind: 'route' }));
    }
    // Estimated gap bridges (OSRM /route across leg silences) — dashed, never
    // solid, so a user can tell recorded movement from an estimate at a glance.
    for (const segment of this.estimatedGapSegments) {
      if (segment.length >= 2) features.push(lineFeature(segment, { kind: 'estimated' }));
    }
    this.drawRouteLayers({ type: 'FeatureCollection', features });
  }

  /**
   * Puts `data` on the route layers. Layers already on the map just take the new data, so the
   * pen's last frame hands over to the finished route without a flicker; otherwise they are added
   * invisible and MapLibre's paint transition fades them in.
   */
  private drawRouteLayers(data: GeoJSON.FeatureCollection): void {
    if (!this.map) return;
    const source = this.map.getSource('trip-route') as GeoJSONSource | undefined;
    if (source && ROUTE_LAYER_IDS.every((id) => this.map!.getLayer(id))) {
      source.setData(data);
      return;
    }
    const routeColor = this.routeColor();
    upsertGeoJson(this.map, 'trip-route', data, [
      {
        id: 'trip-route-bg',
        type: 'line',
        filter: ['==', ['get', 'kind'], 'route'],
        paint: { 'line-color': routeCasingColor(), 'line-width': 6, 'line-opacity': 0 },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      },
      {
        id: 'trip-route-line',
        type: 'line',
        filter: ['==', ['get', 'kind'], 'route'],
        paint: { 'line-color': routeColor, 'line-width': 3.5, 'line-opacity': 0 },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      },
      {
        id: 'trip-route-estimated',
        type: 'line',
        filter: ['==', ['get', 'kind'], 'estimated'],
        paint: {
          // Same colour as the main trail — the dash pattern alone separates
          // estimated from recorded segments.
          'line-color': routeColor,
          'line-width': 3,
          'line-opacity': 0,
          'line-dasharray': [1.2, 1.6],
        },
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
      },
    ]);
    this.zone.runOutsideAngular(() =>
      requestAnimationFrame(() => {
        for (const [id, opacity] of Object.entries(ROUTE_LAYER_OPACITY))
          if (this.map?.getLayer(id)) this.map.setPaintProperty(id, 'line-opacity', opacity);
      }),
    );
  }

  // ── Loading pen ──────────────────────────────────────────────
  // While OSRM answers come back, the matched road draws itself in from the trip's start over
  // the faint recorded points: each stretch is drawn once everything before it has arrived, and
  // the pen glides along it rather than jumping a whole stretch at a time.

  /** Hands the pen a stretch of road, in trip order, for the run that is still current. */
  private revealPiece(run: AbortController, kind: RoutePiece['kind'], points: LatLng[]): void {
    const reveal = this.reveal;
    if (!reveal || run !== this.routeRequest || run.signal.aborted || points.length < 2) return;
    const distances = this.buildRoadDistances(points);
    reveal.pieces.push({ feature: lineFeature(points, { kind }), kind, points, distances, start: reveal.length });
    reveal.length += distances.at(-1) ?? 0;
    this.queueRevealFrame();
  }

  /** The finished route is ready: the pen finishes drawing, then hands over to it. */
  private completeReveal(): void {
    if (this.reveal) {
      this.reveal.complete = true;
      this.queueRevealFrame();
      return;
    }
    this.renderRouteLayers();
    this.fadeOutRawPreview();
  }

  private queueRevealFrame(): void {
    if (this.revealFrame !== undefined) return;
    this.zone.runOutsideAngular(() => {
      this.revealFrame = requestAnimationFrame(this.stepReveal);
    });
  }

  private readonly stepReveal = (now: number): void => {
    this.revealFrame = undefined;
    const reveal = this.reveal;
    if (!reveal || !this.map) return;
    const dt = reveal.lastFrame === undefined ? 0 : Math.min(0.05, (now - reveal.lastFrame) / 1000);
    reveal.lastFrame = now;
    // A steady pace, faster while far behind the road that has arrived, so it eases into the end.
    const pace = Math.max(reveal.speed, (reveal.length - reveal.shown) * ROUTE_REVEAL_CATCH_UP);
    reveal.shown = this.reducedMotion
      ? reveal.length
      : Math.min(reveal.length, reveal.shown + pace * dt);
    if (this.styleReady()) this.drawRouteLayers(this.revealedRoute(reveal));
    if (reveal.shown < reveal.length) {
      this.queueRevealFrame();
      return;
    }
    // Caught up: wait for the next stretch, or hand over once the route is complete.
    reveal.lastFrame = undefined;
    if (!reveal.complete) return;
    this.reveal = undefined;
    this.renderRouteLayers();
    this.fadeOutRawPreview();
  };

  /** Every stretch the pen has passed, and the one it is drawing cut where the pen is. */
  private revealedRoute(reveal: RouteReveal): GeoJSON.FeatureCollection {
    const features: GeoJSON.Feature[] = [];
    for (const piece of reveal.pieces) {
      const along = reveal.shown - piece.start;
      if (along <= 0) break;
      if (along >= piece.distances.at(-1)!) {
        features.push(piece.feature);
        continue;
      }
      let last = 0;
      while (last + 1 < piece.distances.length && piece.distances[last + 1] <= along) last++;
      const from = piece.points[last];
      const to = piece.points[last + 1];
      const span = piece.distances[last + 1] - piece.distances[last];
      const t = span > 0 ? (along - piece.distances[last]) / span : 0;
      const tip: LatLng = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
      features.push(lineFeature([...piece.points.slice(0, last + 1), tip], { kind: piece.kind }));
      break;
    }
    return { type: 'FeatureCollection', features };
  }

  private circleMarker(point: LatLng, color: string, label: string): maplibregl.Marker {
    const element = markerElement(
      `<span aria-hidden="true" style="display:block;width:16px;height:16px;border:3px solid #fff;border-radius:50%;background:${color};box-shadow:0 2px 7px #18223855"></span>`,
    );
    element.setAttribute('aria-label', label);
    attachTooltip(element, label, 'top');
    return new maplibregl.Marker({ element })
      .setLngLat([point[1], point[0]])
      .setPopup(popup(label))
      .addTo(this.map!);
  }

  private clearMarkers(): void {
    this.vehicleVisible = false;
    this.navCameraEngaged = false;
    this.resetCameraRelease();
    this.displayedCameraCenter = undefined;
    this.stopCameraLoop();
    this.displayedCameraBearing = undefined;
    this.displayedCameraZoom = undefined;
    this.displayedCameraPitch = undefined;
    this.displayedSpeedKph = 0;
    this.targetSpeedKph = 0;
    this.emitDisplayedSpeed();
    this.seekOffset = 0;
    this.cameraSettledFor = 0;
    this.activeStop = undefined;
    this.stopChip?.marker.remove();
    this.vehicleOverlay?.setProps({ layers: [] });
    this.endpointMarkers.forEach((item) => item.remove());
    this.endpointMarkers = [];
    this.clearEventMarkers();
  }

  // Keeps the map in sync with whichever event is selected anywhere in the UI:
  // enlarges its dot — the detail card only appears on hover.
  private applyEventSelection(): void {
    this.renderOverlay();
  }

  private showEventCard(dot: EventDot): void {
    clearTimeout(this.eventCardHideTimer);
    if (!this.map) return;
    let content = this.eventCards.get(dot.event.id);
    if (!content) {
      content = this.eventCardContent(dot.event);
      // The card stays up while the cursor moves onto it to read it.
      content.addEventListener('mouseenter', () => clearTimeout(this.eventCardHideTimer));
      content.addEventListener('mouseleave', () => this.queueHideEventCard());
      this.eventCards.set(dot.event.id, content);
    }
    this.eventCard.setLngLat(dot.position).setDOMContent(content).addTo(this.map);
  }

  // Small delay so moving the cursor between the dot and the card (or within
  // the card) never makes it flicker away mid-read.
  private queueHideEventCard(): void {
    if (this.eventCardHideTimer !== undefined) clearTimeout(this.eventCardHideTimer);
    this.eventCardHideTimer = window.setTimeout(() => {
      this.eventCardHideTimer = undefined;
      this.hideEventCard();
    }, 90);
  }

  private hideEventCard(): void {
    clearTimeout(this.eventCardHideTimer);
    this.eventCardHideTimer = undefined;
    this.eventCard.remove();
  }

  // Built with DOM APIs + textContent so API-sourced labels can never inject
  // markup, and every element picks up its color from theme CSS variables.
  private eventCardContent(event: TripReplayEvent): HTMLElement {
    const position = this.positions()[Math.max(0, event.positionIndex)];
    const time = position ? this.clockTime(position.timestamp ?? position.time) : '—:—';
    const speed = position ? ` · ${position.speed} km/h` : '';
    const root = document.createElement('div');
    root.className = `trip-event-popup type-${event.type}`;
    const header = document.createElement('header');
    const dot = document.createElement('i');
    dot.setAttribute('aria-hidden', 'true');
    if (event.type === 'violation') {
      dot.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${event.icon ?? ''}</svg>`;
    } else {
      dot.textContent = event.type === 'dashcam' ? '\u25CF' : '\u25CF';
    }
    const title = document.createElement('strong');
    title.textContent = event.label;
    header.append(dot, title);
    const meta = document.createElement('p');
    meta.className = 'meta';
    meta.textContent = `${time}${speed}`;
    const detail = document.createElement('p');
    detail.className = 'detail';
    detail.textContent = event.detail;
    root.append(header, meta, detail);
    return root;
  }

  private clockTime(value: string | undefined): string {
    if (!value) return '—:—';
    const date = new Date(value);
    if (!Number.isNaN(date.getTime()))
      return new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', hour12: false })
        .format(date);
    return value.match(/\b\d{1,2}:\d{2}\b/)?.[0] ?? value;
  }

  private async getRoadCoordinates(positions: TripPosition[]): Promise<LatLng[]> {
    // Raw fallback never includes (0,0) device defaults or unparseable coords —
    // it must match what the OSRM path is allowed to draw (B4).
    const fallback = roundCorners(
      positions
        .map(({ lat, lng }) => [Number(lat), Number(lng)] as LatLng)
        .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)),
    );
    this.routeRequest?.abort();
    // Capture the run's controller: batches attach to THIS signal so a
    // superseding render's controller can never strand an old-run batch (B9).
    const run = new AbortController();
    this.routeRequest = run;
    try {
      const legs = this.buildMatchLegs(positions);
      // Every leg's match and every gap between legs goes to OSRM up front, queued in trip
      // order (the gap into a leg before the leg), so the start of the trip comes back first.
      const requests = legs.map((leg, index) => ({
        gap: index ? this.estimateGap(legs[index - 1].at(-1)!, leg[0], run.signal) : undefined,
        match: this.matchLegToRoad(leg, run.signal),
      }));
      // Then they are put together in order, each stretch handed to the loading pen as it lands.
      const segments: LatLng[][] = [];
      const gapSegments: LatLng[][] = [];
      const legEnds: Array<[OsrmTrailPoint, OsrmTrailPoint]> = [];
      const legTimeRanges: Array<[number, number, number, number]> = [];
      const merged: LatLng[] = [];
      let previous = -1;
      for (const [index, leg] of legs.entries()) {
        const segment = roundCorners(await requests[index].match);
        if (!segment.length) continue;
        if (previous >= 0) {
          // Gap estimation between legs: EVERY gap is bridged with the OSRM
          // /route road path, rendered as a DASHED estimate. The bridge is
          // also spliced into the marker coordinate stream between the two
          // legs so playback drives over the gap instead of teleporting.
          // A leg that matched nothing is skipped, so the gap then runs from the last one kept.
          const gap = previous === index - 1
            ? requests[index].gap!
            : this.estimateGap(legs[previous].at(-1)!, leg[0], run.signal);
          const estimated = roundCorners(await gap);
          if (estimated.length >= 2) {
            gapSegments.push(estimated);
            this.appendGeometry(merged, estimated);
            this.revealPiece(run, 'estimated', estimated);
          }
        }
        const segmentStart = merged.length;
        segments.push(this.trimSeam(segments.at(-1), segment));
        const appended = segments.at(-1)!;
        for (const point of appended) this.appendGeometry(merged, [point]);
        legTimeRanges.push([
          leg[0]._ts,
          leg.at(-1)!._ts,
          segmentStart,
          merged.length - 1,
        ]);
        legEnds.push([leg[0], leg.at(-1)!]);
        this.revealPiece(run, 'route', merged.slice(segmentStart));
        previous = index;
      }
      // A newer trip took over: leave its state alone.
      if (run.signal.aborted) return fallback;
      this.estimatedGapSegments = gapSegments;
      this.legEnds = legEnds;
      this.legTimeRanges = legTimeRanges;
      if (!merged.length) {
        this.roadSegments = [fallback];
        return fallback;
      }
      this.roadSegments = segments;
      return merged;
    } catch {
      // Fallback road has no leg ranges — stale ones would misplace the solid
      // segment ranges, so drop them with the rest of the run's state.
      this.legTimeRanges = [];
      if (!run.signal.aborted) this.roadSegments = [fallback];
      return fallback;
    }
  }

  // Trims leading vertices of an incoming run of coordinates that duplicate the
  // previous run's tail (batch/leg/route seams), so no road stretch is doubled.
  private trimSeam(previous: LatLng[] | undefined, incoming: LatLng[]): LatLng[] {
    if (!previous?.length || incoming.length < 2) return incoming;
    const trimmed = incoming.slice();
    while (
      trimmed.length > 1 &&
      previous.length > 1 &&
      this.distanceBetweenCoordinates(previous.at(-1)!, trimmed[0]) < 12
    )
      trimmed.shift();
    return trimmed;
  }

  // Gap classification: the fixes are always chronological, so ANY gap between
  // two consecutive legs — close or far, regardless of implied speed — is
  // bridged with the OSRM /route road path (the shortest drivable connection
  // between the two points). Never a straight line, never a hole. Only a
  // degenerate zero-length gap skips the request.
  private async estimateGap(
    from: OsrmTrailPoint,
    to: OsrmTrailPoint,
    runSignal: AbortSignal | undefined,
  ): Promise<LatLng[]> {
    if (this.haversine(from.lat, from.lng, to.lat, to.lng) < 1) return [];
    if ((to._ts - from._ts) / 1000 <= 0) return [];
    return (await this.sendSnapToRoadRequestRoute(from, to, runSignal)) ?? [];
  }

  // Cleans + segments the raw fix stream into independent legs before OSRM
  // /match — port of QE-demo-fixes buildMatchLegs(). Fixes the "phantom loop
  // while parked" issue:
  //   1. Teleport handling: moderate impossible jumps are missed packets, not
  //      corruption — the point is kept and starts a NEW leg (never bridged by
  //      a match OR raw fallback). Only > TELEPORT_DROP_DISTANCE_M excursions
  //      are dropped as corrupt.
  //   2. Stationary GPS jitter (parked drift of a few metres) collapses to ONE
  //      representative point, so /match never picks between two adjacent
  //      parking lanes for a vehicle that never moved.
  //   3. Legs split on real silences (> 180 s AND > 100 m), or right after a
  //      dropped teleport fix.
  private buildMatchLegs(positions: TripPosition[]): OsrmTrailPoint[][] {
    const parsed: OsrmTrailPoint[] = [];
    for (const p of positions) {
      const lat = Number(p.lat);
      const lng = Number(p.lng);
      const ts = p.timestamp ? new Date(p.timestamp).getTime() : NaN;
      // Invalid coords (incl. (0,0) device defaults) and points without a
      // parseable timestamp never enter the pipeline.
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue;
      if (!Number.isFinite(ts)) continue;
      // Exact duplicate fixes (QE-demo-fixes createSnapToRoad dedupe) would
      // skew /match's timestamp interpolation.
      const prev = parsed.at(-1);
      if (prev && prev.lat === lat && prev.lng === lng && prev._ts === ts) continue;
      parsed.push({ lat, lng, _ts: ts, speed: Number(p.speed) || 0 });
    }
    parsed.sort((a, b) => a._ts - b._ts);

    // 1. Teleport handling. The point surviving right after a drop gets
    //    flagged — we don't know the vehicle's real path across a corrupted
    //    fix, so it must start a new leg rather than being bridged.
    const cleaned: OsrmTrailPoint[] = [];
    let breakBeforeNextAcceptedPoint = false;
    for (const point of parsed) {
      const prev = cleaned.at(-1);
      if (prev) {
        const dt = (point._ts - prev._ts) / 1000;
        const dist = this.haversine(prev.lat, prev.lng, point.lat, point.lng);
        const impliedSpeed = dt > 0 ? dist / dt : 0;
        if (impliedSpeed > TELEPORT_MPS && dist > 100) {
          // A kilometre-scale jump followed by coherent fixes is normally
          // missing packets, not bad new positions — keep it as the start of
          // an independent leg.
          if (dist <= TELEPORT_DROP_DISTANCE_M) {
            point._afterDrop = true;
            breakBeforeNextAcceptedPoint = false;
            cleaned.push(point);
            continue;
          }
          breakBeforeNextAcceptedPoint = true;
          continue;
        }
      }
      if (breakBeforeNextAcceptedPoint) {
        point._afterDrop = true;
        breakBeforeNextAcceptedPoint = false;
      }
      cleaned.push(point);
    }

    // 2. Collapse stationary jitter runs into a single representative point
    //    (the run anchor). Runs never cross an _afterDrop leg boundary.
    const collapsed: OsrmTrailPoint[] = [];
    let i = 0;
    while (i < cleaned.length) {
      let j = i;
      while (
        j + 1 < cleaned.length &&
        !cleaned[j + 1]._afterDrop &&
        this.haversine(cleaned[i].lat, cleaned[i].lng, cleaned[j + 1].lat, cleaned[j + 1].lng) <
          IDLE_DISTANCE_M
      )
        j++;
      if (j - i + 1 >= IDLE_MIN_RUN) collapsed.push(cleaned[i]);
      else for (let k = i; k <= j; k++) collapsed.push(cleaned[k]);
      i = j + 1;
    }

    // 3. Split into legs on real time gaps or right after a dropped teleport
    //    fix — OSRM (and the raw fallback) must never bridge either break.
    const legs: OsrmTrailPoint[][] = [];
    let leg: OsrmTrailPoint[] = [];
    for (const point of collapsed) {
      const previous = leg.at(-1);
      const gapBreak =
        previous &&
        (point._ts - previous._ts) / 1000 > LEG_GAP_SECONDS &&
        this.haversine(previous.lat, previous.lng, point.lat, point.lng) > LEG_GAP_DISTANCE_M;
      if (leg.length && (gapBreak || point._afterDrop)) {
        if (leg.length > 1) legs.push(leg);
        leg = [];
      }
      leg.push(point);
    }
    if (leg.length > 1) legs.push(leg);
    return legs;
  }

  // Appends matched geometry to a running coordinate list, collapsing
  // consecutive points that are effectively on top of each other (this quietly
  // absorbs batch-overlap seams, as in QE-demo-fixes appendGeometry).
  private appendGeometry(target: LatLng[], coords: LatLng[]): void {
    for (const point of coords) {
      const last = target.at(-1);
      if (!last || this.distanceBetweenCoordinates(last, point) > 1) target.push(point);
    }
  }

  // Max distance from any matched vertex to the raw fix polyline (QE-demo-fixes
  // matchFollowsRawTrail). A match that leaves the recorded GPS corridor is a
  // shortcut/detour invented by the matcher — collapse-loop or parallel-road —
  // and must fall back to raw.
  private pointToSegmentMeters(p: LatLng, a: LatLng, b: LatLng): number {
    const radius = 6_371_000;
    const refLat = ((p[0] + a[0] + b[0]) / 3) * (Math.PI / 180);
    const project = (q: LatLng) => ({
      x: q[1] * (Math.PI / 180) * Math.cos(refLat) * radius,
      y: q[0] * (Math.PI / 180) * radius,
    });
    const pp = project(p);
    const aa = project(a);
    const bb = project(b);
    const vx = bb.x - aa.x;
    const vy = bb.y - aa.y;
    const wx = pp.x - aa.x;
    const wy = pp.y - aa.y;
    const vv = vx * vx + vy * vy;
    if (vv === 0) return Math.sqrt(wx * wx + wy * wy);
    const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / vv));
    const dx = pp.x - (aa.x + t * vx);
    const dy = pp.y - (aa.y + t * vy);
    return Math.sqrt(dx * dx + dy * dy);
  }

  private distanceToRawPolylineMeters(point: LatLng, raw: LatLng[]): number {
    if (!raw.length) return Number.POSITIVE_INFINITY;
    if (raw.length === 1) return this.distanceBetweenCoordinates(point, raw[0]);
    let best = Number.POSITIVE_INFINITY;
    for (let i = 1; i < raw.length; i++)
      best = Math.min(best, this.pointToSegmentMeters(point, raw[i - 1], raw[i]));
    return best;
  }

  private matchFollowsRawTrail(geometry: LatLng[], raw: LatLng[]): boolean {
    if (geometry.length < 2 || raw.length < 2) return false;
    const maxSamples = 250;
    const step = Math.max(1, Math.floor(geometry.length / maxSamples));
    const distances: number[] = [];
    for (let i = 0; i < geometry.length; i += step)
      distances.push(this.distanceToRawPolylineMeters(geometry[i], raw));
    if ((geometry.length - 1) % step !== 0)
      distances.push(this.distanceToRawPolylineMeters(geometry.at(-1)!, raw));
    const sorted = distances.slice().sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
    const maxDistance = sorted.at(-1)!;
    const outlierFraction =
      distances.filter((d) => d > MATCH_CORRIDOR_P95_M).length / distances.length;
    return !(
      maxDistance > MATCH_CORRIDOR_MAX_M ||
      p95 > MATCH_CORRIDOR_P95_M ||
      outlierFraction > MATCH_CORRIDOR_OUTLIER_FRACTION
    );
  }

  // Matches a single leg: tight radius first, then a wider radius (sparse road
  // coverage often just needs more room to find the nearest mapped road), and
  // only falls back to the leg's own raw points as a last resort.
  private async matchLegToRoad(
    leg: OsrmTrailPoint[],
    runSignal: AbortSignal | undefined,
  ): Promise<LatLng[]> {
    const geometry =
      (await this.attemptMatch(leg, MATCH_RADIUS_M, runSignal)) ??
      (await this.attemptMatch(leg, MATCH_RADIUS_WIDE_M, runSignal)) ??
      (await this.attemptMatch(leg, MATCH_RADIUS_LAST_M, runSignal));
    return geometry ?? leg.map((p) => [p.lat, p.lng] as LatLng);
  }

  // Runs OSRM /match over a leg's batches at a uniform radius. Returns null if
  // nothing acceptable came back (confidence, detour ratio, or raw-corridor
  // violation) so the caller can retry wider or fall back to raw.
  private async attemptMatch(
    leg: OsrmTrailPoint[],
    radiusM: number,
    runSignal: AbortSignal | undefined,
  ): Promise<LatLng[] | null> {
    const batches = this.buildBatches(leg, MATCH_BATCH_SIZE, MATCH_BATCH_OVERLAP);
    // All batches at once; they join back up in order.
    const results = await Promise.all(
      batches.map((batch) => this.sendSnapToRoadRequestMatch(batch, radiusM, runSignal)),
    );
    const geometry: LatLng[] = [];
    let matchedAnything = false;
    for (const result of results) {
      if (!result) continue;
      matchedAnything = true;
      this.appendGeometry(geometry, result);
    }
    if (!matchedAnything || geometry.length < 2) return null;
    // Reject a "confidently wrong" match: real road geometry for a moving leg
    // tracks close to the raw distance covered. A jog onto a parallel road
    // inflates matched length well past that.
    const rawLength = this.pathDistance(leg.map((p) => [p.lat, p.lng] as LatLng));
    const matchedLength = this.pathDistance(geometry);
    if (rawLength > 0 && matchedLength / rawLength > DETOUR_RATIO_MAX) return null;
    const rawGeometry = leg.map((p) => [p.lat, p.lng] as LatLng);
    if (!this.matchFollowsRawTrail(geometry, rawGeometry)) return null;
    // /match can omit tracepoints at a leg boundary. Restoring only nearby raw
    // endpoints closes those artificial visual cuts without accepting a detour.
    const firstRaw = rawGeometry[0];
    const lastRaw = rawGeometry.at(-1)!;
    if (this.distanceBetweenCoordinates(firstRaw, geometry[0]) <= LEG_GAP_DISTANCE_M)
      geometry.unshift(firstRaw);
    if (this.distanceBetweenCoordinates(lastRaw, geometry.at(-1)!) <= LEG_GAP_DISTANCE_M)
      geometry.push(lastRaw);
    return geometry;
  }

  private buildBatches(
    points: OsrmTrailPoint[],
    size: number,
    overlap: number,
  ): OsrmTrailPoint[][] {
    const batches: OsrmTrailPoint[][] = [];
    for (let i = 0; i < points.length; i += size - overlap) {
      const end = Math.min(i + size, points.length);
      if (end - i < 2) {
        // A trailing 1-point remainder would match nothing and be appended as a
        // stray raw vertex — fold it into the previous batch instead (B2).
        if (batches.length) batches.at(-1)!.push(points[i]);
        else batches.push(points.slice(i, end));
        break;
      }
      batches.push(points.slice(i, end));
    }
    return batches;
  }

  private async sendSnapToRoadRequestMatch(
    points: OsrmTrailPoint[],
    radiusM: number,
    runSignal: AbortSignal | undefined,
  ): Promise<LatLng[] | null> {
    if (points.length < 2) return null;
    const coords = points.map((p) => `${p.lng},${p.lat}`).join(';');
    const timestamps = points.map((p) => Math.floor(p._ts / 1000)).join(';');
    // Uniform radius across the whole attempt — per-point speed-based radiuses
    // let slow pickup-loop points snap 60 m onto a nearby main road.
    const radiuses = points.map(() => radiusM).join(';');
    const url =
      `${environment.osrmBaseUrl}/match/v1/driving/${coords}` +
      `?timestamps=${timestamps}&radiuses=${radiuses}&overview=full&geometries=geojson&gaps=split&tidy=true`;
    return this.osrmGeometryRequest<{
      code?: string;
      matchings?: Array<{
        geometry?: { coordinates?: Array<[number, number]> };
        confidence?: number;
      }>;
    }>(url, runSignal, (result) => {
      if (result.code !== 'Ok') return null;
      const merged: LatLng[] = [];
      for (const matching of result.matchings ?? []) {
        const confidence = matching.confidence ?? 0;
        if (confidence < MATCH_CONFIDENCE_MIN) continue;
        const coords = (matching.geometry?.coordinates ?? []).map(
          ([lng, lat]) => [lat, lng] as LatLng,
        );
        if (coords.length < 2) continue;
        this.appendGeometry(merged, coords);
      }
      if (merged.length < 2) return null;
      return merged;
    });
  }

  // Bridges a gap between two legs with the actual road path from the OSRM
  // /route service. No speed/detour rejection: the fixes are chronological, so
  // whatever drivable path OSRM returns IS the estimate.
  private async sendSnapToRoadRequestRoute(
    from: OsrmTrailPoint,
    to: OsrmTrailPoint,
    runSignal: AbortSignal | undefined,
  ): Promise<LatLng[] | null> {
    const coords = `${from.lng},${from.lat};${to.lng},${to.lat}`;
    const url =
      `${environment.osrmBaseUrl}/route/v1/driving/${coords}` +
      `?overview=full&geometries=geojson&alternatives=false&steps=false`;
    return this.osrmGeometryRequest<{
      code?: string;
      routes?: Array<{
        distance?: number;
        geometry?: { coordinates?: Array<[number, number]> };
      }>;
    }>(url, runSignal, (result) => {
      if (result.code !== 'Ok') return null;
      const route = result.routes?.[0];
      const routeCoords = (route?.geometry?.coordinates ?? []).map(
        ([lng, lat]) => [lat, lng] as LatLng,
      );
      if (routeCoords.length < 2) return null;
      const routeDistance = route?.distance ?? 0;
      if (!Number.isFinite(routeDistance) || routeDistance <= 0) return null;
      return routeCoords;
    });
  }

  // Shared OSRM plumbing: fetch with timeout + run-signal propagation, JSON
  // parse, and delegate validation/extraction to the caller's extractor. At most
  // OSRM_PARALLEL_REQUESTS are in flight; the rest wait in the order they were asked for.
  private osrmGeometryRequest<T>(
    url: string,
    runSignal: AbortSignal | undefined,
    extract: (result: T) => LatLng[] | null,
  ): Promise<LatLng[] | null> {
    return this.osrmQueue(() => this.fetchOsrmGeometry(url, runSignal, extract));
  }

  private async fetchOsrmGeometry<T>(
    url: string,
    runSignal: AbortSignal | undefined,
    extract: (result: T) => LatLng[] | null,
  ): Promise<LatLng[] | null> {
    // A superseded trip's queued requests drop out without going to the network.
    if (runSignal?.aborted) return null;
    const controller = new AbortController();
    // The timeout covers the body as well as the headers: a reply that stalls half-way would
    // otherwise hold one of the OSRM_PARALLEL_REQUESTS slots for good.
    const timeout = setTimeout(() => controller.abort(), OSRM_REQUEST_TIMEOUT_MS);
    const abort = () => controller.abort();
    runSignal?.addEventListener('abort', abort, { once: true });
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) return null;
      return extract((await response.json()) as T);
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
      runSignal?.removeEventListener('abort', abort);
    }
  }

  private haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const radians = (v: number) => (v * Math.PI) / 180;
    const dLat = radians(lat2 - lat1);
    const dLng = radians(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLng / 2) ** 2;
    return 12_742_000 * Math.asin(Math.sqrt(a));
  }

  private pathDistance(points: LatLng[]): number {
    let distance = 0;
    for (let index = 1; index < points.length; index++)
      distance += this.distanceBetweenCoordinates(points[index - 1], points[index]);
    return distance;
  }

  private distanceBetweenCoordinates(a: LatLng, b: LatLng): number {
    const radians = (value: number) => (value * Math.PI) / 180;
    const lat = radians(b[0] - a[0]),
      lng = radians(b[1] - a[1]);
    const value =
      Math.sin(lat / 2) ** 2 +
      Math.cos(radians(a[0])) * Math.cos(radians(b[0])) * Math.sin(lng / 2) ** 2;
    return 12_742_000 * Math.asin(Math.sqrt(value));
  }

  private buildRoadDistances(coordinates: LatLng[]): number[] {
    const distances = [0];
    for (let index = 1; index < coordinates.length; index++)
      distances.push(
        distances[index - 1] +
          this.distanceBetweenCoordinates(coordinates[index - 1], coordinates[index]),
      );
    return distances;
  }

  private rebuildMotion(offsets: readonly number[]): void {
    this.motion =
      offsets.length && offsets.length === this.sampleDistances.length
        ? buildMotionCurve(offsets, this.sampleDistances, this.stopRuns)
        : undefined;
  }

  // Puts the vehicle on the trail where the playhead already is, so a trail that
  // finishes matching mid-play joins the replay in the right place.
  private placeVehicle(): void {
    if (!this.roadCoordinates.length) return;
    const clock = this.clock();
    const distance = this.motion?.at(clock?.playheadMs ?? 0) ?? 0;
    this.seenSeeks = clock?.seeks() ?? 0;
    this.seekOffset = 0;
    this.displayedRoadDistance = distance;
    this.displayedHeading = undefined;
    const heading = this.rawHeadingAtDistance(distance);
    this.displayedHeading = heading;
    this.targetSpeedKph = this.speedAtPlayhead();
    this.displayedSpeedKph = this.targetSpeedKph;
    this.vehicle.body.reset();
    this.bodyDistance = undefined;
    this.vehicleVisible = true;
    const position = this.coordinateAtDistance(distance);
    this.displayedPosition[0] = position[0];
    this.displayedPosition[1] = position[1];
    this.positionVehicle(position, heading);
    this.startCameraLoop();
  }

  private positionVehicle(position: LatLng, heading: number): void {
    this.vehicleAt.lat = position[0];
    this.vehicleAt.lng = position[1];
    this.vehicleAt.heading = heading;
    this.renderOverlay();
  }

  private renderOverlay(): void {
    if (!this.vehicleVisible || !this.map) return;
    const layers: LayersList = [
      ...this.trailLayers(),
      ...this.eventLayers(),
      ...this.vehicle.layers({ ...this.vehicleAt, zoom: this.map.getZoom() }),
    ];
    this.vehicleOverlay?.setProps({ layers });
  }

  /**
   * Body lean and nose dip from the real trip (its speed and the road's curvature), so they look
   * the same at every playback speed and settle level at rest.
   */
  private updateBodyMotion(heading: number, dt: number): void {
    const distance = this.displayedRoadDistance;
    const travelled = this.bodyDistance === undefined ? 0 : distance - this.bodyDistance;
    this.bodyDistance = distance;
    this.vehicle.body.update(heading, this.displayedSpeedKph, travelled, dt, this.reducedMotion);
  }

  // The travelled trail. The path sits on the GPU once and only `currentTime`
  // changes per frame, so it grows smoothly under the vehicle at any trip length.
  private trailLayers(): LayersList {
    if (!this.trailPaths.length) return [];
    const dark = document.documentElement.classList.contains('dark');
    // Speed colouring paints each point by the speed driven there; the glow follows it.
    const bySpeed = this.speedTrail();
    const shared = {
      data: this.trailPaths,
      getPath: getTrailPath,
      getTimestamps: getTrailDistances,
      currentTime: this.displayedRoadDistance,
      fadeTrail: false,
      capRounded: true,
      jointRounded: true,
      widthUnits: 'pixels' as const,
      pickable: false,
      parameters: GROUND_LAYER_PARAMETERS,
    };
    return [
      new TripsLayer<TrailPath>({
        ...shared,
        id: 'trip-trail-glow',
        getWidth: TRAIL_GLOW_WIDTH_PX,
        getColor: bySpeed ? getTrailSpeedGlowColors : dark ? TRAIL_GLOW_DARK : TRAIL_GLOW_LIGHT,
        updateTriggers: { getColor: [bySpeed, dark] },
      }),
      new TripsLayer<TrailPath>({
        ...shared,
        id: 'trip-trail-casing',
        getWidth: TRAIL_CASING_WIDTH_PX,
        getColor: dark ? TRAIL_CASING_DARK : TRAIL_CASING_LIGHT,
        updateTriggers: { getColor: [dark] },
      }),
      new TripsLayer<TrailPath>({
        ...shared,
        id: 'trip-trail',
        getWidth: TRAIL_WIDTH_PX,
        getColor: bySpeed ? getTrailSpeedColors : dark ? TRAIL_COLOR_DARK : TRAIL_COLOR_LIGHT,
        updateTriggers: { getColor: [bySpeed, dark] },
      }),
    ];
  }

  private coordinateAt(progress: number, out?: LatLng): LatLng {
    const lower = Math.max(0, Math.min(Math.floor(progress), this.roadCoordinates.length - 1));
    const upper = Math.min(lower + 1, this.roadCoordinates.length - 1),
      fraction = progress - lower;
    const start = this.roadCoordinates[lower],
      end = this.roadCoordinates[upper];
    const lat = start[0] + (end[0] - start[0]) * fraction;
    const lng = start[1] + (end[1] - start[1]) * fraction;
    if (out) {
      out[0] = lat;
      out[1] = lng;
      return out;
    }
    return [lat, lng];
  }

  private progressAtDistance(distance: number): number {
    if (this.roadDistances.length < 2) return 0;
    const clamped = Math.max(0, Math.min(distance, this.roadDistances.at(-1) ?? 0));
    let low = 0,
      high = this.roadDistances.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (this.roadDistances[middle] <= clamped) low = middle;
      else high = middle - 1;
    }
    const upper = Math.min(low + 1, this.roadDistances.length - 1);
    const segmentLength = this.roadDistances[upper] - this.roadDistances[low];
    return low + (segmentLength > 0 ? (clamped - this.roadDistances[low]) / segmentLength : 0);
  }

  private coordinateAtDistance(distance: number, out?: LatLng): LatLng {
    return this.coordinateAt(this.progressAtDistance(distance), out);
  }

  private rawHeadingAtDistance(distance: number): number {
    const from = this.coordinateAtDistance(distance - 5, this.bearingFromScratch);
    const to = this.coordinateAtDistance(distance + 9, this.bearingToScratch);
    if (this.distanceBetweenCoordinates(from, to) < 1 && this.displayedHeading !== undefined)
      return this.displayedHeading;
    return this.calculateBearing(from, to);
  }

  private cameraHeadingAtDistance(distance: number, speedKph: number): number {
    const speedFactor = Math.max(0, Math.min(speedKph / 100, 1));
    const reach = 1 + this.playbackPullBack();
    const tangentHalfLength = (10 + speedFactor * 12) * reach;
    const lookAhead = (35 + speedFactor * 75) * reach;
    const samples = 6;
    let vectorX = 0;
    let vectorY = 0;
    let totalWeight = 0;

    // Blend several local road tangents instead of measuring one long chord
    // through a corner. As each tangent enters the window, a large turn is
    // introduced progressively rather than as one abrupt target-bearing jump.
    for (let index = 0; index < samples; index++) {
      const progress = index / (samples - 1);
      const sampleDistance = distance + progress * lookAhead;
      const from = this.coordinateAtDistance(
        sampleDistance - tangentHalfLength,
        this.bearingFromScratch,
      );
      const to = this.coordinateAtDistance(
        sampleDistance + tangentHalfLength,
        this.bearingToScratch,
      );
      if (this.distanceBetweenCoordinates(from, to) < 1) continue;
      const radians = (this.calculateBearing(from, to) * Math.PI) / 180;
      const weight = 1 - progress * 0.65;
      vectorX += Math.cos(radians) * weight;
      vectorY += Math.sin(radians) * weight;
      totalWeight += weight;
    }

    if (totalWeight === 0)
      return this.displayedCameraBearing ?? this.displayedHeading ?? 0;
    return ((Math.atan2(vectorY, vectorX) * 180) / Math.PI + 360) % 360;
  }

  private calculateBearing(start: LatLng, end: LatLng): number {
    const rad = (value: number) => (value * Math.PI) / 180;
    const startLat = rad(start[0]),
      endLat = rad(end[0]),
      delta = rad(end[1] - start[1]);
    const y = Math.sin(delta) * Math.cos(endLat);
    const x =
      Math.cos(startLat) * Math.sin(endLat) -
      Math.sin(startLat) * Math.cos(endLat) * Math.cos(delta);
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  private smoothVehicleHeading(next: number, dt: number): number {
    if (this.displayedHeading === undefined) return (this.displayedHeading = next);
    const current = ((this.displayedHeading % 360) + 360) % 360;
    const delta = ((next - current + 540) % 360) - 180;
    const blend = 1 - Math.exp(-VEHICLE_HEADING_DAMPING * dt);
    return (this.displayedHeading += delta * blend);
  }

  // Faster playback pulls the camera back: the road stays readable at speed and
  // the map's tiles can keep up with the vehicle. Zoom levels, so 1 is half the scale.
  private playbackPullBack(): number {
    const speed = this.clock()?.speedSetting ?? SLOWEST_PLAYBACK_SPEED;
    return Math.max(
      0,
      Math.min(Math.log2(speed / SLOWEST_PLAYBACK_SPEED) * 0.7, MAX_PLAYBACK_PULL_BACK),
    );
  }

  private cameraParamsForSpeed(speedKph: number): {
    zoom: number;
    pitch: number;
    lookAhead: number;
  } {
    // One zoom and tilt per playback speed: the vehicle's own speed shows in how fast it
    // crosses the map, and zooming out as it sped up shrank that motion and kept the map
    // breathing. Only the look-ahead grows with speed, showing more of the road coming up
    // without changing the scale.
    const t = Math.max(0, Math.min(speedKph / 100, 1));
    const pullBack = this.playbackPullBack();
    return {
      zoom: NAVIGATION_ZOOM - pullBack,
      pitch: NAVIGATION_PITCH - pullBack * 5,
      lookAhead: (28 + t * 90) * 2 ** pullBack,
    };
  }

  private cameraCenterAhead(lookAheadMetres: number): [number, number] {
    const point = this.coordinateAtDistance(
      this.displayedRoadDistance + lookAheadMetres,
      this.cameraPointScratch,
    );
    this.cameraCenterScratch[0] = point[1];
    this.cameraCenterScratch[1] = point[0];
    return this.cameraCenterScratch;
  }

  // The camera centre chases its target rather than sitting on it, which covers
  // nav mode taking over from the overview and seeks with the same glide.
  private dampedCameraCenter(lookAheadMetres: number, dt: number): [number, number] {
    const target = this.cameraCenterAhead(lookAheadMetres);
    const center = this.displayedCameraCenter!;
    const t = 1 - Math.exp(-CAMERA_CENTER_DAMPING * dt);
    center[0] += (target[0] - center[0]) * t;
    center[1] += (target[1] - center[1]) * t;
    return center;
  }

  // Back out to the whole trip once a replay ends or is stopped.
  private showOverview(): void {
    if (!this.map || !this.navCameraEngaged) return;
    this.navCameraEngaged = false;
    this.resetCameraRelease();
    this.displayedCameraCenter = undefined;
    this.displayedCameraBearing = undefined;
    this.displayedCameraZoom = undefined;
    this.displayedCameraPitch = undefined;
    fitLatLngs(this.map, this.roadCoordinates, 40, 14, { ...OVERVIEW_CAMERA, duration: 1400 });
  }

  private startCameraLoop(): void {
    if (this.cameraFrame !== undefined || !this.map) return;
    this.zone.runOutsideAngular(() => {
      const step = (now: number) => {
        if (!this.map || !this.vehicleVisible) {
          this.stopCameraLoop();
          return;
        }
        const dt =
          this.lastCameraFrameTime !== undefined
            ? Math.min((now - this.lastCameraFrameTime) / 1000, 0.1)
            : 1 / 60;
        this.lastCameraFrameTime = now;
        this.applyMovementFrame(now, dt);
        // Keep the map camera on the same display-synchronised frame as the
        // vehicle. Throttling this independently makes the whole replay appear
        // to run at 24/30 fps even though the model itself updates at 60 fps.
        this.applyCameraFrame(dt);
        if (this.shouldContinueAnimation()) this.cameraFrame = requestAnimationFrame(step);
        else this.stopCameraLoop();
      };
      this.cameraSettledFor = 0;
      this.cameraFrame = requestAnimationFrame(step);
    });
  }

  private stopCameraLoop(): void {
    if (this.cameraFrame !== undefined) cancelAnimationFrame(this.cameraFrame);
    this.cameraFrame = undefined;
    this.lastCameraFrameTime = undefined;
  }

  private applyCameraFrame(dt: number): void {
    if (!this.map) return;
    this.displayedSpeedKph +=
      (this.targetSpeedKph - this.displayedSpeedKph) * (1 - Math.exp(-SPEED_DAMPING * dt));
    this.emitDisplayedSpeed();
    // Until the replay is played, keep the camera on the trail overview the
    // route render fitted. This stops the very first vehicle frame from
    // yanking the view onto the marker before the user starts the playback.
    // With reduced motion the overview stays put and only the vehicle moves.
    if (this.clock()?.playing() && !this.reducedMotion) this.navCameraEngaged = true;
    // The user has the camera (or is holding the map): leave it where they put it.
    if (!this.navCameraEngaged || this.cameraReleased || this.userGesture) {
      this.cameraSettledFor = CAMERA_SETTLE_SECONDS;
      return;
    }
    if (this.displayedCameraCenter === undefined) {
      const center = this.map.getCenter();
      this.displayedCameraCenter = [center.lng, center.lat];
    }
    const {
      zoom: targetZoom,
      pitch: targetPitch,
      lookAhead,
    } = this.cameraParamsForSpeed(this.displayedSpeedKph);
    const targetHeading = this.cameraHeadingAtDistance(
      this.displayedRoadDistance,
      this.displayedSpeedKph,
    );

    // On first engagement, seed from the map's current camera so the
    // transition into nav mode eases smoothly instead of snapping.
    if (this.displayedCameraBearing === undefined)
      this.displayedCameraBearing = this.map.getBearing();
    if (this.displayedCameraZoom === undefined) this.displayedCameraZoom = this.map.getZoom();
    if (this.displayedCameraPitch === undefined) this.displayedCameraPitch = this.map.getPitch();

    const bearingT = 1 - Math.exp(-CAMERA_BEARING_DAMPING * dt);
    const current = ((this.displayedCameraBearing % 360) + 360) % 360;
    const delta = ((targetHeading - current + 540) % 360) - 180;
    // On a real turn, remove the straight-road dead zone so rotation begins
    // immediately. Cap angular velocity to prevent a sharp route tangent from
    // ever producing a visual snap.
    const deadZone = Math.abs(delta) > 15 ? 0 : CAMERA_BEARING_DEAD_ZONE;
    const bearingCorrection =
      Math.abs(delta) <= deadZone
        ? 0
        : delta - Math.sign(delta) * deadZone;
    const desiredRotation = bearingCorrection * bearingT;
    // Faster replay needs more angular headroom or the camera can fall behind
    // the vehicle. Square-root scaling keeps slow speeds gentle without making
    // the fastest one snap.
    const playbackSpeed = this.clock()?.speedSetting ?? SLOWEST_PLAYBACK_SPEED;
    const maximumRotation =
      CAMERA_MAX_ROTATION_SPEED * Math.sqrt(playbackSpeed / SLOWEST_PLAYBACK_SPEED) * dt;
    const appliedRotation = Math.max(
      -maximumRotation,
      Math.min(desiredRotation, maximumRotation),
    );
    this.displayedCameraBearing += appliedRotation;

    const framingT = 1 - Math.exp(-CAMERA_FRAMING_DAMPING * dt);
    this.displayedCameraZoom += (targetZoom - this.displayedCameraZoom) * framingT;
    this.displayedCameraPitch += (targetPitch - this.displayedCameraPitch) * framingT;

    const center = this.dampedCameraCenter(lookAhead, dt);
    const zoomChanged = Math.abs(targetZoom - this.displayedCameraZoom) > CAMERA_ZOOM_EPSILON;
    const pitchChanged = Math.abs(targetPitch - this.displayedCameraPitch) > CAMERA_PITCH_EPSILON;
    const centerMoving =
      Math.hypot(center[0] - this.cameraCenterScratch[0], center[1] - this.cameraCenterScratch[1]) >
      CAMERA_CENTER_EPSILON_DEGREES;
    const cameraIsSettled =
      Math.abs(bearingCorrection) < 0.15 && !zoomChanged && !pitchChanged && !centerMoving;
    this.cameraSettledFor = cameraIsSettled ? this.cameraSettledFor + dt : 0;

    const camera: maplibregl.JumpToOptions = { center };
    // MapLibre treats every supplied camera property as an update. Leave
    // settled values out so high-refresh displays do less transform/event work
    // while the centre continues to move on every animation frame.
    const bearingDelta =
      ((this.displayedCameraBearing - this.map.getBearing() + 540) % 360) - 180;
    if (Math.abs(bearingDelta) >= 0.01) camera.bearing = this.displayedCameraBearing;
    if (Math.abs(this.displayedCameraPitch - this.map.getPitch()) >= 0.01)
      camera.pitch = this.displayedCameraPitch;
    if (Math.abs(this.displayedCameraZoom - this.map.getZoom()) >= 0.0005)
      camera.zoom = this.displayedCameraZoom;
    this.map.jumpTo(camera);
  }

  // Runs outside Angular on purpose: the reading changes many times a second,
  // and only the view showing it needs refreshing, not the whole app.
  private emitDisplayedSpeed(): void {
    const speed = Math.max(0, Math.round(this.displayedSpeedKph));
    if (speed === this.lastEmittedSpeedKph) return;
    this.lastEmittedSpeedKph = speed;
    this.displayedSpeedChange.emit(speed);
  }

  private speedAtPlayhead(): number {
    const positions = this.positions();
    const clock = this.clock();
    if (!clock) return positions[0]?.speed ?? 0;
    const place = clock.fractionalIndex;
    const index = Math.floor(place);
    const from = positions[index]?.speed ?? 0;
    const to = positions[index + 1]?.speed ?? from;
    return from + (to - from) * (place - index);
  }

  private applyMovementFrame(now: number, dt: number): void {
    if (!this.vehicleVisible) return;
    const clock = this.clock();
    const target = this.motion?.at(clock ? clock.sample(now) : 0) ?? 0;
    if (clock && clock.seeks() !== this.seenSeeks) {
      this.seenSeeks = clock.seeks();
      // A short seek glides there. A long one cuts: sliding the vehicle down
      // kilometres of road would only look like it was driving there.
      const jump = this.displayedRoadDistance - target;
      this.seekOffset = Math.abs(jump) <= SEEK_GLIDE_MAX_M ? jump : 0;
      if (!this.seekOffset) this.displayedHeading = undefined;
    }
    this.seekOffset *= Math.exp(-SEEK_GLIDE_DAMPING * dt);
    if (Math.abs(this.seekOffset) < SEEK_GLIDE_END_M) this.seekOffset = 0;
    this.displayedRoadDistance = target + this.seekOffset;
    this.targetSpeedKph = this.speedAtPlayhead();
    const position = this.coordinateAtDistance(this.displayedRoadDistance, this.cameraPointScratch);
    const heading = this.smoothVehicleHeading(
      this.rawHeadingAtDistance(this.displayedRoadDistance),
      dt,
    );
    this.displayedPosition[0] = position[0];
    this.displayedPosition[1] = position[1];
    this.updateBodyMotion(heading, dt);
    this.positionVehicle(position, heading);
    this.updateStopChip();
  }

  // Shows how long the vehicle was really parked while the replay moves past it.
  private updateStopChip(): void {
    const clock = this.clock();
    const run = clock && !clock.atRest() ? stopRunAt(this.stopRuns, clock.index()) : undefined;
    if (run === this.activeStop) return;
    this.activeStop = run;
    if (!this.map) return;
    this.stopChip ??= this.createStopChip();
    this.stopChip.element.classList.toggle('visible', !!run);
    if (!run) return;
    this.stopChip.label.textContent = formatStopDuration(run.durationMs);
    this.stopChip.marker
      .setLngLat([this.displayedPosition[1], this.displayedPosition[0]])
      .addTo(this.map);
  }

  private createStopChip(): NonNullable<TripReplayMap['stopChip']> {
    const element = markerElement('<span class="trip-stop-chip" role="status"></span>');
    element.classList.add('stop-chip-marker');
    const marker = new maplibregl.Marker({ element, anchor: 'bottom', offset: [0, -28] });
    return { marker, element, label: element.firstElementChild! };
  }

  private shouldContinueAnimation(): boolean {
    return (
      !!this.clock()?.moving ||
      this.seekOffset !== 0 ||
      // Let the body settle level after a pause instead of freezing mid-lean.
      this.vehicle.body.settling ||
      Math.abs(this.targetSpeedKph - this.displayedSpeedKph) > 0.5 ||
      this.cameraSettledFor < CAMERA_SETTLE_SECONDS
    );
  }

  ngOnDestroy(): void {
    this.unbindCameraInput?.();
    clearTimeout(this.readyFallback);
    clearTimeout(this.eventCardHideTimer);
    this.stopCameraLoop();
    this.routeRequest?.abort();
    if (this.revealFrame !== undefined) cancelAnimationFrame(this.revealFrame);
    this.vehicleOverlay?.finalize();
    this.themeObserver?.disconnect();
    this.map?.remove();
  }

  private watchTheme(): void {
    this.themeObserver = new MutationObserver(() => {
      if (!this.map) return;
      this.renderOverlay();
    });
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
  }
}
