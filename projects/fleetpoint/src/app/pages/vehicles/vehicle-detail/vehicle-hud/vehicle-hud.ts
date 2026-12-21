import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Subscription } from 'rxjs';
import maplibregl, { GeoJSONSource } from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import {
  LatLng, LayerWithoutSource, createIotMap, lineFeature, timezoneCenter, upsertGeoJson,
  routeCasingColor,
} from '../../../../shared/maps/maplibre';
import { SmoothTrack, TrackPoint, metresBetween } from '../../../../shared/maps/smooth-track';
import { VehicleRenderer, vehicleLighting } from '../../../../shared/maps/vehicle-model';
import { MapControls } from '../../../../shared/map-overlays/map-controls';
import { Skeleton } from '@iotility/shared-ui';
import {
  VehicleDetailApiService,
  VehicleDetailRecord,
  VehicleMetric,
} from '../../../../shared/services/vehicle-detail-api.service';

/**
 * Live trip cockpit HUD shown above the vehicle overview row. Ultra-wide
 * layout: a 58/42 split — left has an abstract map + route hood, right holds a
 * neon speedometer dial and the telemetry stat cards. Every number is driven by
 * the vehicle detail record (live-updated via realtime) with static fallbacks
 * for parts with no backing API data.
 */

const CX = 140;
const CY = 110;
const MAX_SPEED = 180;
/* The dial sweeps 216° — 0 km/h sits 18° below horizontal on the left, 180 km/h
   mirrors it on the right, 90 km/h points straight up. That is 1.2° per km/h. */
const DEG_PER_UNIT = 1.2;

interface GaugeTick {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stroke: string;
  width: number;
}
interface GaugeLabel {
  x: number;
  y: number;
  value: number;
}
interface GaugeLine { x1: number; y1: number; x2: number; y2: number }

function polar(value: number, radius: number): { x: number; y: number } {
  const radians = ((162 + value * DEG_PER_UNIT) * Math.PI) / 180;
  return { x: CX + radius * Math.cos(radians), y: CY + radius * Math.sin(radians) };
}

function gaugePoint(value: number, radius: number, length: number): { p1: { x: number; y: number }; p2: { x: number; y: number } } {
  return { p1: polar(value, radius), p2: polar(value, length) };
}

/* Dial tick + pin colors ride the theme ramp: cyan → blue → indigo → purple →
   fuchsia → pink → rose. Uses Tailwind theme tokens so it follows the palette. */
const MAJOR_TICK_AT: Array<[number, string, number]> = [
  [0, 'var(--color-sky-400)', 1],
  [20, 'var(--color-sky-400)', 1],
  [40, 'var(--color-blue-400)', 1],
  [60, 'var(--color-indigo-400)', 1],
  [80, 'var(--color-purple-400)', 1],
  [100, 'var(--color-fuchsia-400)', 1],
  [120, 'var(--color-pink-400)', 1],
  [140, 'var(--color-rose-400)', 1],
  [160, 'var(--color-rose-500)', 1],
  [180, 'var(--color-rose-500)', 1],
];
const TICKS: GaugeTick[] = MAJOR_TICK_AT.map(([value, stroke, width]) => {
  const { p1, p2 } = gaugePoint(value, 108, 98);
  return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, stroke, width };
});

/* Ten-kilometre subdivisions make the scale genuinely readable rather than
   decorative. Major values keep the colour ramp; minor marks stay neutral. */
const MINOR_TICKS: GaugeLine[] = Array.from({ length: 17 }, (_, index) => (index + 1) * 10)
  .filter((value) => value % 20 !== 0)
  .map((value) => {
    const { p1, p2 } = gaugePoint(value, 106, 101);
    return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
  });

/* Printed numbers centered on each major tick's angle, just inside the ticks. */
const LABEL_RADIUS = 86;
const LABELS: GaugeLabel[] = MAJOR_TICK_AT.map(([value]) => {
  const { x, y } = polar(value, LABEL_RADIUS);
  return { x, y, value };
});

/* ── Live map (MapLibre, fleet dark style) ────────────────────
   A real MapLibre map (same dark street style as the fleet map) is embedded in
   the HUD band. The vehicle marker is dropped on its actual coordinates; the
   camera is offset east so the marker sits left-of-center, keeping the visible
   roads on the left half clear while the right half dissolves under the gauge. */

/* Close street level, so the 3D car reads near its real size on the road; the
   speed-adaptive zoom below pulls back from here as the vehicle speeds up. */
const HUD_ZOOM = 17.25;
/* 3D chase camera, heading-up like a navigation app: tilted toward the horizon so the car
   and the 3D buildings read with depth, and straight behind the vehicle (HUD_VIEW_ANGLE 0),
   so the car points straight up and the road ahead runs up the screen. A non-zero angle
   follows from behind and to the right instead; the tilt widens it on screen (20° off the
   heading draws the car about 30° from vertical), which read as skewed. HUD_BEARING is
   only the start, before a heading is known. */
const HUD_PITCH = 55;
const HUD_VIEW_ANGLE = 0;
const HUD_BEARING = 0;
/* Where the vehicle sits on the map, as fractions of its width and height:
   in the lower third, like a navigation app, so most of the map shows the
   road ahead rather than the trail behind; and just right of centre, so the
   road ahead (drawn straight up) passes beside the info card in the top left
   instead of under it. Implemented as camera padding, so it stays exact
   under pitch and bearing. */
const HUD_MARKER_X = 0.55;
const HUD_MARKER_Y = 0.7;
/* Fallback camera until live coordinates arrive (marker hidden meanwhile). */
const HUD_FALLBACK = { lat: timezoneCenter()[0], lng: timezoneCenter()[1] } as const;

/* ── Smooth live marker ───────────────────────────────────────
   Each fix is handed to SmoothTrack (shared/maps/smooth-track.ts), which drives
   the marker along the road at the vehicle's real pace, so it never teleports
   between packets; the arrow eases toward the heading of the road it drives. */
/* Per-frame share of the remaining rotation the arrow turns through (~0.3s to
   settle at 60fps). */
const BEARING_EASE = 0.2;
/* Minimum ground distance (metres) between two fixes before the travel bearing
   is trusted — below this it is GPS jitter, not real movement. */
const MOVE_BEARING_MIN_M = 4;

