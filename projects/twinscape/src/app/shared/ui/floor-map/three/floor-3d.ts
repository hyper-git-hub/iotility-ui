import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  NgZone,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { BuiltFloor, BuiltSite, Floor3dPalette, buildFloor, buildSite, disposeTree, furnishFloor, hatchTexture } from './floor-3d.build';
import { FleetBody, Floor3dFleet, MODEL_REACH } from './floor-3d.fleet';
import { Floor3dApi, Floor3dHighlight, Floor3dModel, Floor3dPin, Floor3dScreenPoint } from './floor-3d.model';
import { Floor3dKit, loadFloor3dKit } from './floor-3d.models';
import { PIN_PX, beamTexture, countTexture, glowTexture, pinTexture } from './floor-3d.pins';
import { FloorPoint } from '../floor-map.model';
import { FLOOR_DEVICE_STATES } from '../floor-map.status';
import { JUMP_MS, PACE, TRAFFIC, TRIP_MS, Trip, Walkways, clearOf } from '../floor-map.trip';

/** Camera lens: long enough that walls stay upright like an architect's model, not a fisheye. */
const FOV = 34;
/** The resting view: this far down from straight overhead, turned this far round. */
const REST_POLAR = 0.82;
const REST_AZIMUTH = -0.2;
const INTRO_MS = 1300;
const LEAVE_MS = 620;
const FLY_MS = 950;
const ZOOM_MS = 340;
/** How quickly a moving pin catches up with its new spot (time constant, ms). */
const GLIDE_TAU = 220;
const PULSE_MS = 1700;
const FOCUS_PULSES = 3;
const FOCUS_HOLD_MS = 8000;
/**
 * Models are drawn over life size when the camera is far off, so a forklift still reads as one from
 * across the warehouse, and settle towards their real size as it comes closer.
 */
const MODEL_PX_PER_METRE = 16;
const MODEL_BOOST = { near: 1.2, far: 2.7 };
/** Half a room's width on screen from which its label has room for the count under the name. */
const COUNT_PX = 75;
const RISE_MS = 520;
/** Between one model rising and the next as the floor fills up. */
const RISE_STAGGER_MS = 14;
/** How quickly a model turns to where it is going (time constant, ms): vehicles swing round slower than people. */
const TURN_TAU = { forklift: 190, other: 120 };
/** Beyond this many people on a floor they stand still, to keep the view light. */
const IDLE_PEOPLE = 24;

interface Spherical {
  readonly polar: number;
  readonly azimuth: number;
  readonly distance: number;
  readonly target: THREE.Vector3;
}

interface PinNode {
  pin: Floor3dPin;
  readonly group: THREE.Group;
  readonly head: THREE.Sprite;
  readonly stem: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  readonly glow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  readonly at: THREE.Vector2;
  readonly to: THREE.Vector2;
  readonly born: number;
  /** On its way from one reading to the next. */
  travel: { readonly trip: Trip; readonly start: number } | null;
  grow: number;
  /** How far the chip is out, 0–1: always for a plain pin, on demand over a model. */
  chip: number;
  readonly body: PinBody | null;
  halo: THREE.Group | null;
  alarm: THREE.Group | null;
  /** The breathing ring under a highlighted pin; it rides along in the pin's group. */
  mark: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> | null;
}

/** How far a greyed-out part of the scene fades (0 = untouched, 1 = gone) at full highlight. */
const DIM_FADE = 0.68;
const DIM_MS = 380;

/** The model a pin stands on the floor as, and what it is doing. */
interface PinBody {
  readonly ring: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  heading: number;
  headingTo: number;
  /** When it starts to rise out of the floor; null until the models have loaded. */
  riseAt: number | null;
  rise: number;
  hover: number;
  stride: number;
  readonly tint: THREE.Color;
  /** The tag position its spot was worked out from. */
  tag: FloorPoint;
  /** Metres a second it is moving over the floor, at the size it is drawn. */
  speed: number;
}

