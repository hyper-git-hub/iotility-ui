import { AnimationCallbackEvent, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, NgZone, afterNextRender, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TsIcon } from '../icon';
import { Switch } from '@iotility/shared-ui';
import { TsFloorDeviceIcon } from './floor-device-icon';
import { TsFloorPin } from './floor-pin';
import { TsFloor3d } from './three/floor-3d';
import type { Floor3dApi, Floor3dHighlight, Floor3dModel, Floor3dPin, Floor3dScreenPoint } from './three/floor-3d.model';
import { solid } from './floor-map.icons';
import { FLOOR_DEVICE_STATES, deviceState, newlyAlarmed, worstState } from './floor-map.status';
import { FLOOR_DEVICE_TYPES, floorDeviceType, isFloorLight } from './floor-map.devices';
import { CHIP, FLOOR_MARGIN, SceneRoom, buildFloorScene, placeDevices } from './floor-map.layout';
import { FloorDeviceState, FloorMapData, FloorMapDevice, FloorMapFocus, FloorMapHighlight, FloorMapOverlay, FloorMapPalette, FloorMapSite, FloorMapSiteBuilding, FloorPoint, FloorRect } from './floor-map.model';
import { IDENTITY, Placement, fitInto, outlineCentre, outlinePath, outlinePoints, place } from './floor-map.site';
import { Projection, TILTED, mullions, planTransform, pointsAttr, prismFaces, project, projectedBounds } from './floor-map.projection';
import { MAX_ZOOM, MIN_ZOOM, Point, ViewBox, blendView, clampView, clusterPoints, focusPointView, focusView, splitView, zoomView } from './floor-map.viewport';
import { areaLabel, niceMetres, roomUse } from './floor-map.rooms';
import { PACE, TRAFFIC, TRIP_MS, Trip, Walkways } from './floor-map.trip';

/** Zoom step for the buttons; the wheel zooms smoothly by how far it turns. */
const ZOOM_STEP = 1.5;
/** Pointer travel (px) before a press becomes a pan rather than a click. */
const DRAG_SLOP = 4;
/** How long a zoom glides, and the scale bar's share of the sheet width it aims for. */
const GLIDE_MS = 320;
const SCALE_SHARE = 0.14;
/** Zoomed no further in than this, the map counts as showing the whole plan. */
const WHOLE_ZOOM = 1.05;
/** A view up to this much wider than the floor still counts as floor level (rounding, padding). */
const FLOOR_FIT_SLACK = 1.1;
/** Pins whose centres are closer than this many widths overlap on screen and merge into one count. */
const CLUSTER_OVERLAP = 0.9;
/** A split cluster's closest pins end up this many widths apart, clear of merging again. */
const SPLIT_GAP = 1.15;
/** A pin's reading shows only with this many pin widths clear on either side, so labels never collide. */
const READING_ROOM = 2.4;
/** Longest a pin's enter or leave animation may run, staggered delay included, before it is ended. */
const PIN_ANIMATION_LIMIT_MS = 900;
/** Two ripples of the alert ring, then it is removed (a little spare for a busy frame). */
const ALARM_RING_MS = 3600;
/** Three focus pulses; the found device keeps its halo and lit room a while longer. */
const FOCUS_RING_MS = 3500;
const FOCUS_HOLD_MS = 8000;
/** A cluster of mixed device types. */
const MIXED_PIN = '#7c3aed';
const ALARM_PIN = '#ef4444';
/** Frame width the device chips are sized for; a larger site plan scales them up to match. */
const CHIP_FRAME_W = 1100;
/** Chips grow this gently with zoom (a power of the view width), not one for one. */
const CHIP_GROWTH = 0.75;
/** On a narrow map pins keep their on-screen size, up to this many times their plan size. */
const NARROW_PIN_LIMIT = 2.4;
/** Room space around a site plan and inside a building footprint. */
const SITE_MARGIN = 40;
const FOOTPRINT_PAD = 0.03;
/** Storey height in 3D: site units on a site plan, else a share of the floor's longer side. */
const SITE_STOREY = 36;
const FLOOR_STOREY = 0.06;
/** Pins on the plan stand for things far smaller than themselves, so they cover ground faster than life. */
const PIN_PACE = 2.5;
/** Walls in the 3D view, in metres, on plans with a scale. */
const WALL_METRES = 4.5;
/** Walls stand this share of a storey; drawn as this many stacked outlines. */
const WALL_SHARE = 0.55;
const WALL_LAYERS = 8;
/** The shown floor's slab, as a share of a storey. */
const SLAB_SHARE = 0.14;
const BOUNDARY_LAYERS = 4;
/** Window spacing along a facade, in storeys. */
const MULLION_SPACING = 2;

export type FloorMapMode = '2d' | '3d';

let nextMapId = 0;

/**
 * Blueprint-style floor map. It knows nothing about the page or its store: give it any
 * `FloorMapData` and it draws the walls, doors, windows, furniture and devices. Rooms can be
 * selected, device types filtered, and switchable devices turned on and off in place.
 *
 * Given a `site` too (a campus, a compound), it draws the grounds and every building around the
 * floor, which sits inside its building's footprint. Picking a building zooms to it; zoomed out to
 * the whole site, each building's devices collapse into one marker.
 */
@Component({
  selector: 'ts-floor-map',
  imports: [NgTemplateOutlet, TsFloorDeviceIcon, TsFloorPin, TsFloor3d, TsIcon, Switch],
  templateUrl: './floor-map.html',
  styleUrl: './floor-map.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class.fullscreen]': 'fullscreen()',
    '[class.glide]': 'glide()',
    '[class.highlighting]': '!!highlight()',
    '[attr.data-palette]': 'palette()',
    '(document:fullscreenchange)': 'syncFullscreen()',
    '(document:keydown.escape)': 'closeDevice()',
    '(document:pointerdown)': 'dismiss($event)',
  },
})
export class TsFloorMap {
  readonly data = input.required<FloorMapData>();
  /**
   * Live devices, when they change more often than the plan (tracked tags): the plan in `data` is then
   * laid out once and only the pins move. Null uses `data.devices`.
   */
  readonly devices = input<readonly FloorMapDevice[] | null>(null);
  /** Live readings to tint each room with, by room id. */
  readonly overlays = input<Readonly<Record<string, FloorMapOverlay>>>({});
  readonly selectedRoomId = input<string | null>(null);
  /** The room the 3D view turns round, when it isn't the selected room (a map that only highlights its pick). */
  readonly pivotRoomId = input<string | null>(null);
  readonly canControl = input(true);
  readonly toolbar = input(true);
  /** Open zoomed in on the active building rather than the whole site, for small previews. */
  readonly startFocused = input(false);
  readonly roomSelected = output<string>();
  readonly deviceToggled = output<{ readonly id: string; readonly on: boolean }>();
  /** When set, a device's pop-up offers this action (e.g. "Asset details") and emits deviceOpened. */
  readonly deviceAction = input<string | null>(null);
  readonly deviceOpened = output<string>();
  readonly deviceLevelChanged = output<{ readonly id: string; readonly level: number }>();
  readonly deviceSetpointChanged = output<{ readonly id: string; readonly setpoint: number }>();
  /** The site plan around the floor; null draws the floor alone. */
  readonly site = input<FloorMapSite | null>(null);
  readonly buildingSelected = output<string>();
  /** Open ground on a site was clicked while a building was open: show the whole site. */
  readonly siteCleared = output<void>();
  /** Plan from above, or tilted with height: walls stand up and buildings rise floor by floor. */
  readonly mode = model<FloorMapMode>('2d');
  /** A pin whose device moved travels to its new spot, round walls and furniture (live tracking). */
  readonly glide = input(false);
  /** The longest a move may take, in ms: shorter for a replay, where time runs faster. */
  readonly tripMs = input(TRIP_MS);
  /**
   * 'type' colours each pin by its device type (the default). 'status' keeps normal pins calm and
   * marks only exceptions (idle, position uncertain, not seen, alert), each with its own shape.
   */
  readonly palette = input<FloorMapPalette>('type');
  /** Fly to a device or room and pulse it. Waits until the target is drawn; a new `seq` asks again. */
  readonly focus = input<FloorMapFocus | null>(null);
  /** Rooms and devices to isolate; the rest of the map greys out (see `FloorMapHighlight`). */
  readonly highlight = input<FloorMapHighlight | null>(null);
  protected readonly litRooms = computed(() => new Set(this.highlight()?.rooms ?? []));
  /** The devices kept in colour: the ones named, or with none named, every device in a lit room. */
  protected readonly litDevices = computed(() => {
    const highlight = this.highlight();
    if (!highlight) return new Set<string>();
    if (highlight.devices.length) return new Set(highlight.devices);
    const rooms = this.litRooms();
    return new Set((this.devices() ?? this.data().devices ?? []).filter((device) => device.roomId && rooms.has(device.roomId)).map((device) => device.id));
  });
  protected litCluster(items: readonly { readonly device: FloorMapDevice }[]): boolean {
    const lit = this.litDevices();
    return items.some((item) => lit.has(item.device.id));
  }
  /** Devices picked by name, as opposed to lit because their room is: only these get a ring. */
  protected readonly pickedDevices = computed(() => new Set(this.highlight()?.devices ?? []));
  protected readonly highlight3d = computed<Floor3dHighlight | null>(() => (this.highlight() ? { rooms: [...this.litRooms()], pins: [...this.litDevices()], marks: [...this.pickedDevices()] } : null));
  /** Accuracy halos (devices with `accuracy`): only on the device in hand, or round every lone pin. */
  readonly halos = input<'focus' | 'all'>('focus');
  /** Storeys of the floor's own building, ground first, when there is no site to give them. */