/* ── Live trail ──────────────────────────────────────────────
   Grows behind the marker from where it stood when live packets started, so
   the band shows the road driven since the page opened. Points are committed
   every TRAIL_SPACING_M of glide (the glide follows the OSRM road, so the
   trail does too) plus a moving head that sits exactly under the marker. */
const TRAIL_SOURCE = 'hud-live-trail';
const TRAIL_SPACING_M = 4;
const TRAIL_MAX_POINTS = 5_000;
function trailLayers(): LayerWithoutSource[] {
  return [
    {
      id: 'hud-live-trail-casing',
      type: 'line',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': routeCasingColor(), 'line-width': 7, 'line-opacity': 0.9 },
    },
    {
      id: 'hud-live-trail-core',
      type: 'line',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#8b5cf6', 'line-width': 4, 'line-opacity': 0.95 },
    },
  ];
}

/* ── Speed-adaptive zoom ─────────────────────────────────────
   Zoom per speed (km/h → zoom), interpolated linearly between stops. It pulls
   back only a little, so even at highway speed the car stays close to its real
   size on the road rather than shrinking to a marker on a web of streets. */
const ZOOM_BY_SPEED: Array<[number, number]> = [
  [0, 17.75],
  [30, 17.5],
  [60, 17.25],
  [90, 17],
  [120, 16.75],
  [150, 16.5],
];
/* Weight of each new packet in the smoothed speed that drives the zoom. */
const ZOOM_SPEED_SMOOTHING = 0.35;
/* Ignore target changes smaller than this, so cruising doesn't breathe. */
const ZOOM_HYSTERESIS = 0.25;
/* Fastest the camera zooms, in zoom levels per second. */
const ZOOM_RATE_PER_S = 0.6;
/* Recenter glides back onto the vehicle in this long. */
const RECENTER_MS = 800;

function zoomForSpeed(kmh: number): number {
  const [first] = ZOOM_BY_SPEED;
  if (kmh <= first[0]) return first[1];
  for (let i = 1; i < ZOOM_BY_SPEED.length; i++) {
    const [s1, z1] = ZOOM_BY_SPEED[i];
    if (kmh <= s1) {
      const [s0, z0] = ZOOM_BY_SPEED[i - 1];
      return z0 + ((kmh - s0) / (s1 - s0)) * (z1 - z0);
    }
  }
  return ZOOM_BY_SPEED[ZOOM_BY_SPEED.length - 1][1];
}

/* ── Speed trend ──────────────────────────────────────────── */
const TREND_WINDOW_MS = 15 * 60_000;
const TREND_MIN_SPAN_MS = 60_000;
const TREND_TICK_MS = 100;
/** Most points the trend keeps; the server's history is thinned evenly to half of it. */
const TREND_MAX_SAMPLES = 300;

function trendY(speed: number): number {
  return 46 - (Math.min(MAX_SPEED, Math.max(0, speed)) / MAX_SPEED) * 42;
}

/* Monotone cubic (Fritsch–Carlson) through the points: a smooth curve that
   never overshoots between samples, so it can't dip below 0 km/h or bulge
   above a real peak the way a plain spline would. */