/** A steady number 0–1 from an id, so each thing keeps its pose between visits. */
function hash(id: string): number {
  let value = 2166136261;
  for (let i = 0; i < id.length; i++) value = Math.imul(value ^ id.charCodeAt(i), 16777619);
  return ((value ^ (value >>> 13)) >>> 0) / 4294967296;
}
/** Overshoots a touch before settling, like something set down. */
const easeOutBack = (t: number) => 1 + 2.3 * Math.pow(t - 1, 3) + 1.3 * Math.pow(t - 1, 2);
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Any CSS colour (oklch, var-resolved tokens…) as hex, by letting a canvas paint it. */
function cssColor(value: string, fallback: string): string {
  const text = value.trim();
  if (!text) return fallback;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return fallback;
  context.fillStyle = fallback;
  context.fillStyle = text;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The floor map in real 3D (three.js): the floor as an architect's model under soft daylight, with
 * shadows, glass in the windows and dark wall tops; live pins standing over it as beacons, alerts
 * pulsing on the floor. Opening, it swoops down from the plan view; leaving, it swoops back up, so
 * switching between 2D and 3D reads as one camera move. Orbit, pan and zoom glide with damping.
 *
 * Forklifts, pallets, containers and people stand on the floor as models (`floor-3d.fleet.ts`); their
 * chip only comes out for exceptions and for the one in hand, so a normal floor shows things, not icons.
 *
 * It renders only while something moves (the camera, a gliding pin, an alert pulse) and pauses when
 * off screen. Pins, rooms and buildings are picked by pointer; the floor map handles what follows.
 */
@Component({
  selector: 'ts-floor-3d',
  template: `
    <canvas #canvas class="f3d-canvas" [class.pointing]="pointing()" [class.grabbing]="grabbing()"></canvas>
    <div class="f3d-labels" aria-hidden="true" #labelLayer>
      @for (label of labels(); track label.id) {
        <span class="f3d-label" [attr.data-id]="label.id" [class.selected]="label.id === selectedRoomId()" [class.alert]="label.alert" [class.building]="label.building">
          <strong>{{ label.name }}</strong>
          @if (label.value) {
            <small>{{ label.value }}</small>
          }
        </span>
      }
    </div>
    <p class="f3d-hint" [class.gone]="touched()">
      <span>Drag to move</span><span class="wide">Right-drag or Ctrl+drag to turn</span><span class="narrow">Two fingers to turn</span><span class="wide">Scroll to zoom</span>
    </p>
  `,
  styles: `
    :host { position: absolute; inset: 0; display: block; overflow: hidden; border-radius: inherit; touch-action: none; }
    .f3d-canvas { display: block; width: 100%; height: 100%; outline: none; cursor: grab; animation: f3d-in 500ms var(--ease-out) both; }
    .f3d-canvas.pointing { cursor: pointer; }
    .f3d-canvas.grabbing { cursor: grabbing; }
    @keyframes f3d-in { from { opacity: 0; } }
    .f3d-labels { position: absolute; inset: 0; pointer-events: none; }
    .f3d-label {
      position: absolute; left: 0; top: 0; display: flex; flex-direction: column; align-items: center; gap: 1px;
      padding: 3px 8px; border-radius: 8px; white-space: nowrap; will-change: transform, opacity;
      background: color-mix(in srgb, #fff 88%, transparent);
      box-shadow: 0 1px 2px rgb(15 23 42 / 0.08), 0 0 0 1px rgb(15 23 42 / 0.06);
      color: #1f2a3d; font-size: 11px; line-height: 1.2; opacity: 0;
      transition: opacity 220ms var(--ease-out);
    }
    .f3d-label strong { font-weight: 600; letter-spacing: -0.005em; }
    .f3d-label small { font-size: 10px; color: #64748b; font-variant-numeric: tabular-nums; }
    .f3d-label.selected { background: var(--color-brand-500); color: #fff; box-shadow: 0 6px 16px -6px color-mix(in srgb, var(--color-brand-500) 70%, transparent); }
    .f3d-label.selected small { color: rgb(255 255 255 / 0.8); }
    .f3d-label.alert:not(.selected) { color: var(--color-danger); box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-danger) 35%, transparent); }
    .f3d-label.compact:not(.selected, .building) small { display: none; }
    .f3d-label.building { padding: 4px 10px; font-size: 12px; }
    .f3d-hint {
      position: absolute; left: 50%; bottom: 12px; translate: -50% 0; margin: 0; display: flex; gap: 14px;
      padding: 6px 12px; border-radius: 999px; background: rgb(15 23 42 / 0.72); color: #fff; font-size: 11px;
      pointer-events: none; white-space: nowrap; transition: opacity 400ms var(--ease-out), translate 400ms var(--ease-out);
      animation: f3d-hint-in 500ms 900ms var(--ease-out) backwards;
    }
    .f3d-hint span + span::before { content: '·'; margin-right: 14px; opacity: 0.5; }
    .f3d-hint .narrow { display: none; }
    .f3d-hint.gone { opacity: 0; translate: -50% 6px; }
    @keyframes f3d-hint-in { from { opacity: 0; translate: -50% 6px; } }
    /* Phones: a short hint on the left, clear of the zoom buttons. */
    @media (max-width: 639px) {
      .f3d-hint { left: 12px; translate: 0 0; }
      .f3d-hint.gone { translate: 0 6px; }
      .f3d-hint .wide { display: none; }
      .f3d-hint .narrow { display: inline; }
    }
    @media (prefers-reduced-motion: reduce) { .f3d-canvas, .f3d-hint { animation: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TsFloor3d {
  readonly model = input.required<Floor3dModel>();
  readonly pins = input<readonly Floor3dPin[]>([]);
  readonly selectedRoomId = input<string | null>(null);
  /** Turned round instead of the selected room, when given. */
  readonly pivotRoomId = input<string | null>(null);
  /** The device in hand (open, hovered or focused): its halo shows. */
  readonly activeId = input<string | null>(null);
  readonly halos = input<'focus' | 'all'>('focus');
  readonly glide = input(false);
  /** The longest a move between two readings may take, in ms. */
  readonly tripMs = input(TRIP_MS);
  readonly focus = input<{ readonly kind: 'device' | 'room'; readonly id: string; readonly seq: number } | null>(null);
  /** Rooms and pins kept in colour while the rest of the scene greys out; null shows everything. */
  readonly highlight = input<Floor3dHighlight | null>(null);
  /** Pins whose place on screen the map follows (its pop-ups); reported through `screen`. */
  readonly tracked = input<readonly string[]>([]);

  readonly pinPicked = output<string>();
  readonly pinHovered = output<string | null>();
  readonly roomPicked = output<string>();
  readonly buildingPicked = output<string>();
  readonly groundPicked = output<void>();
  readonly screen = output<ReadonlyMap<string, Floor3dScreenPoint>>();
  readonly zoomChange = output<number>();
  readonly ready = output<Floor3dApi>();
  /** WebGL isn't available: the map falls back to its drawn 3D. */
  readonly failed = output<void>();

  private readonly host: HTMLElement = inject(ElementRef).nativeElement;
  private readonly zone = inject(NgZone);
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly labelsRef = viewChild.required<ElementRef<HTMLElement>>('labelLayer');

  protected readonly pointing = signal(false);
  protected readonly grabbing = signal(false);
  protected readonly touched = signal(false);

  protected readonly labels = computed(() => {
    const model = this.model();
    const rooms = (model.floor?.rooms ?? []).map((room) => ({ id: room.id, name: room.name, value: room.value, alert: room.alert, building: false }));
    const buildings = (model.site?.buildings ?? [])
      .filter((building) => !building.active)
      .map((building) => ({ id: `b:${building.id}`, name: building.code || building.name, value: building.alerts ? `${building.alerts} alert${building.alerts === 1 ? '' : 's'}` : '', alert: building.alerts > 0, building: true }));
    return [...rooms, ...buildings];
  });

  private renderer: THREE.WebGLRenderer | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 1, 50000);
  private controls: OrbitControls | null = null;
  private readonly sun = new THREE.DirectionalLight('#ffffff', 2.4);
  private readonly sky = new THREE.HemisphereLight('#ffffff', '#c3cad6', 1.15);
  private palette: Floor3dPalette | null = null;
  private floor: BuiltFloor | null = null;
  private site: BuiltSite | null = null;
  private furniture: { group: THREE.Group; start: number } | null = null;
  /** The models: still on their way, here, or unavailable (then every pin is a chip and furniture is blocks). */
  private kit: Floor3dKit | null | 'loading' = 'loading';
  private fleet: Floor3dFleet | null = null;
  private boost = MODEL_BOOST.far;
  private shadowsDirty = true;
  private world = new THREE.Group();
  private readonly pinLayer = new THREE.Group();
  private readonly fxLayer = new THREE.Group();
  private readonly nodes = new Map<string, PinNode>();
  private readonly outline = new THREE.Group();
  /** Lit volumes over highlighted rooms. */
  private readonly spot = new THREE.Group();
  /** Highlight: how greyed-out the scene is now, and where it is heading (0 = full colour, 1 = isolated). */
  private dim = 0;
  private dimTo = 0;
  private litRooms: ReadonlySet<string> = new Set();
  private litPins: ReadonlySet<string> = new Set();
  private markPins: ReadonlySet<string> = new Set();
  /** Each room floor's colour before the highlight greys it. */
  private readonly roomBase = new Map<string, THREE.Color>();
  /** A material's own opacity and transparency, kept while the highlight fades it. */
  private readonly faded = new WeakMap<THREE.Material, { opacity: number; transparent: boolean }>();
  private readonly raycaster = new THREE.Raycaster();

  private frame = 0;
  private dirty = true;
  private visible = true;
  private tween: { from: Spherical; to: Spherical; start: number; ms: number; ease: (t: number) => number; done?: () => void } | null = null;
  private pulses: { mesh: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>; start: number; until: number; size: number }[] = [];
  private focusHold: { id: string; until: number } | null = null;
  private lastScreen = '';
  private lastZoom = 0;
  private fitDistance = 1;
  private intro = true;
  private hoverPin: string | null = null;
  private down: { x: number; y: number; t: number } | null = null;
  private pendingFocus: { kind: 'device' | 'room'; id: string; seq: number } | null = null;
  private lastFocusSeq = -1;
  private builtKey = '';
  /** What was last glided to the middle ('' while nothing is picked). */
  private pivotKey = '';

  constructor() {
    afterNextRender(() => this.zone.runOutsideAngular(() => this.start()));

    // The scene: rebuilt when the plan or site changes (not when pins move).
    effect(() => {
      const model = this.model();
      untracked(() => this.build(model));
    });
    effect(() => {
      const pins = this.pins();
      const glide = this.glide();
      untracked(() => this.syncPins(pins, glide));
    });
    effect(() => {
      this.selectedRoomId();
      this.activeId();
      this.halos();
      untracked(() => this.restyle());
    });
    // A selected room, or a building open on a site, becomes what the camera turns round.
    effect(() => {
      this.model();
      this.selectedRoomId();
      this.pivotRoomId();
      untracked(() => this.applyPivot());
    });
    effect(() => {
      const focus = this.focus();
      untracked(() => {
        if (focus && focus.seq !== this.lastFocusSeq) this.pendingFocus = focus;
        this.applyFocus();
      });
    });
    effect(() => {
      const highlight = this.highlight();
      untracked(() => {
        this.litRooms = new Set(highlight?.rooms ?? []);
        this.litPins = new Set(highlight?.pins ?? []);
        this.markPins = new Set(highlight?.marks ?? []);
        this.dimTo = highlight ? 1 : 0;
        if (reducedMotion()) this.dim = this.dimTo;
        this.buildSpot();
        this.applyDim();
      });
    });
    effect(() => {
      this.tracked();
      untracked(() => {
        this.lastScreen = '';
        this.dirty = true;
      });
    });

    inject(DestroyRef).onDestroy(() => this.stop());
  }

  // ── Set-up ──────────────────────────────────────────────────────────────────────────────────────

  private start(): void {
    const canvas = this.canvasRef().nativeElement;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: true, powerPreference: 'high-performance' });
    } catch {
      this.zone.run(() => this.failed.emit());
      return;
    }
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // Shadows are redrawn when something moves, not when only the camera does.
    renderer.shadowMap.autoUpdate = false;

    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    // Soft-edged shadows, like overcast daylight on a model.
    this.sun.shadow.radius = 3;
    this.scene.add(this.sky, this.sun, this.sun.target, this.world, this.pinLayer, this.fxLayer, this.outline, this.spot);

    const controls = new OrbitControls(this.camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.075;
    controls.rotateSpeed = 0.55;
    controls.zoomSpeed = 0.9;
    controls.panSpeed = 0.85;
    controls.screenSpacePanning = false;
    controls.zoomToCursor = true;
    controls.maxPolarAngle = 1.28;
    // Like a web map: drag moves, right-drag (or Ctrl/⌘/Shift + drag) and a two-finger twist turn and tilt.
    controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    controls.addEventListener('change', () => (this.dirty = true));
    controls.addEventListener('start', () => {
      this.tween = null;
      if (!this.touched()) this.zone.run(() => this.touched.set(true));
      this.grabbing.set(true);
    });
    controls.addEventListener('end', () => this.grabbing.set(false));
    this.controls = controls;

    this.palette = this.readPalette();
    this.build(this.model(), true);
    this.syncPins(this.pins(), false);
    this.resize();

    const resize = new ResizeObserver(() => this.resize());
    resize.observe(this.host);
    const seen = new IntersectionObserver(([entry]) => {
      this.visible = entry?.isIntersecting ?? true;
      if (this.visible) this.loop();
    });
    seen.observe(this.host);
    // The theme flips the sheet's colours: rebuild with the new palette.
    const theme = new MutationObserver(() => {
      this.palette = this.readPalette();
      this.resolved.clear();
      this.builtKey = '';
      this.build(this.model(), false);
      this.syncPins(this.pins(), false, true);
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointerleave', this.onLeave);
    canvas.addEventListener('contextmenu', this.onContext);
    this.cleanup = () => {
      resize.disconnect();
      seen.disconnect();
      theme.disconnect();
      canvas.removeEventListener('pointermove', this.onMove);
      canvas.removeEventListener('pointerdown', this.onDown);
      canvas.removeEventListener('pointerup', this.onUp);
      canvas.removeEventListener('pointerleave', this.onLeave);
      canvas.removeEventListener('contextmenu', this.onContext);
    };

    this.applyPivot();
    this.playIntro();
    this.loop();
    loadFloor3dKit().then(
      (kit) => this.useKit(kit),
      () => this.useKit(null),
    );
    const api: Floor3dApi = {
      zoomBy: (factor) => this.zoomBy(factor),
      reset: () => this.flyTo(this.restAround(), FLY_MS),
      leave: () => this.leave(),
    };
    this.zone.run(() => this.ready.emit(api));
  }

  private cleanup: () => void = () => undefined;

  private stop(): void {
    cancelAnimationFrame(this.frame);
    this.cleanup();
    this.controls?.dispose();
    for (const node of this.nodes.values()) this.disposeNode(node);
    this.nodes.clear();
    this.fleet?.dispose();
    this.fleet = null;
    disposeTree(this.world);
    disposeTree(this.fxLayer);
    disposeTree(this.outline);
    disposeTree(this.spot);
    for (const beacon of this.beacons.values()) beacon.material.dispose();
    this.scene.environment?.dispose();
    this.renderer?.dispose();
    this.renderer = null;
  }

  private readPalette(): Floor3dPalette {
    const style = getComputedStyle(this.host);
    const token = (name: string, fallback: string) => cssColor(style.getPropertyValue(name), fallback);
    const floor = token('--floor', '#ffffff');
    return {
      paper: token('--paper', '#eef1f5'),
      floor,
      ink: token('--ink', '#1f2a3d'),
      wall: `#${new THREE.Color(floor).lerp(new THREE.Color('#ffffff'), 0.6).getHexString()}`,
      brand: token('--color-brand-500', '#8b5cf6'),
      danger: token('--color-danger', '#ef4444'),
      warning: token('--color-warning', '#f59e0b'),
    };
  }

  private readonly resolved = new Map<string, string>();

  /** An overlay colour as three.js can read it: CSS tokens (var(--ink)) resolved against the map. */
  private resolve(value: string): string {
    const hit = this.resolved.get(value);
    if (hit) return hit;
    const token = /var\((--[\w-]+)/.exec(value)?.[1];
    const raw = token ? getComputedStyle(this.host).getPropertyValue(token) : value;
    const color = cssColor(raw, '#94a3b8');
    this.resolved.set(value, color);
    return color;
  }

  private resize(): void {
    const renderer = this.renderer;
    if (!renderer) return;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.fitDistance = this.fit(this.model()).distance;
    for (const node of this.nodes.values()) this.sizeHead(node);
    this.dirty = true;
  }

  // ── Scene ───────────────────────────────────────────────────────────────────────────────────────

  private build(model: Floor3dModel, force = false): void {
    const palette = this.palette;
    if (!palette || !this.renderer) return;
    const key = `${model.floor?.key ?? ''}|${model.site?.key ?? ''}|${model.wallHeight}`;
    if (key === this.builtKey && !force) {
      this.restyle();
      return;
    }
    const changedPlace = this.builtKey !== '' && this.builtKey.split('|').slice(0, 2).join('|') !== key.split('|').slice(0, 2).join('|');
    this.builtKey = key;
    this.scene.remove(this.world);
    disposeTree(this.world);
    this.world = new THREE.Group();
    this.floor = null;
    this.site = null;
    this.furniture = null;
    if (model.site) {
      this.site = buildSite(model.site, model, palette);
      this.world.add(this.site.group);
    }
    if (model.floor) {
      const tile = Math.max(8, model.wall * 3);
      this.floor = buildFloor(model.floor, model, palette, hatchTexture(palette.danger, tile));
      this.world.add(this.floor.group);
      this.furnish(model, palette);
    }
    this.shadowsDirty = true;
    this.scene.add(this.world);
    this.placeSun(model);
    this.restyle();
    this.fitDistance = this.fit(model).distance;
    // A different floor or site: frame it afresh (the first build is framed by the intro).
    if (changedPlace && !this.intro) this.flyTo(this.restAround(), FLY_MS);
    this.applyFocus();
    this.dirty = true;
  }

  /** The models have arrived (or won't): shelves and desks rise, then the tracked things among them. */
  private useKit(kit: Floor3dKit | null): void {
    if (!this.renderer || !this.palette) return;
    this.kit = kit;
    if (kit) {
      this.fleet = new Floor3dFleet(kit);
      this.scene.add(this.fleet.group);
    }
    this.furnish(this.model(), this.palette);
    this.startRising();
    this.dirty = true;
    this.loop();
  }

  private furnish(model: Floor3dModel, palette: Floor3dPalette): void {
    if (this.kit === 'loading' || !this.floor || !model.floor) return;
    const group = furnishFloor(model.floor, model, palette, this.kit);
    if (this.kit) this.floor.dress(this.kit);
    this.floor.group.add(group);
    this.furniture = { group, start: reducedMotion() ? -Infinity : performance.now() };
    this.shadowsDirty = true;
    // Furniture and dressed walls that arrive during a highlight grey out with the rest.
    if (this.dim > 0) this.applyDim();
  }

  /** Models not yet up rise one after another, a light ripple across the floor. */
  private startRising(): void {
    if (!this.fleet) return;
    const now = performance.now() + (this.furniture ? 160 : 0);
    let turn = 0;
    for (const node of this.nodes.values()) {
      if (node.body && node.body.riseAt === null) node.body.riseAt = now + Math.min(60, turn++) * RISE_STAGGER_MS;
    }
  }

  private placeSun(model: Floor3dModel): void {
    const { x, y, w, h } = model.bounds;
    const size = Math.max(w, h);
    const centre = new THREE.Vector3(x + w / 2, 0, y + h / 2);
    this.sun.position.copy(centre).add(new THREE.Vector3(-0.55 * size, 1.15 * size, 0.42 * size));
    this.sun.target.position.copy(centre);
    const shadow = this.sun.shadow.camera;
    shadow.left = shadow.bottom = -size * 0.8;
    shadow.right = shadow.top = size * 0.8;
    shadow.near = size * 0.1;
    shadow.far = size * 3;
    shadow.updateProjectionMatrix();
    this.sun.shadow.normalBias = size * 0.0006;
    this.camera.near = Math.max(0.5, size * 0.002);
    this.camera.far = size * 12;
    this.camera.updateProjectionMatrix();
    if (this.controls) {
      this.controls.minDistance = size * 0.08;
      this.controls.maxDistance = size * 3.2;
    }
  }

  /** Tints, selection and hover on the room floors; halos follow the device in hand. */
  private restyle(): void {
    const palette = this.palette;
    const floor = this.floor;
    if (!palette) return;
    disposeTree(this.outline);
    this.outline.clear();
    if (floor) {
      const model = this.model();
      const base = new THREE.Color(palette.floor);
      for (const room of model.floor?.rooms ?? []) {
        const mesh = floor.rooms.get(room.id);
        if (!mesh) continue;
        const color = base.clone();
        if (room.tint) color.lerp(new THREE.Color(this.resolve(room.tint.color)), Math.min(0.55, room.tint.strength * 2.4));
        if (room.id === this.selectedRoomId()) color.lerp(new THREE.Color(palette.brand), 0.14);
        this.roomBase.set(room.id, color.clone());
        mesh.material.color.copy(color);
        mesh.material.emissive.set(room.alert ? palette.danger : '#000000');
        mesh.material.emissiveIntensity = room.alert ? 0.12 : 0;
        if (room.id === this.selectedRoomId()) {
          const ring = new THREE.LineLoop(
            new THREE.BufferGeometry().setFromPoints(room.outline.map((point) => new THREE.Vector3(point.x, 1.4, point.y))),
            new THREE.LineBasicMaterial({ color: palette.brand, transparent: true, opacity: 0.95 }),
          );
          this.outline.add(ring);
        }
      }
    }
    for (const node of this.nodes.values()) this.styleHalo(node);
    this.applyDim();
    this.dirty = true;
  }

  // ── Highlight ───────────────────────────────────────────────────────────────────────────────────

  /** A translucent volume and a bright top edge over each highlighted room, standing as high as its walls. */
  private buildSpot(): void {
    disposeTree(this.spot);
    this.spot.clear();
    const palette = this.palette;
    const model = this.model();
    if (!palette || !this.litRooms.size) return;
    const height = model.wallHeight * 1.02;
    for (const room of model.floor?.rooms ?? []) {
      if (!this.litRooms.has(room.id) || room.outline.length < 3) continue;
      const shape = new THREE.Shape(room.outline.map((point) => new THREE.Vector2(point.x, -point.y)));
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
      geometry.rotateX(-Math.PI / 2);
      const volume = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: palette.brand, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
      volume.renderOrder = 2;
      volume.userData = { spot: 0.1 };
      const rim = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(room.outline.map((point) => new THREE.Vector3(point.x, height, point.y))),
        new THREE.LineBasicMaterial({ color: palette.brand, transparent: true, opacity: 0 }),
      );
      rim.userData = { spot: 0.95 };
      const base = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(room.outline.map((point) => new THREE.Vector3(point.x, 1.6, point.y))),
        new THREE.LineBasicMaterial({ color: palette.brand, transparent: true, opacity: 0 }),
      );
      base.userData = { spot: 0.95 };
      this.spot.add(volume, rim, base);
    }
  }

  /**
   * Lays the current highlight over the scene: lit rooms warm towards the brand colour, every other
   * room floor greys towards the paper, walls and furniture fade, and pins outside the selection fade
   * and lose their colour. Called as the fade animates and whenever the scene is restyled.
   */
  private applyDim(): void {
    const palette = this.palette;
    if (!palette) return;
    const d = this.dim;
    const grey = new THREE.Color(palette.paper);
    const brand = new THREE.Color(palette.brand);
    const floor = this.floor;
    if (floor) {
      const rooms = new Set<THREE.Object3D>(floor.rooms.values());
      const alerting = new Set((this.model().floor?.rooms ?? []).filter((room) => room.alert).map((room) => room.id));
      for (const [id, mesh] of floor.rooms) {
        const base = this.roomBase.get(id);
        if (!base) continue;
        const lit = this.litRooms.has(id);
        mesh.material.color.copy(base).lerp(lit ? brand : grey, (lit ? 0.2 : 0.62) * d);
        if (alerting.has(id)) mesh.material.emissiveIntensity = 0.12 * (lit ? 1 : 1 - 0.85 * d);
      }
      this.fade(floor.group, d, (object) => !rooms.has(object));
    }
    if (this.furniture) this.fade(this.furniture.group, d);
    this.spot.traverse((object) => {
      const material = (object as THREE.Mesh).material as THREE.Material | undefined;
      if (material && typeof object.userData['spot'] === 'number') material.opacity = object.userData['spot'] * d;
    });
    for (const node of this.nodes.values()) this.dimNode(node);
    this.dirty = true;
  }

  /** Fades a part of the scene by `d`, remembering each material's own look so it comes back exactly. */
  private fade(root: THREE.Object3D, d: number, include: (object: THREE.Object3D) => boolean = () => true): void {
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !include(object)) return;
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        let own = this.faded.get(material);
        if (!own) {
          own = { opacity: material.opacity, transparent: material.transparent };
          this.faded.set(material, own);
        }
        const transparent = d > 0.001 || own.transparent;
        if (material.transparent !== transparent) {
          material.transparent = transparent;
          material.needsUpdate = true;
        }
        material.opacity = own.opacity * (1 - DIM_FADE * d);
      }
    });
  }

  /** Whether a pin stays in colour under the current highlight. */
  private lit(node: PinNode): boolean {
    return this.dimTo === 0 || this.litPins.has(node.pin.id);
  }

  private dimNode(node: PinNode): void {
    const palette = this.palette;
    if (!palette) return;
    const { pin } = node;
    const lit = this.lit(node);
    const keep = lit ? 1 : 1 - 0.8 * this.dim;
    const alarm = pin.alarm || pin.state === 'alarm';
    node.head.material.opacity = keep;
    node.stem.material.opacity = (pin.ghost ? 0.2 : 0.42) * keep;
    node.glow.material.opacity = (pin.ghost ? 0.25 : alarm ? 0.75 : 0.45) * keep;
    // An alert outside the selection quietens with the rest of the scene.
    const beam = node.alarm?.children.find((child) => child.name !== 'ripple') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | undefined;
    if (beam) beam.material.opacity = 0.4 * keep;
    if (node.body) {
      node.body.tint.set(this.bodyTint(pin));
      if (!lit) node.body.tint.lerp(new THREE.Color('#9aa3b1'), 0.85 * this.dim);
    }
    const marked = this.dimTo > 0 && this.markPins.has(pin.id);
    if (marked && !node.mark) {
      // Drawn over racking and walls (no depth test), so the picked thing is never hidden behind them.
      const mark = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 64), new THREE.MeshBasicMaterial({ color: palette.brand, transparent: true, opacity: 0.9, depthWrite: false, depthTest: false, side: THREE.DoubleSide }));
      mark.rotation.x = -Math.PI / 2;
      mark.position.y = 1.8;
      mark.renderOrder = 12;
      node.mark = mark;
      node.group.add(mark);
    } else if (!marked && node.mark) {
      node.group.remove(node.mark);
      node.mark.geometry.dispose();
      node.mark.material.dispose();
      node.mark = null;
    }
  }

  /** A model's colour from its state: greyed when offline, warmed towards red by an alert. */
  private bodyTint(pin: Floor3dPin): string {
    const alarm = pin.alarm || pin.state === 'alarm';
    return alarm ? '#ffb4ae' : pin.state === 'offline' ? '#8b95a5' : '#ffffff';
  }

  // ── Pins ────────────────────────────────────────────────────────────────────────────────────────

  private syncPins(pins: readonly Floor3dPin[], glide: boolean, relook = false): void {
    const palette = this.palette;
    if (!palette || !this.renderer) return;
    const model = this.model();
    const keep = new Set<string>();
    const now = performance.now();
    const moving = pins.filter((pin) => {
      const before = this.nodes.get(pin.id)?.pin;
      return before && (before.x !== pin.x || before.y !== pin.y);
    }).length;
    for (const pin of pins) {
      keep.add(pin.id);
      let node = this.nodes.get(pin.id);
      if (!node) {
        node = this.makeNode(pin, palette, now);
        this.nodes.set(pin.id, node);
        this.pinLayer.add(node.group);
      }
      // A model keeps its spot until its own tag moves, so nothing shifts to make room for a neighbour.
      const still = !!node.body && node.body.tag.x === pin.x && node.body.tag.y === pin.y;
      const spot = still ? { x: node.to.x, y: node.to.y } : pin.model ? this.freeSpot(pin, model) : pin;
      if (node.body) node.body.tag = { x: pin.x, y: pin.y };
      const moved = node.to.x !== spot.x || node.to.y !== spot.y;
      const looks = relook || node.pin.state !== pin.state || node.pin.color !== pin.color || node.pin.alarm !== pin.alarm || node.pin.ghost !== pin.ghost || node.pin.palette !== pin.palette;
      node.pin = pin;
      node.to.set(spot.x, spot.y);
      if (moved && (!glide || reducedMotion())) {
        node.at.copy(node.to);
        node.travel = null;
      } else if (moved && model.floor && !pin.outdoor) this.setOff(node, model, now, moving > TRAFFIC);
      if (looks) this.lookPin(node, palette);
      this.placeNode(node, model);
    }
    for (const [id, node] of this.nodes) {
      if (keep.has(id)) continue;
      this.disposeNode(node);
      this.nodes.delete(id);
    }
    this.startRising();
    this.applyFocus();
    this.shadowsDirty = true;
    this.dirty = true;
  }

  /** Where a model stands: at its tag's position, or just beside the shelf, bench or neighbour already there. */
  private freeSpot(pin: Floor3dPin, model: Floor3dModel): FloorPoint {
    if (!pin.model || !model.floor) return pin;
    const solid = model.floor.furniture.filter((piece) => piece.kind === 'rack' || piece.kind === 'desk' || piece.kind === 'printer');
    const reach = MODEL_REACH[pin.model] * model.metre;
    let spot = clearOf(solid, pin, reach * 1.35);
    for (const node of this.nodes.values()) {
      if (!node.pin.model || node.pin.id === pin.id) continue;
      spot = clearOf([{ x: node.to.x, y: node.to.y, w: 0, h: 0 }], spot, (reach + MODEL_REACH[node.pin.model] * model.metre) * 1.15);
    }
    // Making room may have pushed it back against a shelf.
    return clearOf(solid, spot, reach * 1.35);
  }

  private ways: { readonly key: string; readonly ways: Walkways } | null = null;

  /**
   * Sends a pin to its new spot round walls and furniture, from wherever it is now and without
   * stopping first. Models are drawn larger than life from afar, so they cover ground to match.
   */
  private setOff(node: PinNode, model: Floor3dModel, now: number, jump: boolean): void {
    const floor = model.floor!;
    const from = { x: node.at.x, y: node.at.y };
    const to = { x: node.to.x, y: node.to.y };
    if (jump) {
      node.travel = { trip: new Trip([from, to], 0, JUMP_MS), start: now };
      return;
    }
    const key = `${floor.key}:${floor.openings.length}:${floor.furniture.length}`;
    if (this.ways?.key !== key) this.ways = { key, ways: new Walkways(floor, model.metre) };
    const rolling = node.travel ? node.travel.trip.at(now - node.travel.start).speed : 0;
    const speed = PACE[node.pin.model ?? 'other'] * model.metre * this.boost;
    node.travel = { trip: new Trip(this.ways.ways.route(from, to), speed, this.tripMs(), rolling), start: now };
  }

  private makeNode(pin: Floor3dPin, palette: Floor3dPalette, now: number): PinNode {
    const group = new THREE.Group();
    const head = new THREE.Sprite(new THREE.SpriteMaterial({ sizeAttenuation: false, transparent: true, depthWrite: false }));
    head.renderOrder = 10;
    head.userData = { pinId: pin.id };
    const stem = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]), new THREE.LineBasicMaterial({ transparent: true, opacity: 0.45 }));
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: glowTexture(), transparent: true, depthWrite: false, opacity: 0.55 }));
    glow.rotation.x = -Math.PI / 2;
    glow.renderOrder = 3;
    group.add(glow, stem, head);
    const spot = this.freeSpot(pin, this.model());
    const body = pin.model ? this.makeBody(pin, palette) : null;
    if (body) group.add(body.ring);
    const node: PinNode = { pin, group, head, stem, glow, at: new THREE.Vector2(spot.x, spot.y), to: new THREE.Vector2(spot.x, spot.y), born: now, travel: null, grow: reducedMotion() || this.intro ? 1 : 0, chip: body ? 0 : 1, body, halo: null, alarm: null, mark: null };
    this.lookPin(node, palette);
    this.sizeHead(node);
    return node;
  }

  private makeBody(pin: Floor3dPin, palette: Floor3dPalette): PinBody {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), new THREE.MeshBasicMaterial({ color: palette.brand, transparent: true, opacity: 0, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 1.5;
    ring.renderOrder = 4;
    ring.visible = false;
    // Goods stand square to the walls; vehicles and people face where they please.
    const square = pin.model === 'pallet' || pin.model === 'container';
    const heading = square ? Math.round(hash(pin.id)) * (Math.PI / 2) : hash(pin.id) * Math.PI * 2 - Math.PI;
    return { ring, heading, headingTo: heading, riseAt: null, rise: 0, hover: 0, stride: 0, tint: new THREE.Color('#ffffff'), tag: { x: pin.x, y: pin.y }, speed: 0 };
  }

  /** A chip shows on every plain pin; over a model, for an exception, the one in hand, or with no models. */
  private wantsChip(node: PinNode): boolean {
    return !node.body || this.kit === null || node.pin.alarm || node.pin.state !== 'normal' || this.inHand(node);
  }

  private inHand(node: PinNode): boolean {
    const { id } = node.pin;
    return id === this.hoverPin || id === this.activeId() || id === this.focusHold?.id || this.markPins.has(id);
  }

  private lookPin(node: PinNode, palette: Floor3dPalette): void {
    const { pin } = node;
    node.head.material.map = pinTexture(pin, palette);
    node.head.material.needsUpdate = true;
    const alarm = pin.alarm || pin.state === 'alarm';
    const tone = alarm ? palette.danger : pin.palette === 'status' ? (pin.state === 'idle' ? palette.warning : palette.ink) : pin.color;
    node.stem.material.color.set(tone);
    node.stem.material.opacity = pin.ghost ? 0.2 : 0.42;
    node.glow.material.color.set(tone);
    node.glow.material.opacity = pin.ghost ? 0.25 : alarm ? 0.75 : 0.45;
    if (node.body) {
      node.body.ring.material.color.set(alarm ? palette.danger : palette.brand);
      // Not seen for a while: the model greys out with its chip. An alert warms it towards red.
      node.body.tint.set(this.bodyTint(pin));
    }
    if (alarm && !node.alarm) {
      node.alarm = this.alarmBeacon(palette);
      node.group.add(node.alarm);
    } else if (!alarm && node.alarm) {
      node.group.remove(node.alarm);
      disposeTree(node.alarm);
      node.alarm = null;
    }
    this.styleHalo(node);
    this.dimNode(node);
  }

  /** An alert stands out from any angle: a red light beam over the pin and a ripple on the floor. */
  private alarmBeacon(palette: Floor3dPalette): THREE.Group {
    const model = this.model();
    const group = new THREE.Group();
    group.name = 'alarm';
    const tall = model.wallHeight * 2.4;
    const radius = model.wall * 2.2;
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.55, radius, tall, 24, 1, true),
      new THREE.MeshBasicMaterial({ map: beamTexture(), color: palette.danger, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide }),
    );
    beam.position.y = tall / 2;
    beam.renderOrder = 4;
    const ripple = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 64), new THREE.MeshBasicMaterial({ color: palette.danger, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide }));
    ripple.rotation.x = -Math.PI / 2;
    ripple.position.y = 1.6;
    ripple.name = 'ripple';
    ripple.renderOrder = 4;
    group.add(beam, ripple);
    return group;
  }

  private styleHalo(node: PinNode): void {
    const palette = this.palette;
    if (!palette) return;
    const show = node.pin.accuracy !== null && node.pin.accuracy > 0 && (this.halos() === 'all' || node.pin.id === this.activeId() || node.pin.id === this.focusHold?.id);
    if (show && !node.halo) {
      const group = new THREE.Group();
      const disc = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.MeshBasicMaterial({ color: palette.brand, transparent: true, opacity: 0.1, depthWrite: false }));
      const edge = new THREE.Mesh(new THREE.RingGeometry(0.97, 1, 64), new THREE.MeshBasicMaterial({ color: palette.brand, transparent: true, opacity: 0.45, depthWrite: false }));
      for (const part of [disc, edge]) {
        part.rotation.x = -Math.PI / 2;
        part.renderOrder = 2;
      }
      disc.position.y = 1.2;
      edge.position.y = 1.25;
      group.add(disc, edge);
      node.halo = group;
      node.group.add(group);
    } else if (!show && node.halo) {
      node.group.remove(node.halo);
      disposeTree(node.halo);
      node.halo = null;
    }
    if (node.halo) node.halo.scale.setScalar(node.pin.accuracy ?? 1);
  }

  /** Heads keep one size on screen whatever the distance, like the 2D pins. */
  private sizeHead(node: PinNode): void {
    const height = this.renderer?.domElement.clientHeight || this.host.clientHeight || 600;
    const px = PIN_PX * 2 * (node.pin.id === this.hoverPin ? 1.14 : 1);
    const scale = (px * 2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2))) / height;
    const out = node.grow * (node.body ? Math.max(0, easeOutBack(node.chip)) : 1);
    node.head.scale.setScalar(scale * out);
    if (node.body) node.stem.visible = node.chip > 0.05;
  }

  private placeNode(node: PinNode, model: Floor3dModel): void {
    const lift = node.pin.outdoor ? model.storey * 0.75 : model.wallHeight * 1.12;
    node.group.position.set(node.at.x, 0, node.at.y);
    node.head.position.set(0, lift, 0);
    const positions = node.stem.geometry.getAttribute('position') as THREE.BufferAttribute;
    positions.setY(0, 1);
    positions.setY(1, lift - model.wallHeight * 0.06);
    positions.needsUpdate = true;
    node.glow.scale.setScalar(model.wall * 6);
    node.glow.position.y = 1.3;
  }

  private disposeNode(node: PinNode): void {
    this.pinLayer.remove(node.group);
    node.stem.geometry.dispose();
    node.stem.material.dispose();
    node.glow.geometry.dispose();
    node.glow.material.dispose();
    node.head.material.dispose();
    if (node.halo) disposeTree(node.halo);
    if (node.alarm) disposeTree(node.alarm);
    if (node.body) disposeTree(node.body.ring);
    if (node.mark) disposeTree(node.mark);
  }

  /** How much over life size the models stand, from how big a metre is on screen. */
  private boostNow(model: Floor3dModel): number {
    const height = this.host.clientHeight || 600;
    const distance = this.controls ? this.camera.position.distanceTo(this.controls.target) : this.fitDistance;
    const pixels = (height / (2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * Math.max(1, distance))) * model.metre;
    return THREE.MathUtils.clamp(MODEL_PX_PER_METRE / pixels, MODEL_BOOST.near, MODEL_BOOST.far);
  }

  /** Moves a pin on along its way. */
  private stepTravel(node: PinNode, model: Floor3dModel, now: number): void {
    if (!node.travel) return;
    const { trip, start } = node.travel;
    const at = trip.at(now - start);
    node.at.set(at.x, at.y);
    if (now - start >= trip.ms) {
      node.at.copy(node.to);
      node.travel = null;
    }
    this.placeNode(node, model);
  }

  /** Moves one model on by a frame: rising, travelling, turning, answering the pointer. True while it moves. */
  private stepBody(node: PinNode, body: PinBody, model: Floor3dModel, now: number, dt: number, reduce: boolean): boolean {
    let moving = false;
    if (body.rise < 1 && body.riseAt !== null && now >= body.riseAt) {
      body.rise = reduce ? 1 : Math.min(1, body.rise + dt / RISE_MS);
      moving = true;
    } else if (body.rise < 1 && body.riseAt !== null) moving = true;
    const travelling = !!node.travel;
    if (node.travel) {
      const { dx, dy, speed } = node.travel.trip.at(now - node.travel.start);
      this.stepTravel(node, model, now);
      body.speed = speed / (model.metre * this.boost);
      if (dx || dy) body.headingTo = Math.atan2(dx, dy);
      // Goods are set down square again, wherever the way there turned them.
      if (!node.travel && (node.pin.model === 'pallet' || node.pin.model === 'container')) body.headingTo = Math.round(body.headingTo / (Math.PI / 2)) * (Math.PI / 2);
      moving = true;
    }
    const turn = Math.atan2(Math.sin(body.headingTo - body.heading), Math.cos(body.headingTo - body.heading));
    if (Math.abs(turn) > 0.002) {
      body.heading += turn * (reduce ? 1 : 1 - Math.exp(-dt / (node.pin.model === 'forklift' ? TURN_TAU.forklift : TURN_TAU.other)));
      moving = true;
    }
    const ease = (value: number, goal: number, tau: number) => {
      if (value === goal) return goal;
      moving = true;
      const next = reduce ? goal : value + (goal - value) * (1 - Math.exp(-dt / tau));
      return Math.abs(goal - next) < 0.004 ? goal : next;
    };
    body.stride = ease(body.stride, travelling && node.travel ? 1 : 0, 120);
    body.hover = ease(body.hover, this.inHand(node) ? 1 : 0, 70);
    const reach = MODEL_REACH[node.pin.model!] * this.boost * model.metre;
    body.ring.visible = body.hover > 0;
    body.ring.material.opacity = body.hover * 0.9;
    body.ring.scale.setScalar(reach * (1.35 - 0.2 * body.hover));
    return moving;
  }

  /** Hands every model's place this frame to the fleet. */
  private drawFleet(model: Floor3dModel): void {
    if (!this.fleet) return;
    const bodies: FleetBody[] = [];
    for (const node of this.nodes.values()) {
      const { body, pin } = node;
      if (!body || !pin.model || body.rise <= 0) continue;
      const scale = model.metre * this.boost * Math.max(0, easeOutBack(body.rise)) * (1 + body.hover * 0.1);
      bodies.push({ id: pin.id, model: pin.model, x: node.at.x, y: node.at.y, lift: 0.7, heading: body.heading, scale, tint: body.tint, stride: body.stride, speed: body.speed });
    }
    this.fleet.draw(bodies);
  }

  // ── Camera ──────────────────────────────────────────────────────────────────────────────────────

  /**
   * The distance that frames `model.bounds` (walls included) from a given angle: the corners are
   * projected and the camera backed off until they all sit inside the view with a small margin.
   */
  private fit(model: Floor3dModel, polar = REST_POLAR, azimuth = REST_AZIMUTH): { distance: number; target: THREE.Vector3 } {
    const { x, y, w, h } = model.bounds;
    let target = new THREE.Vector3(x + w / 2, 0, y + h / 2);
    const tall = model.floor ? model.wallHeight : model.storey * Math.max(1, ...(model.site?.buildings.map((building) => building.levels.length) ?? [1]));
    const corners = [0, tall].flatMap((height) => [
      new THREE.Vector3(x, height, y),
      new THREE.Vector3(x + w, height, y),
      new THREE.Vector3(x, height, y + h),
      new THREE.Vector3(x + w, height, y + h),
    ]);
    const probe = this.camera.clone();
    const direction = new THREE.Vector3().setFromSpherical(new THREE.Spherical(1, Math.max(0.0001, polar), azimuth));
    const fits = (distance: number) => {
      probe.position.copy(target).addScaledVector(direction, distance);
      probe.lookAt(target);
      probe.updateMatrixWorld();
      return corners.every((corner) => {
        const point = corner.clone().project(probe);
        return point.z < 1 && Math.abs(point.x) < 0.94 && Math.abs(point.y) < 0.9;
      });
    };
    const closest = () => {
      let near = Math.max(w, h) * 0.05;
      let far = Math.max(w, h) * 8;
      for (let step = 0; step < 24; step++) {
        const middle = (near + far) / 2;
        if (fits(middle)) far = middle;
        else near = middle;
      }
      return far;
    };
    let distance = closest();
    // Seen at an angle the near side looks bigger, so aiming at the middle of the floor leaves a band
    // empty at the top: aim where the picture itself is centred, then come closer.
    const slope = Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * distance;
    for (let pass = 0; pass < 3; pass++) {
      fits(distance);
      const seen = corners.map((corner) => corner.clone().project(probe));
      const middle = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2;
      const across = middle(seen.map((point) => point.x)) * slope * this.camera.aspect;
      const away = (middle(seen.map((point) => point.y)) * slope) / Math.max(0.3, Math.cos(polar));
      target = target.clone().add(new THREE.Vector3(across * Math.cos(azimuth) - away * Math.sin(azimuth), 0, -across * Math.sin(azimuth) - away * Math.cos(azimuth)));
      distance = closest();
    }
    return { distance, target };
  }

  private restView(): Spherical {
    const { distance, target } = this.fit(this.model());
    return { polar: REST_POLAR, azimuth: REST_AZIMUTH, distance, target };
  }

  /** The point the camera turns round while something is picked: the selected room, else the building open on a site. */
  private pivot(): { key: string; at: THREE.Vector3 } | null {
    const model = this.model();
    const id = this.pivotRoomId() ?? this.selectedRoomId();
    const room = id ? model.floor?.rooms.find((item) => item.id === id) : undefined;
    if (room) return { key: `room:${room.id}`, at: new THREE.Vector3(room.centre.x, 0, room.centre.y) };
    const building = model.site?.buildings.find((item) => item.active);
    if (!building) return null;
    const { x, y, w, h } = building.outline;
    return { key: `building:${building.id}`, at: new THREE.Vector3(x + w / 2, 0, y + h / 2) };
  }

  /** The whole place framed as at rest, but centred on the pivot when there is one. */
  private restAround(): Spherical {
    const rest = this.restView();
    const pivot = this.pivot();
    return pivot ? { ...rest, target: pivot.at } : rest;
  }

  /**
   * Picking something glides the view to put it in the middle, so turning goes round it until the map
   * is moved away (turning always goes round the middle of the screen, as on a web map).
   */
  private applyPivot(): void {
    if (!this.controls) return;
    const pivot = this.pivot();
    const key = pivot?.key ?? '';
    if (key === this.pivotKey) return;
    this.pivotKey = key;
    if (!pivot || this.intro) return;
    // Keep where a running flight is heading (a fly-to-room sets its own distance); only re-aim it.
    const base = this.tween?.to ?? this.current();
    void this.flyTo({ ...base, target: pivot.at }, FLY_MS);
  }

  /** Straight down at the whole plan, framed like the 2D map: where the intro starts and the exit ends. */
  private planView(): Spherical {
    const { distance, target } = this.fit(this.model(), 0.0001, 0);
    return { polar: 0.0001, azimuth: 0, distance, target };
  }

  private current(): Spherical {
    const target = this.controls?.target.clone() ?? new THREE.Vector3();
    const offset = this.camera.position.clone().sub(target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    return { polar: spherical.phi, azimuth: spherical.theta, distance: spherical.radius, target };
  }

  private setView(view: Spherical): void {
    const offset = new THREE.Vector3().setFromSpherical(new THREE.Spherical(view.distance, Math.max(0.0001, view.polar), view.azimuth));
    this.camera.position.copy(view.target).add(offset);
    this.controls?.target.copy(view.target);
    this.camera.lookAt(view.target);
    this.dirty = true;
  }

  private flyTo(to: Spherical, ms: number, ease = easeInOut): Promise<void> {
    if (reducedMotion() || ms <= 0) {
      this.setView(to);
      this.controls?.update();
      return Promise.resolve();
    }
    const from = this.current();
    // Turn the short way round.
    let azimuth = to.azimuth;
    while (azimuth - from.azimuth > Math.PI) azimuth -= Math.PI * 2;
    while (azimuth - from.azimuth < -Math.PI) azimuth += Math.PI * 2;
    return new Promise((done) => {
      this.tween = { from, to: { ...to, azimuth }, start: performance.now(), ms, ease, done };
      this.dirty = true;
      this.loop();
    });
  }

  private playIntro(): void {
    this.setView(this.planView());
    this.controls?.update();
    // Pins appear with the camera's arrival rather than popping in one by one.
    setTimeout(() => (this.intro = false), INTRO_MS);
    void this.flyTo(this.restAround(), INTRO_MS, easeInOut).then(() => {
      this.intro = false;
      this.applyFocus();
    });
  }

  private leave(): Promise<void> {
    return this.flyTo(this.planView(), LEAVE_MS, easeInOut);
  }

  private zoomBy(factor: number): void {
    const now = this.current();
    const min = this.controls?.minDistance ?? 1;
    const max = this.controls?.maxDistance ?? Infinity;
    void this.flyTo({ ...now, distance: Math.min(max, Math.max(min, now.distance / factor)) }, ZOOM_MS, easeOut);
  }

  /** Flies to a requested device or room once it is drawn, and pulses it. */
  private applyFocus(): void {
    const focus = this.pendingFocus;
    if (!focus || !this.renderer || this.intro) return;
    const model = this.model();
    const size = Math.max(model.bounds.w, model.bounds.h);
    if (focus.kind === 'device') {
      const node = this.nodes.get(focus.id);
      if (!node) return;
      this.pendingFocus = null;
      this.lastFocusSeq = focus.seq;
      const now = this.current();
      void this.flyTo({ polar: 0.82, azimuth: now.azimuth, distance: size * 0.42, target: new THREE.Vector3(node.to.x, 0, node.to.y) }, FLY_MS);
      this.focusHold = { id: focus.id, until: performance.now() + FOCUS_HOLD_MS };
      this.styleHalo(node);
      for (let pulse = 0; pulse < FOCUS_PULSES; pulse++) this.pulse(node.to.x, node.to.y, Math.max(model.wall * 9, (node.pin.accuracy ?? 0) * 1.4), pulse * 520);
      return;
    }
    const room = model.floor?.rooms.find((item) => item.id === focus.id);
    if (!room) return;
    this.pendingFocus = null;
    this.lastFocusSeq = focus.seq;
    const xs = room.outline.map((point) => point.x);
    const ys = room.outline.map((point) => point.y);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const now = this.current();
    void this.flyTo({ polar: 0.78, azimuth: now.azimuth, distance: Math.max(size * 0.32, span * 2.1), target: new THREE.Vector3(room.centre.x, 0, room.centre.y) }, FLY_MS);
  }

  /** A ring that grows and fades on the floor, in the brand colour: "here it is". */
  private pulse(x: number, y: number, size: number, delay: number): void {
    const palette = this.palette;
    if (!palette || reducedMotion()) return;
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 64), new THREE.MeshBasicMaterial({ color: palette.brand, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, 1.8, y);
    mesh.renderOrder = 5;
    this.fxLayer.add(mesh);
    const start = performance.now() + delay;
    this.pulses.push({ mesh, start, until: start + 1100, size });
  }

  // ── Frame loop ──────────────────────────────────────────────────────────────────────────────────

  private last = performance.now();
  private lastRender = 0;

  private readonly loop = (): void => {
    cancelAnimationFrame(this.frame);
    if (!this.renderer || !this.visible) return;
    this.frame = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(64, now - this.last);
    this.last = now;
    let animating = false;

    if (this.tween) {
      const { from, to, start, ms, ease } = this.tween;
      const t = Math.min(1, (now - start) / ms);
      const k = ease(t);
      this.setView({
        polar: from.polar + (to.polar - from.polar) * k,
        azimuth: from.azimuth + (to.azimuth - from.azimuth) * k,
        distance: from.distance * Math.pow(to.distance / from.distance, k),
        target: from.target.clone().lerp(to.target, k),
      });
      if (t >= 1) {
        const done = this.tween.done;
        this.tween = null;
        done?.();
      }
      animating = true;
    }
    if (this.controls?.update()) animating = true;

    const model = this.model();
    const reduce = reducedMotion();
    // Motion someone is watching (camera, glides, pulses) renders every frame; idle ambience (alert
    // ripples, breathing rooms) at half rate, to spare laptop batteries on an always-open dashboard.
    let ambient = false;
    let posed = false;
    let walking = false;
    const boost = this.boostNow(model);
    if (Math.abs(boost - this.boost) > 0.004) {
      this.boost = boost;
      posed = true;
    }
    if (this.furniture) {
      const { group, start } = this.furniture;
      const t = Math.min(1, (now - start) / 620);
      if (group.scale.y !== 1 || t < 1) {
        group.scale.y = Math.max(0.001, easeOut(t));
        posed = true;
      }
    }
    for (const node of this.nodes.values()) {
      if (node.body) {
        if (this.stepBody(node, node.body, model, now, dt, reduce)) posed = true;
        if (node.body.stride > 0) walking = true;
        const goal = this.wantsChip(node) ? 1 : 0;
        if (node.chip !== goal) {
          const step = reduce ? 1 : dt / (goal ? 240 : 140);
          node.chip = goal ? Math.min(1, node.chip + step) : Math.max(0, node.chip - step);
          this.sizeHead(node);
          animating = true;
        }
      } else if (node.travel) {
        this.stepTravel(node, model, now);
        animating = true;
      } else if (node.at.distanceToSquared(node.to) > 0.01) {
        const k = 1 - Math.exp(-dt / GLIDE_TAU);
        node.at.lerp(node.to, k);
        this.placeNode(node, model);
        animating = true;
      }
      if (node.grow < 1) {
        node.grow = Math.min(1, node.grow + dt / 320);
        this.sizeHead(node);
        animating = true;
      }
      if (node.alarm && !reduce) {
        const ripple = node.alarm.getObjectByName('ripple') as THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> | undefined;
        if (ripple) {
          const phase = ((now - node.born) % PULSE_MS) / PULSE_MS;
          ripple.scale.setScalar(model.wall * (2 + phase * 9));
          ripple.material.opacity = 0.6 * (1 - phase) * (this.lit(node) ? 1 : 1 - 0.85 * this.dim);
        }
        ambient = true;
      } else if (node.alarm) {
        node.alarm.getObjectByName('ripple')?.scale.setScalar(model.wall * 5);
      }
    }
    // The highlight fades in and out; the ring under a highlighted pin breathes.
    if (this.dim !== this.dimTo) {
      const step = reduce ? 1 : dt / DIM_MS;
      this.dim = this.dimTo > this.dim ? Math.min(this.dimTo, this.dim + step) : Math.max(this.dimTo, this.dim - step);
      this.applyDim();
      animating = true;
    }
    for (const node of this.nodes.values()) {
      if (!node.mark) continue;
      const phase = reduce ? 0.5 : ((now - node.born) % 1800) / 1800;
      node.mark.scale.setScalar(model.wall * (3.4 + Math.sin(phase * Math.PI * 2) * 0.5));
      node.mark.material.opacity = 0.65 + Math.sin(phase * Math.PI * 2) * 0.25;
      if (!reduce) ambient = true;
    }
    if (posed) {
      animating = true;
      this.shadowsDirty = true;
    }
    // People shift their weight while they stand, as part of the ambience.
    const people = this.fleet?.people ?? 0;
    if (people && !reduce && people <= IDLE_PEOPLE) ambient = true;
    // Alert rooms breathe a little red.
    if (this.floor && !reduce) {
      for (const room of model.floor?.rooms ?? []) {
        if (!room.alert) continue;
        const mesh = this.floor.rooms.get(room.id);
        const quiet = this.litRooms.has(room.id) ? 1 : 1 - 0.85 * this.dim;
        if (mesh) mesh.material.emissiveIntensity = (0.1 + (Math.sin(now / 520) + 1) * 0.06) * quiet;
        ambient = true;
      }
    }
    if (this.pulses.length) {
      this.pulses = this.pulses.filter((pulse) => {
        const t = (now - pulse.start) / (pulse.until - pulse.start);
        if (t >= 1) {
          this.fxLayer.remove(pulse.mesh);
          pulse.mesh.geometry.dispose();
          pulse.mesh.material.dispose();
          return false;
        }
        const k = Math.max(0, t);
        pulse.mesh.scale.setScalar(pulse.size * (0.25 + easeOut(k) * 0.9));
        pulse.mesh.material.opacity = t < 0 ? 0 : 0.85 * (1 - k);
        return true;
      });
      animating = true;
    }
    if (this.focusHold && now > this.focusHold.until) {
      const node = this.nodes.get(this.focusHold.id);
      this.focusHold = null;
      if (node) this.styleHalo(node);
      this.dirty = true;
    }

    if (!animating && !this.dirty && !(ambient && now - this.lastRender > 33)) return;
    const since = Math.min(100, now - this.lastRender);
    this.lastRender = now;
    this.dirty = false;
    this.drawFleet(model);
    if (!reduce && (walking || people <= IDLE_PEOPLE)) this.fleet?.animate(since / 1000);
    if (this.shadowsDirty) {
      this.shadowsDirty = false;
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.declutter();
    this.renderer.render(this.scene, this.camera);
    this.placeLabels();
    this.report();
  };

  // ── Clusters ────────────────────────────────────────────────────────────────────────────────────

  private readonly beacons = new Map<string, THREE.Sprite>();
  private readonly clusterLayer = new THREE.Group();

  /**
   * Heads that would overlap on screen merge into one count beacon over their middle, coloured by
   * the worst member (alerts first), like the 2D map's clusters. Their floor spots stay, so the
   * spread still shows; flying in splits them. Worked out per frame the camera moves.
   */
  private declutter(): void {
    const palette = this.palette;
    if (!palette || !this.renderer) return;
    if (!this.clusterLayer.parent) this.scene.add(this.clusterLayer);
    const height = this.host.clientHeight || 1;
    const width = this.host.clientWidth || 1;
    const reach = PIN_PX * 0.95;
    const rank = (node: PinNode) => FLOOR_DEVICE_STATES[node.pin.alarm ? 'alarm' : node.pin.state].rank;
    const shown = [...this.nodes.values()].filter((node) => {
      // Over a model the chip belongs to what is under the pointer, and a picked pin stands out on its
      // own: neither joins a count.
      const alone = (!!node.body && this.inHand(node)) || this.markPins.has(node.pin.id);
      node.head.visible = alone && node.chip > 0;
      node.head.renderOrder = alone ? 12 : 10;
      return !alone && node.chip > 0;
    });
    const spots = shown
      .map((node) => {
        const world = node.head.getWorldPosition(new THREE.Vector3());
        const point = world.clone().project(this.camera);
        return { node, world, x: ((point.x + 1) / 2) * width, y: ((1 - point.y) / 2) * height, front: point.z < 1 };
      })
      .filter((spot) => spot.front)
      .sort((a, b) => rank(b.node) - rank(a.node));
    const taken = new Set<PinNode>();
    const groups: (typeof spots)[] = [];
    for (const spot of spots) {
      if (taken.has(spot.node)) continue;
      const group = spots.filter((other) => !taken.has(other.node) && Math.hypot(other.x - spot.x, other.y - spot.y) < reach);
      group.forEach((member) => taken.add(member.node));
      groups.push(group);
    }
    const live = new Set<string>();
    for (const group of groups) {
      const single = group.length === 1;
      for (const member of group) member.node.head.visible = single;
      if (single) continue;
      const ids = group.map((member) => member.node.pin.id).sort();
      const key = ids.join(',');
      live.add(key);
      const worst = group[0].node;
      const alarm = group.some((member) => member.node.pin.alarm || member.node.pin.state === 'alarm');
      const tone = alarm ? palette.danger : worst.pin.palette === 'status' ? (worst.pin.state === 'idle' ? palette.warning : palette.ink) : (worst.pin.color || palette.ink);
      let beacon = this.beacons.get(key);
      if (!beacon) {
        beacon = new THREE.Sprite(new THREE.SpriteMaterial({ sizeAttenuation: false, transparent: true, depthWrite: false }));
        beacon.renderOrder = 11;
        this.beacons.set(key, beacon);
        this.clusterLayer.add(beacon);
      }
      beacon.material.map = countTexture(group.length, tone, alarm);
      beacon.material.needsUpdate = true;
      const centre = group.reduce((sum, member) => sum.add(member.world), new THREE.Vector3()).divideScalar(group.length);
      beacon.position.copy(centre);
      beacon.userData = { cluster: ids };
      const scale = (PIN_PX * 2.1 * 2 * Math.tan(THREE.MathUtils.degToRad(FOV / 2))) / height;
      beacon.scale.setScalar(scale);
    }
    for (const [key, beacon] of this.beacons) {
      if (live.has(key)) continue;
      this.clusterLayer.remove(beacon);
      beacon.material.dispose();
      this.beacons.delete(key);
    }
  }

  /** A count was picked: fly in just far enough for its pins to separate. */
  private openCluster(ids: readonly string[]): void {
    const members = ids.map((id) => this.nodes.get(id)).filter((node): node is PinNode => !!node);
    if (!members.length) return;
    const xs = members.map((node) => node.to.x);
    const ys = members.map((node) => node.to.y);
    const centre = new THREE.Vector3((Math.min(...xs) + Math.max(...xs)) / 2, 0, (Math.min(...ys) + Math.max(...ys)) / 2);
    const spread = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), this.model().wall * 10);
    const now = this.current();
    void this.flyTo({ polar: Math.min(now.polar, 0.85), azimuth: now.azimuth, distance: Math.max(this.controls?.minDistance ?? 1, spread * 3.2), target: centre }, FLY_MS);
  }

  /** Room and building labels follow their spots; small or far-off rooms hide theirs, and so does one that would cover another. */
  private placeLabels(): void {
    const container = this.labelsRef().nativeElement;
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    const model = this.model();
    const point = new THREE.Vector3();
    const edge = new THREE.Vector3();
    const wanted: { element: HTMLElement; left: number; top: number; rank: number }[] = [];
    const show = (element: HTMLElement, x: number, y: number, z: number, span: number, minimum: number) => {
      point.set(x, z, y).project(this.camera);
      const visible = point.z < 1 && Math.abs(point.x) < 1.05 && Math.abs(point.y) < 1.05;
      edge.set(x + span, z, y).project(this.camera);
      const size = Math.abs(edge.x - point.x) * width;
      const [left, top] = [((point.x + 1) / 2) * width, ((1 - point.y) / 2) * height];
      element.style.transform = `translate(${left}px, ${top}px) translate(-50%, -50%)`;
      // A small room gives its name only; the count joins it closer up.
      element.classList.toggle('compact', size < COUNT_PX);
      if (!visible || size <= minimum) {
        element.style.opacity = '0';
        return;
      }
      // The chosen room first, then alerts, then those already showing (so labels don't flicker), then the biggest.
      const { classList, style } = element;
      const rank = (classList.contains('selected') ? 1e6 : 0) + (classList.contains('alert') ? 1e5 : 0) + (style.opacity === '1' ? 1e4 : 0) + size;
      wanted.push({ element, left, top, rank });
    };
    for (const element of Array.from(container.children) as HTMLElement[]) {
      const id = element.dataset['id'] ?? '';
      if (id.startsWith('b:')) {
        const building = model.site?.buildings.find((item) => item.id === id.slice(2));
        if (!building) continue;
        const { x, y, w, h } = building.outline;
        show(element, x + w / 2, y + h / 2, model.storey * Math.max(1, building.levels.length) + model.storey * 0.25, w / 2, 30);
        continue;
      }
      const room = model.floor?.rooms.find((item) => item.id === id);
      if (!room) continue;
      const xs = room.outline.map((item) => item.x);
      show(element, room.centre.x, room.centre.y, model.wallHeight * 0.05, (Math.max(...xs) - Math.min(...xs)) / 2, 24);
    }
    // Sizes are read together after every write above, so the browser lays the labels out once at most.
    const placed: { left: number; top: number; w: number; h: number }[] = [];
    const boxes = wanted.sort((a, b) => b.rank - a.rank).map(({ element, left, top }) => ({ element, left, top, w: element.offsetWidth / 2 + 2, h: element.offsetHeight / 2 + 2 }));
    for (const { element, ...box } of boxes) {
      const free = placed.every((other) => Math.abs(other.left - box.left) >= other.w + box.w || Math.abs(other.top - box.top) >= other.h + box.h);
      element.style.opacity = free ? '1' : '0';
      if (free) placed.push(box);
    }
  }

  /** Where tracked pins are on screen (for the map's pop-ups) and the zoom, when they change. */
  private report(): void {
    const out = new Map<string, Floor3dScreenPoint>();
    const point = new THREE.Vector3();
    for (const id of this.tracked()) {
      const node = this.nodes.get(id);
      if (!node) continue;
      node.head.getWorldPosition(point).project(this.camera);
      if (point.z > 1) continue;
      out.set(id, { left: ((point.x + 1) / 2) * 100, top: ((1 - point.y) / 2) * 100 });
    }
    const key = [...out].map(([id, at]) => `${id}:${at.left.toFixed(1)}:${at.top.toFixed(1)}`).join('|');
    if (key !== this.lastScreen) {
      this.lastScreen = key;
      this.zone.run(() => this.screen.emit(out));
    }
    const zoom = Math.round((this.fitDistance / Math.max(1, this.current().distance)) * 20) / 20;
    if (zoom !== this.lastZoom) {
      this.lastZoom = zoom;
      this.zone.run(() => this.zoomChange.emit(zoom));
    }
  }

  // ── Pointer ─────────────────────────────────────────────────────────────────────────────────────

  private pick(event: PointerEvent): { pin?: string; cluster?: string[]; room?: string; building?: string; inside?: boolean } {
    const canvas = this.canvasRef().nativeElement;
    const box = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((event.clientX - box.left) / box.width) * 2 - 1, -((event.clientY - box.top) / box.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const beacon = this.raycaster.intersectObjects([...this.beacons.values()], false)[0];
    if (beacon) return { cluster: beacon.object.userData['cluster'] as string[] };
    const heads = [...this.nodes.values()].filter((node) => node.head.visible).map((node) => node.head);
    const pin = this.raycaster.intersectObjects(heads, false)[0];
    if (pin) return { pin: pin.object.userData['pinId'] as string };
    const body = this.pickBody();
    if (body) return { pin: body };
    // The open building's ghost storeys hang over its floor: rays go through them to the rooms.
    const open = new Set((this.model().site?.buildings ?? []).filter((building) => building.active).map((building) => building.id));
    const shut = [...(this.site?.buildings ?? new Map<string, THREE.Object3D>())].filter(([id]) => !open.has(id)).map(([, body]) => body);
    const targets: THREE.Object3D[] = [...(this.floor?.rooms.values() ?? []), ...shut];
    const hit = this.raycaster.intersectObjects(targets, true)[0];
    if (!hit) return this.floor && this.raycaster.intersectObject(this.floor.group, true).length ? { inside: true } : {};
    let object: THREE.Object3D | null = hit.object;
    while (object) {
      if (object.userData['roomId']) return { room: object.userData['roomId'] as string };
      if (object.userData['buildingId']) return { building: object.userData['buildingId'] as string };
      object = object.parent;
    }
    return {};
  }

  /** The nearest model under the pointer, by a box a little bigger than it, so small ones are easy to hit. */
  private pickBody(): string | null {
    if (this.kit === null || this.kit === 'loading') return null;
    const { metre } = this.model();
    const box = new THREE.Box3();
    const hit = new THREE.Vector3();
    let best: { id: string; distance: number } | null = null;
    for (const { pin, body, at } of this.nodes.values()) {
      if (!body || !pin.model || body.rise < 0.5) continue;
      const unit = metre * this.boost;
      const reach = MODEL_REACH[pin.model] * unit * 0.9;
      const tall = (pin.model === 'worker' ? 1.85 : this.kit.props[pin.model].size.y) * unit * 1.1;
      box.min.set(at.x - reach, 0, at.y - reach);
      box.max.set(at.x + reach, tall, at.y + reach);
      if (!this.raycaster.ray.intersectBox(box, hit)) continue;
      const distance = hit.distanceTo(this.raycaster.ray.origin);
      if (!best || distance < best.distance) best = { id: pin.id, distance };
    }
    return best?.id ?? null;
  }

  private readonly onMove = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse' || this.grabbing()) return;
    const hit = this.pick(event);
    const pin = hit.pin ?? null;
    this.pointing.set(!!(hit.pin || hit.cluster || hit.room || hit.building));
    if (pin !== this.hoverPin) {
      const before = this.hoverPin ? this.nodes.get(this.hoverPin) : undefined;
      this.hoverPin = pin;
      if (before) this.sizeHead(before);
      const after = pin ? this.nodes.get(pin) : undefined;
      if (after) this.sizeHead(after);
      this.dirty = true;
      this.zone.run(() => this.pinHovered.emit(pin));
    }
  };

  private readonly onDown = (event: PointerEvent): void => {
    this.down = { x: event.clientX, y: event.clientY, t: performance.now() };
  };

  /** A click is a press that barely moved; anything more was an orbit or pan. */
  private readonly onUp = (event: PointerEvent): void => {
    const down = this.down;
    this.down = null;
    if (!down || event.button !== 0 || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5 || performance.now() - down.t > 600) return;
    const hit = this.pick(event);
    if (hit.cluster) {
      this.openCluster(hit.cluster);
      return;
    }
    this.zone.run(() => {
      if (hit.pin) this.pinPicked.emit(hit.pin);
      else if (hit.room) this.roomPicked.emit(hit.room);
      else if (hit.building) this.buildingPicked.emit(hit.building);
      else if (!hit.inside) this.groundPicked.emit();
    });
  };

  private readonly onLeave = (): void => {
    this.pointing.set(false);
    if (this.hoverPin) {
      const before = this.nodes.get(this.hoverPin);
      this.hoverPin = null;
      if (before) this.sizeHead(before);
      this.zone.run(() => this.pinHovered.emit(null));
    }
  };

  private readonly onContext = (event: Event): void => event.preventDefault();
}