  /** Ids inside the SVG must be unique per map on the page. */
  protected readonly uid = `ts-map-${nextMapId++}`;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly ngZone = inject(NgZone);

  protected readonly chip = CHIP;
  protected readonly mixedPin = MIXED_PIN;
  protected readonly alarmPin = ALARM_PIN;
  protected readonly fullscreen = signal(false);
  protected readonly canFullscreen = document.fullscreenEnabled;
  protected readonly hidden = signal<ReadonlySet<string>>(new Set());
  protected readonly openDeviceId = signal<string | null>(null);
  protected readonly hoverDeviceId = signal<string | null>(null);
  protected readonly hoverRoom = signal<SceneRoom | null>(null);
  protected readonly roomUse = roomUse;

  /** Every device on the floor, from `devices` or else the plan. */
  private readonly deviceList = computed(() => this.devices() ?? this.data().devices ?? []);
  /** Devices the layout places itself (no position): the only ones whose change reshapes a room. */
  private readonly looseDevices = computed(() => this.deviceList().filter((device) => !device.position), { equal: sameLayout });
  protected readonly scene = computed(() => buildFloorScene({ ...this.data(), devices: this.looseDevices() }));
  /** Each device's spot on the floor; positioned devices move without the scene being rebuilt. */
  private readonly places = computed(() => placeDevices(this.scene(), this.deviceList()));
  private readonly floorId = computed(() => this.data().id);
  protected readonly keys = computed(() => [`${this.floorId()}:${this.mode()}`]);
  /** The drawn (SVG) 3D projection: only when WebGL isn't there for the real one. */
  protected readonly projection = computed<Projection | null>(() => (this.mode() === '3d' && this.webglFailed() ? TILTED : null));
  protected readonly frame = computed<ViewBox>(() => {
    const site = this.site();
    const view = this.projection();
    if (site) {
      const tallest = Math.max(1, ...site.buildings.map((building) => building.levels?.length ?? 1)) * this.storey();
      return grow(projectedBounds(view, site.extent, 0, view ? tallest : 0), SITE_MARGIN);
    }
    if (view) return grow(projectedBounds(view, this.planBounds(), 0, this.wallHeight()), FLOOR_MARGIN);
    const { width, height } = this.scene();
    return { x: -FLOOR_MARGIN, y: -FLOOR_MARGIN, w: width + FLOOR_MARGIN * 2, h: height + FLOOR_MARGIN * 2 };
  });

  // ── 3D ─────────────────────────────────────────────────────────────────────────────────────────

  /**
   * The rooms' bounds in drawing units (the source plan is rescaled to fit, so its own units would
   * frame the wrong area): the 3D slab and frame when there is no site.
   */
  private readonly planBounds = computed<FloorRect>(() => {
    const rooms = this.scene().rooms;
    if (!rooms.length) return { x: 0, y: 0, w: this.scene().width, h: this.scene().height };
    const x = Math.min(...rooms.map((room) => room.bounds.x));
    const y = Math.min(...rooms.map((room) => room.bounds.y));
    const right = Math.max(...rooms.map((room) => room.bounds.x + room.bounds.w));
    const bottom = Math.max(...rooms.map((room) => room.bounds.y + room.bounds.h));
    return { x, y, w: right - x, h: bottom - y };
  });
  protected readonly storey = computed(() => (this.site() ? SITE_STOREY : Math.max(this.scene().width, this.scene().height) * FLOOR_STOREY));
  private readonly wallHeight = computed(() => this.storey() * WALL_SHARE);
  /** The footprint the shown floor's building stands on, in sheet units. */
  private readonly footprint = computed<readonly FloorPoint[]>(() => {
    const building = this.activeBuilding();
    return outlinePoints(building ? building.outline : this.planBounds());
  });

  private readonly placementTransform = computed(() => {
    const { x, y, k } = this.placement();
    return this.activeBuilding() ? `translate(${x} ${y}) scale(${k})` : '';
  });
  protected readonly groundTransform = computed(() => {
    const view = this.projection();
    return view ? planTransform(view) : null;
  });
  /** One transform per wall layer, bottom up; the last is the wall tops. */
  protected readonly wallLayers = computed(() => {
    const view = this.projection();
    if (!view || !this.showFloor()) return [];
    return Array.from({ length: WALL_LAYERS }, (_, index) => `${planTransform(view, (this.wallHeight() * (index + 1)) / WALL_LAYERS)} ${this.placementTransform()}`);
  });
  protected readonly boundaryLayers = computed(() => {
    const view = this.projection();
    if (!view) return [];
    return Array.from({ length: BOUNDARY_LAYERS }, (_, index) => planTransform(view, (this.storey() * 0.4 * (index + 1)) / BOUNDARY_LAYERS));
  });

  /** The shown floor as a slab standing on the ground; the other storeys are picked from the floor list. */
  protected readonly stack = computed(() => {
    const view = this.projection();
    if (!view || !this.showFloor()) return null;
    const outline = this.footprint();
    return { slab: prismFaces(view, outline, -this.storey() * SLAB_SHARE, 0), deck: pointsAttr(view, outline, 0) };
  });

  /** Every other building on the site as a block, one coloured band per storey, back to front. */
  protected readonly blocks = computed(() => {
    const view = this.projection();
    const site = this.site();
    if (!view || !site) return { behind: [], front: [] };
    const storey = this.storey();
    const depthOf = (building: FloorMapSiteBuilding) => project(view, outlineCentre(building.outline)).y;
    const active = this.activeBuilding();
    const activeDepth = active ? depthOf(active) : -Infinity;
    const blocks = site.buildings
      .filter((building) => building.id !== site.activeBuildingId)
      .map((building) => {
        const outline = outlinePoints(building.outline);
        const levels = building.levels?.length ? building.levels : null;
        const height = (levels?.length ?? 1) * storey;
        return {
          building,
          depth: depthOf(building),
          label: this.buildingLabel(building),
          bands: (levels ?? [null]).map((level, index) => ({ level, faces: prismFaces(view, outline, index * storey, (index + 1) * storey) })),
          mullions: mullions(view, outline, 0, height, storey * MULLION_SPACING),
          roof: pointsAttr(view, outline, height),
          pin: project(view, outlineCentre(building.outline), height),
        };
      })
      .sort((a, b) => a.depth - b.depth);
    return { behind: blocks.filter((block) => block.depth <= activeDepth), front: blocks.filter((block) => block.depth > activeDepth) };
  });

  /** Pins go over every block, so a near building never hides a far one's name. */
  protected readonly allBlocks = computed(() => [...this.blocks().behind, ...this.blocks().front]);