function smoothTrendPath(points: Array<{ x: number; y: number }>): string {
  if (!points.length) return '';
  const fmt = (value: number) => value.toFixed(1);
  if (points.length === 1) return `M${fmt(points[0].x)} ${fmt(points[0].y)}`;
  const n = points.length;
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(Math.max(1e-6, points[i + 1].x - points[i].x));
    slope.push((points[i + 1].y - points[i].y) / dx[i]);
  }
  const tangent = points.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === n - 1) return slope[n - 2];
    return slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2;
  });
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      tangent[i] = 0;
      tangent[i + 1] = 0;
      continue;
    }
    const a = tangent[i] / slope[i];
    const b = tangent[i + 1] / slope[i];
    const h = a * a + b * b;
    if (h > 9) {
      const tau = 3 / Math.sqrt(h);
      tangent[i] = tau * a * slope[i];
      tangent[i + 1] = tau * b * slope[i];
    }
  }
  let path = `M${fmt(points[0].x)} ${fmt(points[0].y)}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const step = dx[i] / 3;
    path += ` C${fmt(p0.x + step)} ${fmt(p0.y + tangent[i] * step)} ${fmt(p1.x - step)} ${fmt(p1.y - tangent[i + 1] * step)} ${fmt(p1.x)} ${fmt(p1.y)}`;
  }
  return path;
}

function normalizeDegrees(value: number): number {
  return ((value % 360) + 360) % 360;
}

/* Signed shortest turn (−180, 180] from one heading to another, so the arrow
   rotates the short way round instead of unwinding through 360°. */
function shortestAngle(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
}

/* Compass bearing of travel from one fix to the next. */
function travelBearing(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  return normalizeDegrees(bearingBetween({ lat: a.lat, lon: a.lng }, { lat: b.lat, lon: b.lng }));
}

function prefersReducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

function bearingBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const toRad = (deg: number): number => (deg * Math.PI) / 180;
  const y = Math.sin(toRad(b.lon - a.lon)) * Math.cos(toRad(b.lat));
  const x = Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat))
    - Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lon - a.lon));
  return (Math.atan2(y, x) * 180) / Math.PI;
}


@Component({
  selector: 'app-vehicle-hud',
  imports: [Skeleton, MapControls],
  templateUrl: './vehicle-hud.html',
  styleUrl: './vehicle-hud.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VehicleHud implements AfterViewInit, OnDestroy {
  readonly vehicle = input<VehicleDetailRecord | null>(null);
  readonly metrics = input<VehicleMetric[]>([]);
  readonly lastJob = input<unknown>(null);
  readonly routes = input<unknown>(null);
  /* While loading, the HUD renders its exact shell (same size, same layout)
     with shimmer bars in every data slot so nothing shifts when data pops in. */
  readonly loading = input(false);

  /* Skeleton telemetry tiles mirror the live grid 1:1 (labels, accents, widths). */
  protected readonly skeletonStatTiles = [
    { label: 'Today', accent: 'blue', width: '4.5rem' },
    { label: 'Odometer', accent: 'violet', width: '4rem' },
    { label: 'Fuel level', accent: 'cyan', width: '3.5rem' },
    { label: 'Violations', accent: 'rose', width: '3rem' },
    { label: 'Ignition', accent: null, width: '2.5rem' },
    { label: 'Maintenance', accent: null, width: '4.5rem' },
  ] as const;

  private readonly mapHost = viewChild.required<ElementRef<HTMLDivElement>>('mapHost');
  private readonly zone = inject(NgZone);
  private map?: maplibregl.Map;
  /* The vehicle is drawn in 3D (the same car, shadow and body motion as trip replay) on a
     deck.gl overlay. `vehicleAt` is where it is drawn; undefined until live coordinates arrive. */
  private overlay?: MapboxOverlay;
  // 30% larger than in trip replay: here the one vehicle is the point of the map.
  private readonly vehicle3d = new VehicleRenderer('hud-vehicle', () => this.drawVehicle(), 1.3);
  private vehicleAt?: { lat: number; lng: number };
  private lastMoveAt = 0;
  private settleRaf = 0;
  /* Unread violations: a red "!" badge that rides above the vehicle. */
  private alertBadge?: maplibregl.Marker;

  /* Live-marker glide + heading smoothing. The tracker plays each fix along
     the road, and `displayedBearing` turns toward `targetBearing`, so neither
     the dot nor the arrow jumps between packets. */
  private prevFix?: TrackPoint;
  private displayedBearing = 0;
  private targetBearing = 0;
  private moveRaf = 0;
  private readonly track = new SmoothTrack(this.zone, {
    move: (pos, heading) => this.moveMarker(pos, heading),
  });
  /* Live trail: committed points plus the head under the marker; empty until
     the first live packet (the REST snapshot alone never starts it). */
  private trail: LatLng[] = [];
  private trailHead?: LatLng;

  protected readonly ticks = TICKS;
  protected readonly minorTicks = MINOR_TICKS;
  protected readonly labels = LABELS;

  protected readonly speed = computed(() => {
    const value = Math.round(Number(this.vehicle()?.speed ?? 0));
    return Number.isFinite(value) ? Math.max(0, Math.min(MAX_SPEED, value)) : 0;
  });
  /* ── Live vehicle coordinates ── */
  private readonly coords = computed(() => {
    const lat = Number(this.vehicle()?.latitude);
    const lng = Number(this.vehicle()?.longitude);
    const ok = Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);
    return ok ? { lat, lng } : null;
  });

  private readonly speedSamples = signal<Array<{ time: number; speed: number }>>([]);
  private readonly detailApi = inject(VehicleDetailApiService);
  private trendRequest?: Subscription;
  private trendVehicleId?: number;
  /*
   * The trend starts from the last 15 minutes the server recorded (fleet/vehicle/speed-trend),
   * so it isn't empty when the page opens; live speeds then carry it on. Loaded once per vehicle.
   */
  private readonly speedHistoryEffect = effect(() => {
    const id = this.vehicle()?.id;
    if (!id || id === this.trendVehicleId) return;
    this.trendVehicleId = id;
    untracked(() => this.loadSpeedHistory(id));
  });
  /* Clock for the trend's sliding window, ticked off-zone (see startTrendClock)
     so the line scrolls continuously instead of re-stretching per sample. */
  private readonly trendNow = signal(Date.now());
  private trendTimer?: ReturnType<typeof setInterval>;
  /* Trend points in viewBox space: a sliding window ending now (at least a
     minute, at most the 15 min of history kept), with a live tip that rides
     the animated needle so the end of the line glides with the speedometer. */
  private readonly trendWindow = computed(() => {
    const samples = this.speedSamples();
    if (!samples.length) return null;
    const now = this.trendNow();
    const span = Math.min(TREND_WINDOW_MS, Math.max(TREND_MIN_SPAN_MS, now - samples[0].time));
    return { start: now - span, span, now };
  });
  private readonly trendPoints = computed(() => {
    const samples = this.speedSamples();
    const range = this.trendWindow();
    if (!range) return [];
    const { start, span, now } = range;
    const toPoint = (time: number, speed: number) => ({
      x: ((time - start) / span) * 320,
      y: trendY(speed),
    });
    return [
      ...samples.filter((sample) => sample.time < now).map((sample) => toPoint(sample.time, sample.speed)),
      toPoint(now, this.displayedSpeed()),
    ];
  });
  protected readonly speedTrendPath = computed(() => smoothTrendPath(this.trendPoints()));
  protected readonly speedTrendArea = computed(() => {
    const points = this.trendPoints();
    const path = this.speedTrendPath();
    return path ? `${path} L320 50 L${points[0].x.toFixed(1)} 50 Z` : '';
  });
  /* Hover readout: the pointer's position across the trend (0–1), and the reading nearest
     it. Kept as a fraction so the readout follows the line as the window slides. */
  private readonly trendHoverX = signal<number | null>(null);
  protected readonly trendHover = computed(() => {
    const x = this.trendHoverX();
    if (x === null) return null;
    const range = this.trendWindow();
    if (!range) return null;
    const target = range.start + x * range.span;
    let best = { time: range.now, speed: this.displayedSpeed() };
    for (const sample of this.speedSamples()) {
      if (sample.time < range.start || sample.time >= range.now) continue;
      if (Math.abs(sample.time - target) < Math.abs(best.time - target)) best = sample;
    }
    const left = ((best.time - range.start) / range.span) * 100;
    const limit = this.speedLimit();
    return {
      over: limit !== null && best.speed > limit,
      left,
      top: (trendY(best.speed) / 50) * 100,
      speed: Math.round(best.speed),
      time: new Date(best.time).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' }),
      live: best.time === range.now,
      /* Keep the tooltip inside the chart near either edge. */
      align: left > 75 ? 'end' : left < 25 ? 'start' : 'center',
    };
  });
  /* Axis labels: the scale's top speed, and how far back the window reaches (it grows to 15 min). */
  protected readonly trendMaxSpeed = MAX_SPEED;
  protected readonly trendSpanLabel = computed(() => {
    const range = this.trendWindow();
    const minutes = range ? Math.round(range.span / 60_000) : TREND_WINDOW_MS / 60_000;
    return `${Math.max(1, minutes)} min ago`;
  });
  /* The live tip is over the limit: draw it in the over-limit colour too. */
  protected readonly trendEndOver = computed(() => {
    const limit = this.speedLimit();
    return limit !== null && this.displayedSpeed() > limit;
  });
  protected trendPointer(event: PointerEvent): void {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    if (!rect.width || !this.hasSpeedTrend()) return;
    this.trendHoverX.set(Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)));
  }
  protected trendLeave(): void {
    this.trendHoverX.set(null);
  }
  protected readonly trendPeak = computed(() =>
    Math.max(0, ...this.speedSamples().map((sample) => sample.speed)),
  );
  protected readonly hasSpeedTrend = computed(() => this.speedSamples().length > 0);
  /** History request settled (loaded, empty or failed) for the current vehicle. */
  private readonly trendReady = signal(false);
  /**
   * Draws the trend in from left to right once there is something to draw: when the history lands
   * (or, without history, with the first live speed). A different vehicle hides it and draws it again.
   */
  protected readonly trendRevealed = computed(() => this.trendReady() && this.hasSpeedTrend());
  protected readonly trendEndY = computed(() => trendY(this.displayedSpeed()));
  protected readonly trendLimitY = computed(() => {
    const limit = this.speedLimit();
    return limit === null ? null : 46 - (Math.min(MAX_SPEED, limit) / MAX_SPEED) * 42;
  });

  /* Drive the sweep whenever a new target speed arrives from realtime. */
  private readonly speedTargetEffect = effect(() => {
    const speed = this.speed();
    this.vehicle()?.updated_time;
    this.recordSpeedSample(speed);
    this.animateSpeedTo(speed);
    this.updateZoomTarget(speed);
  });

  /* ── Speed-adaptive zoom ──
     Like Google Maps navigation: street level while crawling, pulling back to
     show more road ahead as speed rises. `hudZoom` eases toward `zoomTarget`
     on its own rAF; the glide's per-frame syncCamera reads it as it goes. */
  private hudZoom = HUD_ZOOM;
  private zoomTarget = HUD_ZOOM;
  private smoothedSpeed: number | null = null;
  private zoomRaf = 0;
  private zoomLastFrame = 0;

  private updateZoomTarget(speed: number): void {
    // Smoothed so a single noisy packet can't pump the camera in and out.
    this.smoothedSpeed = this.smoothedSpeed === null
      ? speed
      : this.smoothedSpeed + (speed - this.smoothedSpeed) * ZOOM_SPEED_SMOOTHING;
    const target = zoomForSpeed(this.smoothedSpeed);
    if (Math.abs(target - this.zoomTarget) < ZOOM_HYSTERESIS) return;
    this.zoomTarget = target;
    this.startZoomEase();
  }

  private startZoomEase(): void {
    if (prefersReducedMotion()) {
      this.hudZoom = this.zoomTarget;
      this.recenterCamera();
      return;
    }
    if (this.zoomRaf) return;
    this.zoomLastFrame = performance.now();
    this.zone.runOutsideAngular(() => {
      this.zoomRaf = requestAnimationFrame(this.easeZoom);
    });
  }

  /* Ease-out toward the target, capped at ZOOM_RATE_PER_S so a big speed
     change still reads as a gentle pull-back rather than a jump. */
  private readonly easeZoom = (): void => {
    this.zoomRaf = 0;
    const now = performance.now();
    const seconds = Math.min(0.1, Math.max(0, now - this.zoomLastFrame) / 1000);
    this.zoomLastFrame = now;
    const delta = this.zoomTarget - this.hudZoom;
    const step = Math.min(ZOOM_RATE_PER_S * seconds, Math.abs(delta) * Math.min(1, 3 * seconds));
    this.hudZoom = Math.abs(delta) < 0.005 ? this.zoomTarget : this.hudZoom + Math.sign(delta) * step;
    this.recenterCamera();
    if (this.hudZoom !== this.zoomTarget) this.zoomRaf = requestAnimationFrame(this.easeZoom);
  };

  /* ── Follow camera and free camera ──
     The camera follows the vehicle (turning and zooming with its speed) until the user
     touches the map in any way: drag, wheel, pinch, rotate, tilt, double-click or the
     zoom buttons. From then on the camera is entirely theirs, and the Recenter button
     brings back the follow camera. */
  private following = true;
  /* A pointer is down on the map while following: the follow camera holds still so its
     per-frame jumpTo can't cancel a drag or pinch before MapLibre reports it. A plain
     click (no movement) lets go again and following carries on. */
  private userGesture = false;
  /* Glide from wherever the camera is back onto the vehicle (Recenter). */
  private recenterBlend?: {
    start: number;
    duration: number;
    from: { lng: number; lat: number; zoom: number; bearing: number; pitch: number };
  };
  private recenterRaf = 0;
  protected readonly recenterVisible = signal(false);
  private unbindCameraInput?: () => void;

  /* The user took the camera: stop following until Recenter. */
  private releaseCamera(): void {
    this.userGesture = false;
    if (!this.following) return;
    this.following = false;
    this.stopRecenterBlend();
    cancelAnimationFrame(this.zoomRaf);
    this.zoomRaf = 0;
    this.recenterVisible.set(true);
  }

  protected recenter(): void {
    this.following = true;
    this.userGesture = false;
    cancelAnimationFrame(this.zoomRaf);
    this.zoomRaf = 0;
    this.hudZoom = this.zoomTarget = this.smoothedSpeed === null ? HUD_ZOOM : zoomForSpeed(this.smoothedSpeed);
    this.startRecenterBlend(RECENTER_MS);
    this.recenterVisible.set(false);
  }

  /* The zoom buttons are the user's input too: free the camera and zoom where it is. */
  protected zoomBy(delta: number): void {
    const map = this.map;
    if (!map) return;
    this.releaseCamera();
    if (delta > 0) map.zoomIn();
    else map.zoomOut();
  }

  /* Watch for the user's own input on the map. Wheel zooms free the camera at once; a
     pointer pauses following while it is down and frees the camera as soon as the map
     moves under it. MapLibre's own events mark user input with `originalEvent`; the
     follow camera's jumpTo has none, so it never counts as theirs. */
  private bindCameraInput(map: maplibregl.Map): void {
    const container = map.getCanvasContainer();
    const onPointerDown = () => {
      if (this.following) this.userGesture = true;
    };
    const onPointerUp = () => {
      // Released without moving the map: a click, keep following.
      this.userGesture = false;
    };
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

  private startRecenterBlend(duration: number): void {
    const map = this.map;
    this.stopRecenterBlend();
    if (!map || prefersReducedMotion()) {
      this.recenterCamera();
      return;
    }
    const centre = map.getCenter();
    this.recenterBlend = {
      start: performance.now(),
      duration,
      from: { lng: centre.lng, lat: centre.lat, zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() },
    };
    // Drives the glide frame by frame, also while the vehicle stands still.
    const step = () => {
      this.recenterRaf = 0;
      const pos = this.vehicleAt ?? HUD_FALLBACK;
      this.syncCamera(pos.lat, pos.lng);
      if (this.recenterBlend) this.recenterRaf = requestAnimationFrame(step);
    };
    this.zone.runOutsideAngular(() => (this.recenterRaf = requestAnimationFrame(step)));
  }

  private stopRecenterBlend(): void {
    this.recenterBlend = undefined;
    cancelAnimationFrame(this.recenterRaf);
    this.recenterRaf = 0;
  }

  /* Per-frame from the tracker: commit a point every TRAIL_SPACING_M and keep
     the head under the marker so the line ends exactly at the arrow. */
  private extendTrail(pos: TrackPoint): void {
    if (!this.trail.length) return;
    const [lat, lng] = this.trail[this.trail.length - 1];
    if (metresBetween({ lat, lng }, pos) >= TRAIL_SPACING_M) {
      this.trail.push([pos.lat, pos.lng]);
      if (this.trail.length > TRAIL_MAX_POINTS) this.trail.shift();
      this.trailHead = undefined;
    } else {
      this.trailHead = [pos.lat, pos.lng];
    }
    this.paintTrail();
  }

  /* Cheap per-frame update: setData on the existing source. The source and
     layers are (re)created only when missing — first paint, or after a style
     reload (theme switch) drops them. */
  private paintTrail(): void {
    const map = this.map;
    if (!map?.isStyleLoaded()) return;
    const points = this.trailHead ? [...this.trail, this.trailHead] : this.trail;
    const data = lineFeature(points.length > 1 ? points : []);
    const source = map.getSource(TRAIL_SOURCE) as GeoJSONSource | undefined;
    if (source && map.getLayer('hud-live-trail-core')) source.setData(data);
    else upsertGeoJson(map, TRAIL_SOURCE, data, trailLayers());
  }

  private resetTrail(): void {
    this.trail = [];
    this.trailHead = undefined;
    this.paintTrail();
  }

  private recenterCamera(): void {
    const pos = this.vehicleAt;
    if (pos) this.syncCamera(pos.lat, pos.lng);
  }

  /* ── Smoothed speed ──
     Real vehicles sweep: the needle eases through intermediate values instead
     of teleporting, and the digital readout counts along with it. The target
     comes from realtime updates; `displayedSpeed` animates toward it. */
  private readonly displayedSpeed = signal(0);
  protected readonly shownSpeed = computed(() => Math.round(this.displayedSpeed()));
  private speedRaf = 0;
  private speedAnimFrom = 0;
  private speedAnimTo = 0;
  private speedAnimStart = 0;
  private speedAnimDur = 0;

  constructor() {
    /* The trend window slides with the clock. Ticking outside Angular is
       enough: the signal marks this OnPush view dirty on its own (same as the
       speedometer sweep), without a global change-detection pass per tick. */
    this.zone.runOutsideAngular(() => {
      this.trendTimer = setInterval(() => {
        if (this.speedSamples().length) this.trendNow.set(Date.now());
      }, TREND_TICK_MS);
    });
    /* Keep the marker and camera locked to the live coordinates, parked where
       HUD_MARKER_X/Y put it. The marker only exists once real coordinates are available. */
    effect(() => {
      const coords = this.coords();
      if (!this.map) return;
      if (!coords) {
        this.stopMarkerGlide();
        this.vehicleAt = undefined;
        this.vehicle3d.body.reset();
        this.drawVehicle();
        this.prevFix = undefined;
        this.resetTrail();
        this.syncCamera(HUD_FALLBACK.lat, HUD_FALLBACK.lng);
        return;
      }
      // First fix drops the vehicle in place; every later fix glides to it.
      if (!this.vehicleAt) this.placeMarkerNow(coords);
      else this.glideMarkerTo(coords);
    });
    // Fetch the model ahead of the first fix, so the vehicle appears with it.
    this.vehicle3d.preload();
  }

  /* Camera locked to the vehicle, with a screen-space offset that parks it
     HUD_MARKER_X across and HUD_MARKER_Y down the map — the same trick FleetMap
     uses with panel padding, so pitch and bearing keep it exact at any latitude. */
  private syncCamera(lat: number, lng: number): void {
    const map = this.map;
    // Free camera, or a drag / wheel / pinch under way: the camera is the user's.
    if (!map || !this.following || this.userGesture) return;
    const host = this.mapHost().nativeElement;
    /* jumpTo has no `offset` in this maplibre version — express the same shift as
       padding: the camera centres in the padded area, so right padding moves the
       vehicle left, left padding moves it right and top padding moves it down. */
    const width = host.clientWidth || 0;
    const padding = {
      left: Math.max(0, width * (2 * HUD_MARKER_X - 1)),
      right: Math.max(0, width * (1 - 2 * HUD_MARKER_X)),
      top: Math.max(0, (host.clientHeight || 0) * (2 * HUD_MARKER_Y - 1)),
    };
    let center: [number, number] = [lng, lat];
    let zoom = this.hudZoom;
    let pitch = HUD_PITCH;
    // The map turns with the vehicle (its heading already eases round smoothly), a little to its side.
    let bearing = this.vehicleAt ? normalizeDegrees(this.displayedBearing - HUD_VIEW_ANGLE) : HUD_BEARING;
    const blend = this.recenterBlend;
    if (blend) {
      // Part way from where the user left the camera to the follow camera, easing out.
      const t = Math.min(1, (performance.now() - blend.start) / blend.duration);
      const k = 1 - (1 - t) ** 3;
      const mix = (from: number, to: number) => from + (to - from) * k;
      center = [mix(blend.from.lng, lng), mix(blend.from.lat, lat)];
      zoom = mix(blend.from.zoom, zoom);
      pitch = mix(blend.from.pitch, pitch);
      bearing = normalizeDegrees(blend.from.bearing + shortestAngle(blend.from.bearing, bearing) * k);
      if (t >= 1) this.recenterBlend = undefined;
    }
    map.jumpTo({ center, zoom, pitch, bearing, padding });
  }

  ngAfterViewInit(): void {
    const coords = this.coords();
    const anchor = coords ?? HUD_FALLBACK;
    this.map = createIotMap(
      this.mapHost().nativeElement,
      [anchor.lat, anchor.lng],
      HUD_ZOOM,
      { interactive: true, pitch: HUD_PITCH, bearing: HUD_BEARING },
    );
    /* The 3D vehicle draws on its own deck.gl canvas above the map (the same set-up as trip
       replay), so the trail and roads always sit beneath it. */
    this.overlay = new MapboxOverlay({
      interleaved: false,
      layers: [],
      effects: [vehicleLighting()],
      onError: (error) => console.error('HUD vehicle model could not be rendered.', error),
    });
    this.map.addControl(this.overlay as unknown as maplibregl.IControl);
    // The shadow is sized to the vehicle's on-screen size, so a zoom redraws it.
    this.zone.runOutsideAngular(() => this.map?.on('zoom', () => this.drawVehicle()));
    /* The user may take the camera at any time; Recenter gives it back to the vehicle. */
    this.zone.runOutsideAngular(() => {
      if (this.map) this.bindCameraInput(this.map);
    });
    /* Off-center framing needs the pixel offset, which is applied via
       syncCamera once the container has a real width. */
    this.syncCamera(anchor.lat, anchor.lng);
    /* A style (re)load drops custom layers; redraw the trail onto it. */
    this.map.on('style.load', () => {
      if (this.map?.getLayer('hud-live-trail-casing'))
        this.map.setPaintProperty('hud-live-trail-casing', 'line-color', routeCasingColor());
      this.paintTrail();
    });
    /* Anything that arrived before the map existed (or while it was being
       created) is applied here, so the marker is always in sync with the
       latest live record. */
    if (coords) this.placeMarkerNow(coords);
  }

  /* Unread violations: the new `active_alert_count`, or today's `live_status` "Alert". */
  private readonly hasAlert = computed(() => {
    const vehicle = this.vehicle();
    const count = Number(vehicle?.['active_alert_count']);
    if (Number.isFinite(count)) return count > 0;
    return String(vehicle?.['live_status'] ?? '').toLowerCase() === 'alert';
  });

  /* Kept for the existing call sites: a new live record can raise or clear the alert badge. */
  private syncMarkerLive(): void {
    this.drawVehicle();
  }

  /* Draws the vehicle where it is, facing `displayedBearing`. Runs per frame while it moves. */
  private drawVehicle(): void {
    const map = this.map;
    if (!map || !this.overlay) return;
    const at = this.vehicleAt;
    if (!at) {
      this.overlay.setProps({ layers: [] });
      this.alertBadge?.remove();
      this.alertBadge = undefined;
      return;
    }
    this.overlay.setProps({
      layers: this.vehicle3d.layers({
        lng: at.lng,
        lat: at.lat,
        heading: this.displayedBearing,
        zoom: map.getZoom(),
      }),
    });
    this.syncAlertBadge(at);
  }

  private syncAlertBadge(at: { lat: number; lng: number }): void {
    if (!this.hasAlert()) {
      this.alertBadge?.remove();
      this.alertBadge = undefined;
      return;
    }
    if (!this.alertBadge && this.map) {
      const element = document.createElement('div');
      element.setAttribute('aria-label', 'Vehicle has unread alerts');
      /* Imperative DOM never carries the component's style scope, so it is styled inline. */
      element.style.cssText =
        'display:grid;place-items:center;width:18px;height:18px;border-radius:50%;'
        + 'background:var(--color-danger,#ef4444);color:#fff;border:2px solid #fff;'
        + 'font:800 11px/1 Inter,system-ui,sans-serif;box-shadow:0 2px 6px rgb(15 23 42 / .35);pointer-events:none;';
      element.textContent = '!';
      this.alertBadge = new maplibregl.Marker({ element, anchor: 'bottom', offset: [16, -18] })
        .setLngLat([at.lng, at.lat])
        .addTo(this.map);
      return;
    }
    this.alertBadge?.setLngLat([at.lng, at.lat]);
  }

  /* Once the vehicle stops gliding, let any lean or nose dip ease back to level. */
  private settleBody(): void {
    if (this.settleRaf || !this.vehicle3d.body.settling) return;
    let last = performance.now();
    const step = (now: number) => {
      this.settleRaf = 0;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (now - this.lastMoveAt < 150) return; // still gliding: the move hook drives the body
      this.vehicle3d.body.update(this.displayedBearing, 0, 0, dt, true);
      this.drawVehicle();
      if (this.vehicle3d.body.settling) this.settleRaf = requestAnimationFrame(step);
    };
    this.zone.runOutsideAngular(() => (this.settleRaf = requestAnimationFrame(step)));
  }

  private isMoving(): boolean {
    return (Number(this.vehicle()?.speed) || 0) > 2;
  }

  /* First fix (or after the signal was lost): there is nothing to glide from,
     so drop the marker straight onto the coordinates and face it immediately. */
  private placeMarkerNow(coords: TrackPoint): void {
    if (!this.map) return;
    this.stopMarkerGlide();
    this.vehicleAt = { lat: coords.lat, lng: coords.lng };
    this.vehicle3d.body.reset();
    this.syncCamera(coords.lat, coords.lng);
    this.displayedBearing = this.initialBearing();
    this.targetBearing = this.displayedBearing;
    this.applyRotation();
    this.prevFix = coords;
    this.track.seed(coords);
  }

  /* Every later fix: hand it to the smooth tracker, which drives the marker
     (and the camera that follows it) along the road at the vehicle's real
     pace, and turn the arrow toward the new heading. */
  private glideMarkerTo(coords: TrackPoint): void {
    if (!this.map || !this.vehicleAt) return;
    // The first live packet starts the trail where the vehicle stands now.
    if (!this.trail.length) {
      const start = this.vehicleAt;
      this.trail = [[start.lat, start.lng]];
      this.trailHead = undefined;
      this.paintTrail();
    }
    this.syncMarkerLive();
    const target = this.computeTargetBearing(coords);
    if (target !== null) this.targetBearing = target;
    this.prevFix = coords;
    this.track.push({ ...coords, t: Number(this.vehicle()?.['fix_time']) });
    this.turnArrow();
  }

  /* Per-frame position from the tracker (outside Angular). While it drives a
     road edge, the arrow faces along that edge rather than the raw packet. */
  private moveMarker(pos: TrackPoint, heading: number | null): void {
    if (!this.map || !this.vehicleAt) return;
    const now = performance.now();
    const dt = this.lastMoveAt ? Math.min(0.1, (now - this.lastMoveAt) / 1000) : 1 / 60;
    const travelled = metresBetween(this.vehicleAt, pos);
    this.lastMoveAt = now;
    this.vehicleAt = { lat: pos.lat, lng: pos.lng };
    // Lean into turns and dip under braking, from the real speed and the road's curvature.
    this.vehicle3d.body.update(this.displayedBearing, this.displayedSpeed(), travelled, dt, prefersReducedMotion());
    this.syncCamera(pos.lat, pos.lng);
    this.extendTrail(pos);
    this.drawVehicle();
    this.settleBody();
    if (heading === null) return;
    this.targetBearing = heading;
    this.turnArrow();
  }

  /* Which way the arrow should point for this fix:
     1. the packet's own bearing (brng / course / heading / …) while moving,
     2. else the bearing of travel between the last fix and this one (formula),
     3. else keep the current heading (returns null — don't spin in place), so a
        parked vehicle keeps facing the way it was driving. */
  private computeTargetBearing(next: { lat: number; lng: number }): number | null {
    const packet = Number(this.vehicle()?.['heading']);
    if (this.isMoving() && Number.isFinite(packet)) return normalizeDegrees(packet);
    const prev = this.prevFix;
    if (prev && metresBetween(prev, next) >= MOVE_BEARING_MIN_M) return travelBearing(prev, next);
    return null;
  }

  /* Starting orientation when the marker first appears: the packet heading if
     the feed carries one, otherwise north. */
  private initialBearing(): number {
    const packet = Number(this.vehicle()?.['heading']);
    if (Number.isFinite(packet)) return normalizeDegrees(packet);
    return 0;
  }

  /* The vehicle faces `displayedBearing`: turn the camera with it and redraw it there. */
  private applyRotation(): void {
    this.recenterCamera();
    this.drawVehicle();
  }
  /* Ease the arrow toward `targetBearing` on its own rAF, outside Angular so
     the rotation never triggers change detection. */
  private readonly easeBearing = (): void => {
    this.moveRaf = 0;
    const delta = shortestAngle(this.displayedBearing, this.targetBearing);
    if (Math.abs(delta) > 0.4) {
      this.displayedBearing = normalizeDegrees(this.displayedBearing + delta * BEARING_EASE);
      this.applyRotation();
      this.moveRaf = requestAnimationFrame(this.easeBearing);
    } else if (delta !== 0) {
      this.displayedBearing = this.targetBearing;
      this.applyRotation();
    }
  };

  private turnArrow(): void {
    if (prefersReducedMotion()) {
      this.displayedBearing = this.targetBearing;
      this.applyRotation();
      return;
    }
    if (this.moveRaf) return;
    this.zone.runOutsideAngular(() => {
      this.moveRaf = requestAnimationFrame(this.easeBearing);
    });
  }

  private stopMarkerGlide(): void {
    if (this.moveRaf) cancelAnimationFrame(this.moveRaf);
    this.moveRaf = 0;
    this.track.destroy();
  }


  ngOnDestroy(): void {
    this.unbindCameraInput?.();
    this.trendRequest?.unsubscribe();
    clearInterval(this.trendTimer);
    cancelAnimationFrame(this.speedRaf);
    cancelAnimationFrame(this.zoomRaf);
    this.stopRecenterBlend();
    this.stopMarkerGlide();
    cancelAnimationFrame(this.settleRaf);
    this.alertBadge?.remove();
    this.vehicleAt = undefined;
    this.overlay?.finalize();
    this.map?.remove();
    this.map = undefined;
  }

  protected readonly online = computed(() => {
    const status = this.vehicle()?.online_status;
    return status === true;
  });

  /* The needle shares the tick angle math: it rests on the 0 km/h tick (162°)
     and sweeps the full 216° dial — 1.2° per km/h, landing on every tick. */
  protected readonly needleRotation = computed(() => -18 + this.displayedSpeed() * DEG_PER_UNIT);

  /* Ease-out sweep from the current reading to the new target, like a real
     speedometer reacting to acceleration/braking. ~0.55s per 40 km/h, clamped
     to 0.4–1.6s. Honors prefers-reduced-motion by snapping instantly. */
  private animateSpeedTo(target: number): void {
    cancelAnimationFrame(this.speedRaf);
    const reduceMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const from = this.displayedSpeed();
    if (reduceMotion || from === target) {
      this.displayedSpeed.set(target);
      return;
    }
    this.speedAnimFrom = from;
    this.speedAnimTo = target;
    this.speedAnimStart = performance.now();
    this.speedAnimDur = Math.min(1600, Math.max(400, Math.abs(target - from) * 14));
    // The sweep drives `displayedSpeed` (a signal), which marks this OnPush view
    // dirty on its own — so run the frame loop outside Angular to avoid a global
    // change-detection pass per frame (same pattern as the marker glide).
    this.zone.runOutsideAngular(() => {
      this.speedRaf = requestAnimationFrame(this.stepSpeed);
    });
  }

  private readonly stepSpeed = (): void => {
    // Use performance.now(), not the rAF timestamp: a frame timestamp can
    // predate speedAnimStart, and a negative progress makes the cubic ease
    // explode (the needle read 743 km/h, or dipped below zero).
    const elapsed = performance.now() - this.speedAnimStart;
    const progress = Math.min(1, Math.max(0, elapsed / this.speedAnimDur));
    const eased = 1 - Math.pow(1 - progress, 3);
    const value = this.speedAnimFrom + (this.speedAnimTo - this.speedAnimFrom) * eased;
    this.displayedSpeed.set(Math.min(MAX_SPEED, Math.max(0, progress < 1 ? value : this.speedAnimTo)));
    if (progress < 1) this.speedRaf = requestAnimationFrame(this.stepSpeed);
  };

  private recordSpeedSample(speed: number): void {
    const now = Date.now();
    const cutoff = now - 15 * 60_000;
    this.speedSamples.update((samples) => {
      const recent = samples.filter((sample) => sample.time >= cutoff);
      const last = recent[recent.length - 1];
      if (last && last.speed === speed && now - last.time < 10_000) return recent;
      return [...recent, { time: now, speed }].slice(-TREND_MAX_SAMPLES);
    });
  }

  private loadSpeedHistory(id: number): void {
    this.trendRequest?.unsubscribe();
    // A different vehicle starts a fresh line.
    this.speedSamples.set([]);
    this.trendReady.set(false);
    this.trendRequest = this.detailApi.getSpeedTrend(id, TREND_WINDOW_MS / 60_000).subscribe({
      next: (response) => {
        const cutoff = Date.now() - TREND_WINDOW_MS;
        const history = (response.data?.data ?? [])
          .map((point) => ({ time: Date.parse(point.timestamp), speed: Number(point.speed) }))
          .filter((point) => Number.isFinite(point.time) && Number.isFinite(point.speed) && point.time >= cutoff)
          .map((point) => ({ ...point, speed: Math.max(0, point.speed) }));
        if (!history.length) {
          this.trendReady.set(true);
          return;
        }
        const step = Math.max(1, Math.ceil(history.length / (TREND_MAX_SAMPLES / 2)));
        const thinned = history.filter((_, index) => index % step === 0 || index === history.length - 1);
        // Live samples that arrived while this was loading stay; history fills in before them.
        this.speedSamples.update((live) => {
          const firstLive = live[0]?.time ?? Number.POSITIVE_INFINITY;
          return [...thinned.filter((point) => point.time < firstLive), ...live].slice(-TREND_MAX_SAMPLES);
        });
        this.trendNow.set(Date.now());
        this.trendReady.set(true);
      },
      // No history (error 954, network): the trend just builds from live speeds as before.
      error: () => this.trendReady.set(true),
    });
  }

  protected readonly routeCode = computed(() => {
    const route = this.firstRoute();
    const value =
      route?.['route_code'] ?? route?.['code'] ?? route?.['path'] ?? route?.['name'] ?? route?.['destination'];
    return this.text(value, 'LIVE TRIP');
  });

  protected readonly routeName = computed(() => {
    const vehicle = this.vehicle();
    const makeModel = [vehicle?.make, vehicle?.model].filter(Boolean).join(' ') || 'Vehicle';
    return this.text(vehicle?.location, makeModel);
  });

  protected readonly distanceKm = computed(() => {
    const metric = this.metrics().find((item) => item.code === 'DS');
    if (metric?.data !== null && metric?.data !== undefined) {
      const parsed = Number(String(metric.data).replace(/[^0-9.]/g, ''));
      if (Number.isFinite(parsed)) return Math.round(parsed);
    }
    const daily = Number(this.vehicle()?.km_per_day ?? 0);
    return Number.isFinite(daily) ? Math.round(daily) : 0;
  });

  protected readonly updatedText = computed(() =>
    this.text(this.vehicle()?.updated_time || this.vehicle()?.updated_at, '—'),
  );

  protected readonly driverText = computed(() =>
    this.text(this.vehicle()?.vehicle_driver_name, 'Unassigned'),
  );
  protected readonly driverInitials = computed(() => this.driverText().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase());
  protected readonly latitudeText = computed(() => {
    const value = Number(this.vehicle()?.latitude);
    return Number.isFinite(value) ? value.toFixed(5) + '°' : '—';
  });
  protected readonly speedLimit = computed<number | null>(() => {
    const value = Number(this.vehicle()?.['speed_threshold']);
    return Number.isFinite(value) && value > 0 ? value : null;
  });
  protected readonly speedSegments = Array.from({ length: 36 }, (_, index) => (index + 1) * 5);
  protected readonly speedDelta = computed(() => {
    const limit = this.speedLimit();
    return limit === null ? null : this.shownSpeed() - limit;
  });
  protected readonly speedDeltaText = computed(() => {
    const delta = this.speedDelta();
    if (delta === null) return '—';
    return delta > 0 ? `+${delta} km/h Over limit` : `${Math.abs(delta)} km/h below limit`;
  });
  protected readonly longitudeText = computed(() => {
    const value = Number(this.vehicle()?.longitude);
    return Number.isFinite(value) ? value.toFixed(5) + '°' : '—';
  });
  protected readonly deviceText = computed(() => this.text(this.vehicle()?.device_id, 'Not allocated'));

  protected readonly totalDistanceText = computed(() => {
    const raw = this.vehicle()?.['odo_reading'];
    if (raw === null || raw === undefined || raw === '') return '—';
    const value = Number(raw);
    return Number.isFinite(value) ? value.toLocaleString() : this.text(raw, '—');
  });

  protected readonly fuelText = computed(() => {
    const metric = this.metrics().find((item) => item.code === 'FS');
    const raw = metric?.data ?? null;
    const metricText = this.text(raw, '').trim();
    if (metricText) return metricText;
    return '—';
  });

  protected readonly violationsText = computed(() => {
    const metric = this.metrics().find((item) => item.code === 'VA');
    const raw = metric?.data ?? null;
    const metricText = this.text(raw, '').trim();
    if (metricText) return metricText;
    return String(Number(this.vehicle()?.total_violations ?? 0) ?? 0);
  });

  protected readonly ignitionText = computed(() =>
    this.vehicle()?.ignition_status ? 'On' : 'Off',
  );

  protected readonly nextMaintenanceText = computed(() => {
    const value = this.vehicle()?.next_maintenance;
    return value === 0 || value === '0' ? '—' : this.text(value, '—');
  });

  private firstRoute(): Record<string, unknown> | undefined {
    const routes = this.routes();
    if (Array.isArray(routes) && routes.length > 0) {
      return routes[0] as Record<string, unknown>;
    }
    const job = this.lastJob() as Record<string, unknown> | null | undefined;
    if (job) {
      const nested = (job['data'] as unknown[] | undefined)?.[0] as Record<string, unknown> | undefined;
      return nested ?? job;
    }
    return undefined;
  }

  protected text(value: unknown, fallback = 'Not available'): string {
    if (value === null || value === undefined || value === '' || ['none', 'null'].includes(String(value).toLowerCase())) {
      return fallback;
    }
    return String(value);
  }
}