  /** Where the active building's name tag sits in 3D: its front-left corner at the shown floor. */
  protected readonly tag3d = computed(() => {
    const view = this.projection();
    const building = this.activeBuilding();
    return view && building ? project(view, { x: building.outline.x, y: building.outline.y + building.outline.h }, this.wallHeight()) : null;
  });

  /** Leaving 3D, the camera first swoops back up to the plan, so the switch reads as one move. */
  protected toggleMode(): void {
    if (this.use3d() && this.three) {
      if (this.leaving) return;
      this.leaving = true;
      this.closeDevice();
      void this.three.leave().then(() => {
        this.leaving = false;
        this.three = null;
        this.mode.set('2d');
      });
      return;
    }
    this.three = null;
    this.mode.set(this.mode() === '3d' ? '2d' : '3d');
  }

  // ── 3D (three.js) ──────────────────────────────────────────────────────────────────────────────

  /** WebGL isn't available here: 3D falls back to the drawn projection. */
  protected readonly webglFailed = signal(false);
  /** The real 3D view (three.js) is showing instead of the plan. */
  protected readonly use3d = computed(() => this.mode() === '3d' && !this.webglFailed());
  /** What the floor map asks of the 3D view; set when it is ready, dropped when it closes. */
  protected three: Floor3dApi | null = null;
  private leaving = false;
  protected readonly zoom3d = signal(1);
  /** Where the 3D view has the open and hovered pins on screen, for their pop-ups. */
  protected readonly screen3d = signal<ReadonlyMap<string, Floor3dScreenPoint>>(new Map());
  protected readonly tracked3d = computed(() => [this.openDeviceId(), this.hoverDeviceId()].filter((id): id is string => !!id));
  protected readonly active3d = computed(() => this.openDeviceId() ?? this.hoverDeviceId() ?? this.focusedId());
  /** The zoom the toolbar shows: the camera's in 3D, the plan's in 2D. */
  protected readonly zoomNow = computed(() => (this.use3d() ? this.zoom3d() : this.zoom()));
  protected readonly zoomText = computed(() => (this.use3d() ? `${Math.round(this.zoom3d() * 100)}%` : this.zoomLabel()));

  /**
   * The floor (and site) for the 3D view, from the same scene the plan draws, in sheet units: the
   * rooms, openings and furniture laid out once, the live tints from the overlays.
   */
  protected readonly model3d = computed<Floor3dModel | null>(() => {
    if (!this.use3d()) return null;
    const scene = this.scene();
    const site = this.site();
    const placement = this.placement();
    const at = (point: FloorPoint) => place(placement, point);
    const overlays = this.overlays();
    const plan = this.planBounds();
    const pad = Math.max(plan.w, plan.h) * 0.025;
    const padded = { x: plan.x - pad, y: plan.y - pad, w: plan.w + pad * 2, h: plan.h + pad * 2 };
    const building = this.activeBuilding();
    // A surveyed plan gives its walls a real height, so a big hall is seen into rather than over a rim.
    const metric = !!this.data().unitsPerMetre;
    const metre = (metric ? scene.scale * this.data().unitsPerMetre! : Math.max(plan.w, plan.h) / 60) * placement.k;
    const floor =
      this.showFloor() && scene.rooms.length
        ? {
            key: `${this.data().id}:${scene.rooms.length}:${scene.width}x${scene.height}:${placement.x}:${placement.y}:${placement.k}`,
            slab: building ? outlinePoints(building.outline) : outlinePoints(padded),
            rooms: scene.rooms.map((room) => {
              const overlay = overlays[room.id];
              return {
                id: room.id,
                name: room.name,
                outline: room.outline.map(at),
                centre: at({ x: room.bounds.x + room.bounds.w / 2, y: room.bounds.y + room.bounds.h / 2 }),
                tint: overlay && !overlay.unavailable ? { color: overlay.fill, strength: overlay.strength } : null,
                alert: !!overlay?.alert,
                restricted: !!overlay?.restricted,
                lane: room.kind === 'corridor' && metric,
                value: overlay?.value ?? '',
              };
            }),
            openings: scene.openings.map((opening) => ({ kind: opening.kind, from: at(opening.from), to: at(opening.to), into: opening.into })),
            furniture: scene.furniture
              .filter((piece) => piece.kind !== 'rug')
              .map((piece) => ({ kind: piece.kind, ...at(piece), w: piece.w * placement.k, h: piece.h * placement.k })),
          }
        : null;
    const siteModel = site
      ? {
          key: `${site.id}:${site.activeBuildingId ?? ''}`,
          extent: site.extent,
          boundary: site.boundary,
          areas: (site.areas ?? []).map((area) => ({ kind: area.kind, outline: outlinePoints(area.outline) })),
          buildings: site.buildings.map((item) => ({
            id: item.id,
            name: item.name,
            code: item.code,
            outline: item.outline,
            levels: (item.levels ?? []).map((level) => level.tone),
            active: item.id === site.activeBuildingId,
            alerts: item.alerts ?? 0,
          })),
          gates: site.gates ?? [],
        }
      : null;
    const focusOn = building ? { x: building.outline.x - building.outline.w * 0.04, y: building.outline.y - building.outline.h * 0.04, w: building.outline.w * 1.08, h: building.outline.h * 1.08 } : null;
    return {
      bounds: site ? (focusOn ?? site.extent) : padded,
      storey: this.storey(),
      // Taller than the drawn 3D: real walls cast shadows and give the floor depth.
      wallHeight: Math.min(this.storey() * 0.85, metric ? WALL_METRES * metre : Infinity),
      wall: 6 * placement.k,
      metre,
      floor,
      site: siteModel,
    };
  });

  /** Every placed device as a 3D pin, in sheet units, wearing the same colours and states as in 2D. */
  protected readonly pins3d = computed<Floor3dPin[]>(() => {
    if (!this.use3d()) return [];
    const palette = this.palette();
    const scale = this.scene().scale * this.placement().k;
    return this.placed().map(({ device, at, outdoor }) => {
      const type = floorDeviceType(device.type);
      return {
        id: device.id,
        name: device.name,
        x: at.x,
        y: at.y,
        state: deviceState(device),
        color: palette === 'status' ? '' : this.pinColor(device),
        icon: device.icon ? solid(device.icon) : type.icon,
        model: device.model ?? null,
        palette,
        alarm: !!device.alarm,
        ghost: device.live === false,
        accuracy: device.accuracy && device.live !== false ? device.accuracy * scale : null,
        outdoor,
      };
    });
  });

  protected pickRoom3d(id: string): void {
    const room = this.scene().rooms.find((item) => item.id === id);
    if (room) this.chooseRoom(room);
  }

  protected pickBuilding3d(id: string): void {
    const building = this.site()?.buildings.find((item) => item.id === id);
    if (building) this.selectBuilding(building);
  }

  /** Open ground in 3D: closes a pop-up; on a site with a building open, shows the whole site. */
  protected pickGround3d(): void {
    this.closeDevice();
    if (this.site()?.activeBuildingId) this.siteCleared.emit();
  }

  /** A point on the shown floor (sheet units) as it lands on screen. */
  private toScreen(point: FloorPoint, lift = 0): FloorPoint {
    return project(this.projection(), point, lift);
  }

  // ── Site plan ──────────────────────────────────────────────────────────────────────────────────

  protected readonly activeBuilding = computed(() => {
    const site = this.site();
    return site?.buildings.find((building) => building.id === site.activeBuildingId) ?? null;
  });
  /** Where the floor drawing sits on the site: inside the active building's footprint. */
  protected readonly placement = computed<Placement>(() => {
    const building = this.activeBuilding();
    if (!building) return IDENTITY;
    const { width, height } = this.scene();
    return fitInto(width, height, building.outline, Math.min(building.outline.w, building.outline.h) * FOOTPRINT_PAD);
  });
  protected readonly floorTransform = computed(() => {
    const view = this.projection();
    const placed = this.placementTransform();
    if (view) return `${planTransform(view)} ${placed}`;
    return placed || null;
  });
  protected readonly siteShapes = computed(() => {
    const site = this.site();
    if (!site) return null;
    return {
      boundary: outlinePath(site.boundary),
      areas: (site.areas ?? []).map((area) => ({ ...area, path: outlinePath(area.outline), centre: outlineCentre(area.outline) })),
      buildings: site.buildings.map((building) => ({
        building,
        active: building.id === site.activeBuildingId,
        path: outlinePath(building.outline),
        centre: outlineCentre(building.outline),
        label: this.buildingLabel(building),
      })),
    };
  });
  /** The active building on screen, with a little room round it: what focusing on it frames. */
  private readonly buildingBox = computed<FloorRect | null>(() => {
    const building = this.activeBuilding();
    if (!building) return null;
    const { x, y, w, h } = projectedBounds(this.projection(), building.outline, 0, this.wallHeight());
    const pad = Math.max(w, h) * 0.04;
    return { x: x - pad, y: y - pad, w: w + pad * 2, h: h + pad * 2 };
  });
  /** Showing the floor at its own size or closer. */
  private readonly atFloor = computed(() => {
    const frame = this.frame();
    const box = this.buildingBox();
    const floorWidth = box ? Math.max(box.w, (box.h * frame.w) / frame.h) : frame.w;
    return this.view().w <= floorWidth * FLOOR_FIT_SLACK;
  });
  /** A floor is drawn unless a site is shown whole, with no building open. */
  protected readonly showFloor = computed(() => !this.site() || !!this.activeBuilding());
  /** Zoomed out past the active building: its floor detail is too small to read. */
  protected readonly far = computed(() => {
    const building = this.activeBuilding();
    return !!building && this.view().w > building.outline.w * 2.2;
  });

  /** The visible part of the floor; null shows the whole floor. */
  private readonly zoomed = signal<ViewBox | null>(null);
  protected readonly view = computed(() => this.zoomed() ?? this.frame());
  protected readonly zoom = computed(() => this.frame().w / this.view().w);
  protected readonly maxZoom = MAX_ZOOM;
  protected readonly minZoom = MIN_ZOOM;
  /** Exactly the whole floor (or site): nothing to reset. */
  protected readonly whole = computed(() => this.zoomed() === null);
  protected readonly zoomStep = ZOOM_STEP;
  protected readonly zoomLabel = computed(() => `${Math.round(this.zoom() * 100)}%`);
  /**
   * Device chips (and site labels) grow a little as you zoom in, but much less than the plan, so they
   * spread apart. Worked out in the floor's own units, so a building zoomed to on a site looks
   * like the same floor on its own.
   */
  protected readonly chipScale = computed(() => {
    const { k } = this.placement();
    return Math.pow(this.view().w / k / CHIP_FRAME_W, CHIP_GROWTH) * k;
  });
  /** The sheet's width on screen; pins are sized for a map CHIP_FRAME_W pixels wide. */
  private readonly sheetWidth = signal(CHIP_FRAME_W);
  /** Device pins keep one size on screen, so a phone's pins stay as big as a desktop's. */
  protected readonly pinScale = computed(() => this.chipScale() * Math.min(NARROW_PIN_LIMIT, Math.max(1, CHIP_FRAME_W / this.sheetWidth())));
  protected readonly panning = signal(false);
  private readonly pointers = new Map<number, Point>();
  private gesture: { start: Point; view: ViewBox; spread: number; moved: boolean } | null = null;
  private swallowClick = false;

  /** One filter per device type on this floor, in registry order. */
  protected readonly filters = computed(() => {
    const counts = new Map<string, number>();
    for (const device of [...this.deviceList(), ...(this.site()?.devices ?? [])]) counts.set(device.type, (counts.get(device.type) ?? 0) + 1);
    const order = Object.keys(FLOOR_DEVICE_TYPES);
    const rank = (type: string) => (order.includes(type) ? order.indexOf(type) : order.length);
    return [...counts].map(([type, count]) => ({ type, count, label: floorDeviceType(type).label })).sort((a, b) => rank(a.type) - rank(b.type));
  });

  /** The floor's devices, placed in their rooms. */
  private readonly indoorDevices = computed(() => {
    const hidden = this.hidden();
    const places = this.places();
    return (this.showFloor() ? this.deviceList() : []).flatMap((device) => {
      const spot = places.get(device.id);
      // `place` is in floor units (glows are drawn with the floor); `at` is on the sheet.
      if (!spot || hidden.has(device.type)) return [];
      const at = place(this.placement(), spot);
      // `screen` is where its chip stands: the same point in 2D, lifted off the tilted floor in 3D.
      return [{ device, place: spot, at, screen: this.toScreen(at, this.projection() ? this.wallHeight() * 0.3 : 0), outdoor: false }];
    });
  });
  /** Devices on the grounds stand where they are installed, in site units, at ground level. */
  private readonly outdoorDevices = computed(() => {
    const hidden = this.hidden();
    return (this.site()?.devices ?? []).flatMap((device) =>
      device.position && !hidden.has(device.type) ? [{ device, at: device.position, screen: this.toScreen(device.position), outdoor: true }] : [],
    );
  });
  protected readonly placed = computed(() => [...this.indoorDevices(), ...this.outdoorDevices()]);
  /** Map-style markers: pins that would overlap on screen merge into one count, at any zoom, indoors or out. */
  protected readonly clusters = computed(() => {
    const pin = CHIP * this.pinScale();
    const travelling = this.travelling();
    // A pin on its way, or one picked in the highlight, stands alone: it never hides inside a count.
    const picked = this.pickedDevices();
    const alone = (id: string) => travelling.has(id) || picked.has(id);
    const points = this.placed().map((entry) => ({ item: entry, x: entry.screen.x, y: entry.screen.y }));
    const clusters = [
      ...clusterPoints(points.filter(({ item }) => !alone(item.device.id)), pin * CLUSTER_OVERLAP, (entry) => entry.device.id),
      ...points.filter(({ item }) => alone(item.device.id)).map(({ item, x, y }) => ({ id: item.device.id, x, y, items: [item] })),
    ];
    this.rememberCounts(clusters);
    const crowded = (cluster: { x: number; y: number }) =>
      clusters.some((other) => other !== cluster && Math.abs(other.x - cluster.x) < pin * READING_ROOM && Math.abs(other.y - cluster.y) < pin * 1.6);
    const status = this.palette() === 'status';
    // Always in the order of their keys, so the template's loop adds and removes pins but never moves
    // one: Angular loses the place of an element with a leave animation when its loop reorders it.
    // Counts ("c:") sort before lone pins ("d:"), so a pin on its way passes over them.
    const keyed = clusters.map((cluster) => ({ cluster, key: this.pinKey(cluster) })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    return keyed.map(({ cluster }) => {
      const state = worstState(cluster.items.map(({ device }) => deviceState(device)));
      const worst = status && state !== 'normal' ? `, ${FLOOR_DEVICE_STATES[state].label.toLowerCase()}` : '';
      return {
        ...cluster,
        state,
        alarm: cluster.items.some(({ device }) => device.alarm),
        offline: cluster.items.some(({ device }) => !device.online),
        color: this.clusterColor(cluster.items.map(({ device }) => device)),
        reading: this.zoom() >= 1.5 && !crowded(cluster),
        label: `${cluster.items.length} devices${worst}: ${cluster.items.map(({ device }) => device.name).join(', ')}`,
      };
    });
  });

  /** Where each clustered device's count stood on the last draw, and the counts the latest split came from. */
  private countOf = new Map<string, Point>();
  private splitFrom = new Map<string, Point>();
  private rememberCounts(clusters: readonly { x: number; y: number; items: readonly { device: FloorMapDevice }[] }[]): void {
    const counts = new Map<string, Point>();
    for (const cluster of clusters) {
      if (cluster.items.length > 1) for (const { device } of cluster.items) counts.set(device.id, { x: cluster.x, y: cluster.y });
    }
    const split = new Map<string, Point>();
    for (const cluster of clusters) {
      const id = cluster.items.length === 1 ? cluster.items[0].device.id : null;
      const came = id ? this.countOf.get(id) : undefined;
      if (id && came) split.set(id, came);
    }
    this.countOf = counts;
    this.splitFrom = split;
  }

  /** A pin that left a count glides out of it; any other pin pops in as before. */
  protected pinEnter(event: AnimationCallbackEvent, deviceId: string): void {
    // One setting off starts where the count is, not where it is going.
    const from = this.travelling().has(deviceId) ? undefined : this.splitFrom.get(deviceId);
    const at = this.placed().find((entry) => entry.device.id === deviceId)?.screen;
    if (from && at) this.glidePin(event, from, at, 'device-split');
    else this.animatePin(event, 'device-in');
  }

  protected countLeave(event: AnimationCallbackEvent): void {
    freeze(event.target);
    this.animatePin(event, 'device-out');
  }

  /** A pin joining a count glides into it; any other pin shrinks away as before. */
  protected pinLeave(event: AnimationCallbackEvent, deviceId: string): void {
    const into = this.clusters().find((cluster) => cluster.items.length > 1 && cluster.items.some(({ device }) => device.id === deviceId));
    // Where the pin is on screen right now: mid-glide it hasn't reached its new spot yet.
    const at = freeze(event.target) ?? this.placed().find((entry) => entry.device.id === deviceId)?.screen;
    if (into && at) this.glidePin(event, into, at, 'device-merge');
    else this.animatePin(event, 'device-out');
  }

  /**
   * What a pin's element is tracked by. Gliding, a count keeps its element while devices join or
   * leave it (keyed by its first device), so it slides to its new centre instead of popping out and in.
   */
  protected pinKey(cluster: { readonly id: string; readonly items: readonly { readonly device: FloorMapDevice }[] }): string {
    if (!this.glide()) return cluster.id;
    if (cluster.items.length === 1) return `d:${cluster.items[0].device.id}`;
    return `c:${cluster.items.reduce((first, { device }) => (device.id < first ? device.id : first), cluster.items[0].device.id)}`;
  }

  /** The loop's element only places the pin (an SVG transform a CSS animation would override), so the pin inside it animates. */
  private pinIn(event: AnimationCallbackEvent): SVGElement {
    return (event.target.firstElementChild ?? event.target) as SVGElement;
  }

  /** The offset is in the pin's own units: sheet units divided by the scale its group is drawn at. */
  private glidePin(event: AnimationCallbackEvent, count: Point, at: Point, name: string): void {
    const pin = this.pinIn(event);
    const scale = this.pinScale();
    pin.style.setProperty('--gx', `${(count.x - at.x) / scale}px`);
    pin.style.setProperty('--gy', `${(count.y - at.y) / scale}px`);
    this.animatePin(event, name);
  }

  private animatePin(event: AnimationCallbackEvent, name: string): void {
    const pin = this.pinIn(event);
    pin.classList.add(name);
    let done = false;
    const finish = (end?: Event) => {
      if (done || (end && end.target !== pin)) return;
      done = true;
      clearTimeout(timer);
      pin.removeEventListener('animationend', finish);
      pin.classList.remove(name);
      event.animationComplete();
    };
    // Fallback when the animation never runs (a hidden tab, or a pin removed with its whole map).
    const timer = setTimeout(finish, PIN_ANIMATION_LIMIT_MS);
    pin.addEventListener('animationend', finish);
  }

  /** Lit lamps on the floor; their glow is drawn with the floor, so lights outdoors are left out. */
  protected readonly lit = computed(() => this.indoorDevices().filter(({ device }) => isFloorLight(device.type) && device.on && device.online));

  protected readonly openDevice = computed(() => this.deviceCard(this.openDeviceId()));
  /** A read-only preview of the pin under the mouse; clicking it still opens the full pop-up. */
  protected readonly peekDevice = computed(() => {
    const id = this.hoverDeviceId();
    return id && id !== this.openDeviceId() ? this.deviceCard(id) : null;
  });

  protected hoverDevice(id: string | null, event: PointerEvent): void {
    if (event.pointerType === 'mouse') this.hoverDeviceId.set(id);
  }

  /** Where a device's card sits on screen, or null when the device is out of view. */
  private deviceCard(id: string | null) {
    const entry = id ? this.placed().find(({ device }) => device.id === id) : undefined;
    if (!entry) return null;
    const view = this.view();
    const spot = this.use3d() ? this.screen3d().get(entry.device.id) : undefined;
    if (this.use3d() && !spot) return null;
    const carried = this.carried().get(entry.device.id);
    const at = carried ? this.toScreen(place(this.placement(), carried)) : entry.screen;
    const left = spot ? spot.left : ((at.x - view.x) / view.w) * 100;
    const top = spot ? spot.top : ((at.y - view.y) / view.h) * 100;
    if (left < 0 || left > 100 || top < 0 || top > 100) return null;
    return {
      device: entry.device,
      room: this.data().rooms.find((room) => room.id === entry.device.roomId) ?? null,
      left,
      top,
      align: left < 18 ? 'start' : left > 82 ? 'end' : 'middle',
      below: top < 45,
    };
  }

  protected readonly selectedRoom = computed(() => this.scene().rooms.find((room) => room.id === this.selectedRoomId()) ?? null);

  /** A room's centre on screen, wherever the floor is drawn. */
  private roomCentre(room: SceneRoom): Point {
    const { x, y, w, h } = room.bounds;
    return this.toScreen(place(this.placement(), { x: x + w / 2, y: y + h / 2 }));
  }

  private roomArea(room: SceneRoom): string | null {
    return areaLabel(room.area, this.data().unitsPerMetre);
  }

  /** The name tag over the room under the pointer. */
  protected readonly tip = computed(() => {
    const room = this.hoverRoom();
    if (!room || this.openDeviceId() || this.hoverDeviceId() || this.far()) return null;
    const view = this.view();
    const { x, y, w } = room.bounds;
    const at = this.toScreen(place(this.placement(), { x: x + w / 2, y }));
    return { name: room.name, area: this.roomArea(room), left: ((at.x - view.x) / view.w) * 100, top: ((at.y - view.y) / view.h) * 100 };
  });

  /** A round length of floor and its share of the sheet width, when the plan has a scale. */
  protected readonly scaleBar = computed(() => {
    const unitsPerMetre = this.data().unitsPerMetre;
    if (!unitsPerMetre || !this.showFloor() || this.use3d()) return null;
    const perMetre = this.scene().scale * unitsPerMetre * this.placement().k;
    const metres = niceMetres((this.view().w * SCALE_SHARE) / perMetre);
    return { label: `${metres} m`, width: ((metres * perMetre) / this.view().w) * 100 };
  });

  constructor() {
    // Capture phase, so a press that panned is stopped before any room or device handler sees it.
    const host = this.host.nativeElement;
    const swallow = (event: Event) => this.captureClick(event);
    host.addEventListener('click', swallow, true);
    // The host is as wide as the sheet except in full screen, where the sheet is fitted to the height.
    const resize = new ResizeObserver(() => {
      const width = host.querySelector('.sheet')?.clientWidth || host.clientWidth;
      if (width) this.sheetWidth.set(width);
    });
    resize.observe(host);
    inject(DestroyRef).onDestroy(() => {
      resize.disconnect();
      host.removeEventListener('click', swallow, true);
      cancelAnimationFrame(this.viewGlide);
      cancelAnimationFrame(this.carrying);
      clearTimeout(this.focusTimer);
    });
    effect(() => {
      const places = this.places();
      const live = this.glide() && this.showFloor() && !this.use3d() && !this.projection();
      untracked(() => this.setOff(places, live));
    });
    effect(() => {
      const travelling = this.travelling();
      const inHand = [this.hoverDeviceId(), this.openDeviceId(), this.focusedId(), ...this.rings().map((ring) => ring.id)];
      const ids = [...new Set(inHand)].filter((id): id is string => !!id && travelling.has(id));
      untracked(() => this.carry(ids));
    });
    effect(() => {
      this.floorId();
      untracked(() => {
        this.openDeviceId.set(null);
        this.hoverRoom.set(null);
        // On a site plan the view stays where it is: changing floor keeps you on the building.
        if (!this.site()) this.zoomed.set(null);
      });
    });
    // A focus request is applied once its target is drawn (a floor change or late data may come first);
    // until then it waits. After that only a new `seq` brings it back, so ticks don't re-run it.
    effect(() => {
      const request = this.focus();
      if (!request || request.seq === this.focusHandled) return;
      if (untracked(() => this.applyFocus(request))) this.focusHandled = request.seq;
      else {
        // Not drawn yet: wait for the devices or the floor to change and try again.
        this.placed();
        this.scene();
      }
    });
    // A device that newly goes into alarm ripples twice (status palette). The first look at a floor is
    // the baseline: nothing ripples on page load or when the floor changes.
    let alarmBase: { readonly floor: string; readonly ids: ReadonlySet<string> } | null = null;
    effect(() => {
      const ids = this.alarmed();
      const floor = `${this.floorId()}:${this.palette()}`;
      untracked(() => {
        const before = alarmBase?.floor === floor ? alarmBase.ids : null;
        alarmBase = { floor, ids };
        if (this.palette() !== 'status') return;
        for (const id of newlyAlarmed(before, ids)) this.addRing(id, 'alarm', ALARM_RING_MS);
      });
    });
    // A new site, or the site shown whole, opens on its whole plan; another building on it is flown to.
    let shownSite: string | null | undefined;
    let shownBuilding: string | null = null;
    effect(() => {
      const siteId = this.site()?.id ?? null;
      const buildingId = this.activeBuilding()?.id ?? null;
      const sameSite = siteId === shownSite;
      const moved = buildingId !== shownBuilding;
      const first = shownSite === undefined;
      shownSite = siteId;
      shownBuilding = buildingId;
      untracked(() => {
        if ((first || !sameSite) && buildingId && this.startFocused()) {
          this.closeDevice();
          this.focusBuilding(false);
        } else if (first) {
          return;
        } else if (!sameSite || (moved && !buildingId)) {
          this.closeDevice();
          this.setView(null, sameSite);
        } else if (moved) this.focusBuilding();
      });
    });
    // The view box lives in screen space, which a mode change redraws. The whole map stays whole;
    // a view zoomed in on a site starts again from its building.
    let mode: FloorMapMode | null = null;
    let wasWhole = true;
    effect(() => {
      const next = this.mode();
      const first = mode === null;
      mode = next;
      if (first) return;
      untracked(() => {
        this.closeDevice();
        if (!wasWhole && this.activeBuilding()) this.focusBuilding(false);
        else this.setView(null);
      });
    });
    // Read before the mode effect redraws the view, so a toggle knows what was on screen.
    effect(() => {
      wasWhole = this.zoom() <= WHOLE_ZOOM;
    });
  }

  protected focusBuilding(glide = true): void {
    const box = this.buildingBox();
    if (!box) return;
    this.closeDevice();
    this.setView(focusView(this.frame(), this.frame(), [{ x: box.x, y: box.y }, { x: box.x + box.w, y: box.y + box.h }], 1, 1), glide);
  }

  protected selectBuilding(building: FloorMapSiteBuilding, event?: Event): void {
    event?.preventDefault();
    if (building.id === this.site()?.activeBuildingId) this.focusBuilding();
    else this.buildingSelected.emit(building.id);
  }

  /** Clicks on the open building, a control or a device keep the building; anything else is open ground. */
  protected clickGround(event: MouseEvent): void {
    // The 3D view reports its own picks.
    if (this.use3d() || !this.site()?.activeBuildingId) return;
    if ((event.target as Element).closest('.floor-layer, .deck, .slab, [role="button"], button, input, .pop')) return;
    this.closeDevice();
    this.siteCleared.emit();
  }

  private buildingLabel(building: FloorMapSiteBuilding): string {
    const figures = [building.detail, building.devices !== undefined ? `${building.devices} devices` : null, building.alerts ? `${building.alerts} open alerts` : null, building.offline ? `${building.offline} offline` : null];
    return [building.name, ...figures].filter(Boolean).join(', ');
  }

  protected value(room: SceneRoom): string {
    const value = this.overlays()[room.id]?.value ?? '';
    return value.length <= room.value.maxChars ? value : '';
  }

  /** Pin colour: red in alarm, grey offline or off, otherwise the device type's own colour. */
  protected pinColor(device: FloorMapDevice): string {
    if (device.alarm) return ALARM_PIN;
    if (!device.online) return '#6b7280';
    if (device.on === false) return '#8b8aa3';
    return floorDeviceType(device.type).color;
  }

  /** A cluster takes its devices' colour when they share a type, red on an alarm, else a neutral violet. */
  private clusterColor(devices: readonly FloorMapDevice[]): string {
    if (devices.some((device) => device.alarm)) return ALARM_PIN;
    const type = devices[0]?.type;
    return devices.every((device) => device.type === type) ? floorDeviceType(type).color : MIXED_PIN;
  }

  protected deviceLabel(device: FloorMapDevice): string {
    const state = device.state === 'idle' || device.state === 'stale' ? FLOOR_DEVICE_STATES[device.state].label.toLowerCase() : null;
    return [device.name, device.online ? null : 'offline', device.alarm ? 'alarm' : null, state, device.on === undefined ? null : device.on ? 'on' : 'off', device.seen, device.reading]
      .filter(Boolean)
      .join(', ');
  }

  /** A pin's state, for the template. */
  protected readonly stateOf = deviceState;

  /** The state chip in a device's pop-up: by state in the status palette, else alarm, online or offline. */
  protected stateChip(device: FloorMapDevice): { readonly tone: string; readonly label: string } {
    if (this.palette() !== 'status') return { tone: device.alarm || !device.online ? 'danger' : 'success', label: device.alarm ? 'Alarm' : device.online ? 'Online' : 'Offline' };
    const state = deviceState(device);
    const tone: Record<FloorDeviceState, string> = { normal: 'success', idle: 'warning', stale: 'warning', offline: 'neutral', alarm: 'danger' };
    return { tone: tone[state], label: state === 'normal' ? 'Online' : FLOOR_DEVICE_STATES[state].label };
  }

  // ── Attention rings ────────────────────────────────────────────────────────────────────────────

  /** Devices in alarm now, by id; a ring ripples twice round each one that newly joins. */
  private readonly alarmed = computed(() => new Set(this.deviceList().filter((device) => deviceState(device) === 'alarm').map((device) => device.id)), {
    equal: (a, b) => a.size === b.size && [...a].every((id) => b.has(id)),
  });
  /** Rings in flight: a fresh key per onset, so each plays its animation from the start. */
  protected readonly rings = signal<readonly { readonly key: string; readonly id: string; readonly kind: 'alarm' | 'focus' }[]>([]);
  private ringSeq = 0;
  /** Where each ring stands: on its device's pin, or on the count the device is in. */
  protected readonly ringMarks = computed(() => {
    const rings = this.rings();
    if (!rings.length) return [];
    const at = new Map<string, Point>();
    for (const cluster of this.clusters()) for (const { device } of cluster.items) at.set(device.id, { x: cluster.x, y: cluster.y });
    return rings.flatMap((ring) => {
      const carried = this.carried().get(ring.id);
      const point = carried ? this.toScreen(place(this.placement(), carried)) : at.get(ring.id);
      return point ? [{ ...ring, ...point, carried: !!carried }] : [];
    });
  });

  // ── Trips ──────────────────────────────────────────────────────────────────────────────────────

  /** Pins on their way from one reading to the next on the plan (the 3D view moves its own). */
  private readonly trips = new Map<string, { readonly trip: Trip; readonly start: number; animation?: Animation }>();
  protected readonly travelling = signal<ReadonlySet<string>>(new Set());
  /** Where travelling devices in hand are right now, in floor units: their card, halo and rings go along. */
  protected readonly carried = signal<ReadonlyMap<string, FloorPoint>>(new Map());
  private carrying = 0;
  private lastPlaces: { readonly floor: string; readonly at: ReturnType<typeof placeDevices> } | null = null;
  private readonly walkways = computed(() => new Walkways(this.scene().rooms.length ? { rooms: this.scene().rooms, openings: this.scene().openings, furniture: this.scene().furniture } : { rooms: [], openings: [], furniture: [] }, this.metre()));
  /** Floor units per metre; without a scale, a guess from the floor's size. */
  private readonly metre = computed(() => {
    const { scale, width, height } = this.scene();
    const units = this.data().unitsPerMetre;
    return units ? scale * units : Math.max(width, height) / 60;
  });

  /** Sends every pin whose device moved on its way, from wherever it is now. */
  private setOff(places: ReturnType<typeof placeDevices>, live: boolean): void {
    const before = this.lastPlaces;
    // The same floor drawn the same size: the plan itself may be handed over anew on every tick.
    const { width, height, scale, origin } = this.scene();
    const floor = [this.floorId(), width, height, scale, origin.x, origin.y].join(':');
    this.lastPlaces = { floor, at: places };
    if (!live || before?.floor !== floor || matchMedia('(prefers-reduced-motion: reduce)').matches) return this.endTrips();
    const moved = [...places].filter(([id, to]) => {
      const from = before.at.get(id);
      return from && (from.x !== to.x || from.y !== to.y);
    });
    for (const id of this.trips.keys()) if (!places.has(id)) this.endTrip(id);
    if (!moved.length) return;
    // A seek moves everything at once: the pins slide straight there (see the CSS).
    if (moved.length > TRAFFIC) return this.endTrips();
    const now = performance.now();
    const models = new Map(this.deviceList().map((device) => [device.id, device.model]));
    for (const [id, to] of moved) {
      const last = this.trips.get(id);
      const from = last ? last.trip.at(now - last.start) : { ...before.at.get(id)!, speed: 0 };
      last?.animation?.cancel();
      const path = this.walkways().route({ x: from.x, y: from.y }, { x: to.x, y: to.y });
      this.trips.set(id, { trip: new Trip(path, PACE[models.get(id) ?? 'other'] * this.metre() * PIN_PACE, this.tripMs(), from.speed), start: now });
    }
    this.travelling.set(new Set(this.trips.keys()));
    // Once drawn on their own: the browser then moves the pins without Angular working every frame.
    afterNextRender(() => moved.forEach(([id]) => this.animateTrip(id)), { injector: this.injector });
  }

  private animateTrip(id: string): void {
    const going = this.trips.get(id);
    if (!going) return;
    const pin = [...this.host.nativeElement.querySelectorAll<SVGGElement>('.pin-at[data-pin]')].find((element) => element.dataset['pin'] === id);
    // Filtered out: nothing to move.
    if (!pin) return this.endTrip(id);
    const { trip } = going;
    const steps = Math.min(240, Math.max(8, Math.ceil(trip.ms / 60)));
    const frames = Array.from({ length: steps + 1 }, (_, step) => {
      const at = this.toScreen(place(this.placement(), trip.at((trip.ms * step) / steps)));
      return { translate: `${at.x}px ${at.y}px` };
    });
    this.ngZone.runOutsideAngular(() => {
      going.animation = pin.animate(frames, { duration: trip.ms });
      going.animation.onfinish = () => {
        if (this.trips.get(id) === going) this.endTrip(id);
      };
    });
  }

  private endTrip(id: string): void {
    this.trips.get(id)?.animation?.cancel();
    if (this.trips.delete(id)) this.travelling.set(new Set(this.trips.keys()));
  }

  private endTrips(): void {
    for (const id of [...this.trips.keys()]) this.endTrip(id);
  }

  /** Follows the travelling devices in hand frame by frame; stops by itself when there are none. */
  private carry(ids: readonly string[]): void {
    cancelAnimationFrame(this.carrying);
    const step = () => {
      const now = performance.now();
      const at = new Map(ids.flatMap((id) => {
        const going = this.trips.get(id);
        return going ? [[id, going.trip.at(now - going.start)] as const] : [];
      }));
      if (at.size || this.carried().size) this.carried.set(at);
      if (at.size) this.carrying = requestAnimationFrame(step);
    };
    this.ngZone.runOutsideAngular(step);
  }

  // ── Focus, halos ───────────────────────────────────────────────────────────────────────────────

  /** The last device flown to: it keeps its halo and its room lit for a while. */
  protected readonly focusedId = signal<string | null>(null);
  /** A room flown to flashes its outline three times. */
  protected readonly flashRoomId = signal<string | null>(null);
  private focusHandled = -1;
  private focusTimer?: ReturnType<typeof setTimeout>;

  /** A device's tracking halo: round the device in hand (hovered, open or found), or every lone pin. */
  protected readonly haloMarks = computed(() => {
    const inHand = new Set([this.hoverDeviceId(), this.openDeviceId(), this.focusedId()].filter((id): id is string => !!id));
    const lone = this.halos() === 'all' ? new Set(this.clusters().filter((cluster) => cluster.items.length === 1).map((cluster) => cluster.items[0].device.id)) : null;
    const scale = this.scene().scale;
    return this.indoorDevices().flatMap(({ device, place }) => {
      if (!device.accuracy || device.live === false || !(inHand.has(device.id) || lone?.has(device.id))) return [];
      const carried = this.carried().get(device.id);
      // The halo says where the tag was read: under way, only the device in hand keeps one.
      if (!carried && this.travelling().has(device.id)) return [];
      return [{ id: device.id, x: (carried ?? place).x, y: (carried ?? place).y, r: device.accuracy * scale, carried: !!carried }];
    });
  });
  /** Tracking is room-level: the room of the device in hand is lit, "somewhere in here". */
  protected readonly locatedRoomId = computed(() => {
    const id = this.openDeviceId() ?? this.focusedId() ?? this.hoverDeviceId();
    const device = id ? this.deviceList().find((item) => item.id === id) : undefined;
    return device?.accuracy ? device.roomId : null;
  });

  /** Flies to the requested device (fitting its room) or room, then pulses it. */
  private applyFocus(request: FloorMapFocus): boolean {
    if (request.kind === 'device') {
      const device = this.deviceList().find((item) => item.id === request.id);
      if (!device) return false;
      if (this.hidden().has(device.type)) this.toggleType(device.type);
      const entry = this.placed().find((item) => item.device.id === request.id);
      if (!entry) return false;
      const room = this.scene().rooms.find((item) => item.id === device.roomId);
      this.closeDevice();
      this.setView(focusPointView(this.frame(), entry.screen, room ? this.screenBox(room) : null), true);
      this.addRing(device.id, 'focus', FOCUS_RING_MS);
      this.focusedId.set(device.id);
      clearTimeout(this.focusTimer);
      this.focusTimer = setTimeout(() => this.focusedId.set(null), FOCUS_HOLD_MS);
      return true;
    }
    const room = this.scene().rooms.find((item) => item.id === request.id);
    if (!room) return false;
    const box = this.screenBox(room);
    this.closeDevice();
    this.setView(focusView(this.frame(), this.frame(), [{ x: box.x, y: box.y }, { x: box.x + box.w, y: box.y + box.h }], 1, 1.4), true);
    this.flashRoomId.set(room.id);
    setTimeout(() => this.flashRoomId.update((id) => (id === room.id ? null : id)), FOCUS_RING_MS);
    return true;
  }

  /** A room's bounds on screen, wherever and however the floor is drawn. */
  private screenBox(room: SceneRoom): ViewBox {
    const { x, y, w, h } = room.bounds;
    const corners = [
      { x, y },
      { x: x + w, y },
      { x, y: y + h },
      { x: x + w, y: y + h },
    ].map((corner) => this.toScreen(place(this.placement(), corner)));
    const left = Math.min(...corners.map((corner) => corner.x));
    const top = Math.min(...corners.map((corner) => corner.y));
    return { x: left, y: top, w: Math.max(...corners.map((corner) => corner.x)) - left, h: Math.max(...corners.map((corner) => corner.y)) - top };
  }

  private addRing(id: string, kind: 'alarm' | 'focus', lastsMs: number): void {
    const key = `${kind}:${id}:${this.ringSeq++}`;
    this.rings.update((rings) => [...rings.filter((ring) => !(ring.id === id && ring.kind === kind)), { key, id, kind }]);
    setTimeout(() => this.rings.update((rings) => rings.filter((ring) => ring.key !== key)), lastsMs);
  }

  protected toggleType(type: string): void {
    this.hidden.update((hidden) => {
      const next = new Set(hidden);
      if (!next.delete(type)) next.add(type);
      return next;
    });
  }

  protected chooseRoom(room: SceneRoom, event?: Event): void {
    event?.preventDefault();
    this.closeDevice();
    if (this.site() && !this.atFloor()) this.focusBuilding();
    this.roomSelected.emit(room.id);
  }

  protected dimDevice(id: string, event: Event): void {
    this.deviceLevelChanged.emit({ id, level: Number((event.target as HTMLInputElement).value) });
  }

  protected stepSetpoint(device: FloorMapDevice, step: number): void {
    if (device.setpoint === undefined) return;
    this.deviceSetpointChanged.emit({ id: device.id, setpoint: Math.round((device.setpoint + step) * 2) / 2 });
  }

  protected chooseDevice(id: string, event: Event): void {
    event.preventDefault();
    this.openDeviceId.set(this.openDeviceId() === id ? null : id);
  }

  /** Room details live on the page, so leave full screen to show them. */
  protected openRoom(id: string): void {
    this.closeDevice();
    if (this.fullscreen()) this.toggleFullscreen();
    if (id !== this.selectedRoomId()) this.roomSelected.emit(id);
  }

  /** The page shows the record, so leave full screen first. */
  protected openDeviceRecord(id: string): void {
    this.closeDevice();
    if (this.fullscreen()) this.toggleFullscreen();
    this.deviceOpened.emit(id);
  }

  protected closeDevice(): void {
    this.openDeviceId.set(null);
  }

  protected dismiss(event: Event): void {
    if (this.openDeviceId() && !(event.target as Element).closest('.device, .pop')) this.closeDevice();
  }

  // ── Zoom & pan ─────────────────────────────────────────────────────────────────────────────────

  protected zoomBy(factor: number, anchor?: Point, glide = false): void {
    const view = this.view();
    const next = zoomView(this.frame(), view, factor, anchor ?? { x: view.x + view.w / 2, y: view.y + view.h / 2 });
    this.setView(next, glide);
  }

  /** The + button closes in on the selected room, bringing it to the centre. */
  protected zoomIn(): void {
    if (this.use3d()) {
      this.three?.zoomBy(ZOOM_STEP);
      return;
    }
    const room = this.selectedRoom();
    if (!room || this.zoom() < 1) {
      this.zoomBy(ZOOM_STEP, undefined, true);
      return;
    }
    const centre = this.roomCentre(room);
    const { w, h } = zoomView(this.frame(), this.view(), ZOOM_STEP, centre);
    this.setView(clampView(this.frame(), { x: centre.x - w / 2, y: centre.y - h / 2, w, h }), true);
  }

  protected zoomOut(): void {
    if (this.use3d()) {
      this.three?.zoomBy(1 / ZOOM_STEP);
      return;
    }
    this.zoomBy(1 / ZOOM_STEP, undefined, true);
  }

  protected resetZoom(): void {
    if (this.use3d()) {
      this.three?.reset();
      return;
    }
    this.setView(null, true);
  }

  /** A cluster opens by zooming in just far enough for its devices to separate. */
  protected openCluster(points: readonly { readonly screen: Point }[], event: Event): void {
    event.preventDefault();
    this.closeDevice();
    const pin = CHIP * this.pinScale();
    this.setView(splitView(this.frame(), this.view(), points.map((entry) => entry.screen), pin, SPLIT_GAP, CHIP_GROWTH), true);
  }

  /**
   * The wheel (and a trackpad pinch) zooms around the pointer while it is over the map; the page
   * only scrolls when the pointer is outside it.
   */
  protected wheel(event: WheelEvent): void {
    // In 3D the camera controls take the wheel.
    if (this.use3d()) return;
    event.preventDefault();
    const factor = Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.0025));
    this.zoomBy(factor, this.toPlan(event));
  }

  protected pointerDown(event: PointerEvent): void {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    cancelAnimationFrame(this.viewGlide);
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.gesture = { start: this.centre(), view: this.view(), spread: this.spread(), moved: false };
  }

  protected pointerMove(event: PointerEvent): void {
    if (!this.pointers.has(event.pointerId) || !this.gesture) return;
    // At whole-floor view a one-finger drag has nothing to pan: leave it to page scroll and clicks.
    if (this.zoom() <= 1 && this.pointers.size < 2) return;
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const svg = event.currentTarget as SVGSVGElement;
    const centre = this.centre();
    const gesture = this.gesture;
    if (!gesture.moved && Math.hypot(centre.x - gesture.start.x, centre.y - gesture.start.y) < DRAG_SLOP && this.pointers.size < 2) return;
    if (!gesture.moved) {
      gesture.moved = true;
      svg.setPointerCapture(event.pointerId);
    }
    const rect = svg.getBoundingClientRect();
    const unit = gesture.view.w / rect.width;
    let view: ViewBox = { ...gesture.view, x: gesture.view.x - (centre.x - gesture.start.x) * unit, y: gesture.view.y - (centre.y - gesture.start.y) * unit };
    if (this.pointers.size >= 2 && gesture.spread > 0) {
      const anchor = { x: view.x + ((centre.x - rect.left) / rect.width) * view.w, y: view.y + ((centre.y - rect.top) / rect.height) * view.h };
      view = zoomView(this.frame(), view, this.spread() / gesture.spread, anchor);
    }
    this.panning.set(true);
    this.setView(clampView(this.frame(), view));
  }

  protected pointerUp(event: PointerEvent): void {
    if (!this.pointers.delete(event.pointerId)) return;
    if (this.gesture?.moved) this.swallowClick = true;
    // The finger left on the glass carries on panning from where it is now.
    this.gesture = this.pointers.size ? { start: this.centre(), view: this.view(), spread: this.spread(), moved: true } : null;
    if (!this.pointers.size) this.panning.set(false);
  }

  /** A press that panned the map must not also select the room or device under it. */
  private captureClick(event: Event): void {
    if (!this.swallowClick) return;
    this.swallowClick = false;
    event.stopPropagation();
    event.preventDefault();
  }

  private viewGlide = 0;

  /** Shows `view` (null: the whole floor), gliding there when asked and motion is welcome. */
  private setView(view: ViewBox | null, glide = false): void {
    cancelAnimationFrame(this.viewGlide);
    const frame = this.frame();
    const next = view && Math.abs(view.w - frame.w) > 0.01 ? view : null;
    if (!glide || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.zoomed.set(next);
      return;
    }
    const from = this.view();
    const to = next ?? frame;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / GLIDE_MS);
      this.zoomed.set(t < 1 ? blendView(from, to, 1 - (1 - t) ** 3) : next);
      if (t < 1) this.viewGlide = requestAnimationFrame(step);
    };
    this.viewGlide = requestAnimationFrame(step);
  }

  private toPlan(event: MouseEvent): Point {
    const rect = (event.currentTarget as Element).getBoundingClientRect();
    const view = this.view();
    return { x: view.x + ((event.clientX - rect.left) / rect.width) * view.w, y: view.y + ((event.clientY - rect.top) / rect.height) * view.h };
  }

  private centre(): Point {
    const points = [...this.pointers.values()];
    return { x: points.reduce((sum, point) => sum + point.x, 0) / points.length, y: points.reduce((sum, point) => sum + point.y, 0) / points.length };
  }

  private spread(): number {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  protected toggleFullscreen(): void {
    void (document.fullscreenElement ? document.exitFullscreen() : this.host.nativeElement.requestFullscreen());
  }

  protected syncFullscreen(): void {
    this.fullscreen.set(document.fullscreenElement === this.host.nativeElement);
  }
}

/**
 * Stops a pin's element where it is on screen (mid-glide included) and returns that point, so a
 * pin leaving the map animates from where the eye sees it. Null when it isn't positioned by CSS.
 */
function freeze(element: Element): Point | null {
  if (!(element instanceof SVGElement)) return null;
  const now = getComputedStyle(element).translate;
  const [x, y] = now && now !== 'none' ? now.split(' ').map((part) => Number.parseFloat(part)) : [];
  if (!Number.isFinite(x)) return null;
  element.style.transition = 'none';
  element.style.translate = now;
  return { x, y: Number.isFinite(y) ? y : 0 };
}

/** Same loose devices in the same rooms, in the same order: the room layouts don't change. */
function sameLayout(a: readonly FloorMapDevice[], b: readonly FloorMapDevice[]): boolean {
  return a.length === b.length && a.every((device, index) => device.id === b[index].id && device.roomId === b[index].roomId && device.type === b[index].type);
}

function grow(box: ViewBox, margin: number): ViewBox {
  return { x: box.x - margin, y: box.y - margin, w: box.w + margin * 2, h: box.h + margin * 2 };
}
