import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TsIcon } from '../icon';
import { Switch } from '@iotility/shared-ui';
import { TsFloorDeviceIcon } from './floor-device-icon';
import { FLOOR_DEVICE_TYPES, floorDeviceType, isFloorLight } from './floor-map.devices';
import { CHIP, FLOOR_MARGIN, SceneRoom, buildFloorScene } from './floor-map.layout';
import { FloorMapData, FloorMapDevice, FloorMapLevel, FloorMapOverlay, FloorMapSite, FloorMapSiteBuilding, FloorMapTone, FloorPoint, FloorRect } from './floor-map.model';
import { IDENTITY, Placement, fitInto, outlineCentre, outlinePath, outlinePoints, place } from './floor-map.site';
import { Projection, TILTED, mullions, planTransform, pointsAttr, prismFaces, project, projectedBounds } from './floor-map.projection';
import { MAX_ZOOM, MIN_ZOOM, Point, ViewBox, blendView, clampView, clusterPoints, focusView, zoomView } from './floor-map.viewport';
import { areaLabel, kindLabel, niceMetres, roomUse } from './floor-map.rooms';

/** Zoom step for the buttons; the wheel zooms smoothly by how far it turns. */
const ZOOM_STEP = 1.5;
/** Pointer travel (px) before a press becomes a pan rather than a click. */
const DRAG_SLOP = 4;
/** How long a zoom glides, and the scale bar's share of the sheet width it aims for. */
const GLIDE_MS = 320;
const SCALE_SHARE = 0.14;
/** Pins closer than this share of their width merge into one marker. */
const CLUSTER_OVERLAP = 0.55;
/** Frame width the device chips are sized for; a larger site plan scales them up to match. */
const CHIP_FRAME_W = 1100;
/** Room space around a site plan and inside a building footprint. */
const SITE_MARGIN = 40;
const FOOTPRINT_PAD = 0.03;
/** Storey height in 3D: site units on a site plan, else a share of the floor's longer side. */
const SITE_STOREY = 36;
const FLOOR_STOREY = 0.06;
/** Walls stand this share of a storey; drawn as this many stacked outlines. */
const WALL_SHARE = 0.55;
const WALL_LAYERS = 8;
const BOUNDARY_LAYERS = 4;
/** Without a site, a tall tower shows only this many storeys under the floor, so the floor stays large. */
const STACK_SHOWN = 3;
/** Window spacing along a facade, in storeys. */
const MULLION_SPACING = 2;

export type FloorMapMode = '2d' | '3d';

const TONES: readonly { readonly id: FloorMapTone; readonly label: string }[] = [
  { id: 'midnight', label: 'Midnight' },
  { id: 'indigo', label: 'Indigo' },
  { id: 'violet', label: 'Violet' },
];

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
  imports: [NgTemplateOutlet, TsFloorDeviceIcon, TsIcon, Switch],
  templateUrl: './floor-map.html',
  styleUrl: './floor-map.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.data-tone]': 'tone()',
    '[class.fullscreen]': 'fullscreen()',
    '(document:fullscreenchange)': 'syncFullscreen()',
    '(document:keydown.escape)': 'closeDevice()',
    '(document:pointerdown)': 'dismiss($event)',
  },
})
export class TsFloorMap {
  readonly data = input.required<FloorMapData>();
  /** Live readings to tint each room with, by room id. */
  readonly overlays = input<Readonly<Record<string, FloorMapOverlay>>>({});
  readonly selectedRoomId = input<string | null>(null);
  readonly canControl = input(true);
  readonly toolbar = input(true);
  readonly tone = model<FloorMapTone>('midnight');
  readonly roomSelected = output<string>();
  readonly deviceToggled = output<{ readonly id: string; readonly on: boolean }>();
  /** When set, a device's pop-up offers this action (e.g. "Asset details") and emits deviceOpened. */
  readonly deviceAction = input<string | null>(null);
  readonly deviceOpened = output<string>();
  /** The site plan around the floor; null draws the floor alone. */
  readonly site = input<FloorMapSite | null>(null);
  readonly buildingSelected = output<string>();
  /** Plan from above, or tilted with height: walls stand up and buildings rise floor by floor. */
  readonly mode = model<FloorMapMode>('2d');
  /** Storeys of the floor's own building, ground first, when there is no site to give them. */
  readonly levels = input<readonly FloorMapLevel[]>([]);
  readonly levelSelected = output<string>();

  /** Ids inside the SVG must be unique per map on the page. */
  protected readonly uid = `ts-map-${nextMapId++}`;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly tones = TONES;
  protected readonly chip = CHIP;
  protected readonly fullscreen = signal(false);
  protected readonly canFullscreen = document.fullscreenEnabled;
  protected readonly hidden = signal<ReadonlySet<string>>(new Set());
  protected readonly openDeviceId = signal<string | null>(null);
  protected readonly hoverRoom = signal<SceneRoom | null>(null);
  protected readonly hoverBuilding = signal<FloorMapSiteBuilding | null>(null);
  protected readonly roomUse = roomUse;

  protected readonly scene = computed(() => buildFloorScene(this.data()));
  private readonly floorId = computed(() => this.data().id);
  protected readonly keys = computed(() => [`${this.floorId()}:${this.mode()}`]);
  protected readonly projection = computed<Projection | null>(() => (this.mode() === '3d' ? TILTED : null));
  protected readonly frame = computed<ViewBox>(() => {
    const site = this.site();
    const view = this.projection();
    if (site) {
      const tallest = Math.max(1, ...site.buildings.map((building) => building.levels?.length ?? 1)) * this.storey();
      return grow(projectedBounds(view, site.extent, 0, view ? tallest : 0), SITE_MARGIN);
    }
    if (view) return grow(projectedBounds(view, this.planBounds(), 0, this.floorHeight() + this.wallHeight()), FLOOR_MARGIN);
    const { width, height } = this.scene();
    return { x: -FLOOR_MARGIN, y: -FLOOR_MARGIN, w: width + FLOOR_MARGIN * 2, h: height + FLOOR_MARGIN * 2 };
  });

  // ── 3D ─────────────────────────────────────────────────────────────────────────────────────────

  /** The rooms' bounds in floor units: what the storeys below are drawn as when there is no site. */
  private readonly planBounds = computed<FloorRect>(() => {
    const points = this.data().rooms.flatMap((room) => outlinePoints(room.outline));
    if (!points.length) return { x: 0, y: 0, w: this.scene().width, h: this.scene().height };
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  });
  protected readonly storey = computed(() => (this.site() ? SITE_STOREY : Math.max(this.scene().width, this.scene().height) * FLOOR_STOREY));
  private readonly wallHeight = computed(() => this.storey() * WALL_SHARE);
  private readonly ownLevels = computed(() => this.activeBuilding()?.levels ?? this.levels());
  private readonly levelIndex = computed(() => Math.max(0, this.ownLevels().findIndex((level) => level.id === this.floorId())));
  /** Storeys drawn under the shown floor: all of them on a site, where the ground is shared, else the nearest few. */
  private readonly levelsBelow = computed(() => this.ownLevels().slice(this.site() ? 0 : Math.max(0, this.levelIndex() - STACK_SHOWN), this.levelIndex()));
  /** How high the shown floor stands: the storeys under it are drawn as a stack, those above cut away. */
  private readonly floorHeight = computed(() => (this.projection() ? this.levelsBelow().length * this.storey() : 0));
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
    if (!view) return [];
    return Array.from({ length: WALL_LAYERS }, (_, index) => `${planTransform(view, this.floorHeight() + (this.wallHeight() * (index + 1)) / WALL_LAYERS)} ${this.placementTransform()}`);
  });
  protected readonly boundaryLayers = computed(() => {
    const view = this.projection();
    if (!view) return [];
    return Array.from({ length: BOUNDARY_LAYERS }, (_, index) => planTransform(view, (this.storey() * 0.4 * (index + 1)) / BOUNDARY_LAYERS));
  });

  /** The storeys under the shown floor, plus its slab, as coloured bands; and the cut-away rest as a ghost. */
  protected readonly stack = computed(() => {
    const view = this.projection();
    if (!view) return null;
    const storey = this.storey();
    const outline = this.footprint();
    const below = this.levelsBelow();
    const top = this.floorHeight();
    const slab = storey * 0.14;
    const total = Math.max(this.ownLevels().length, 1) * storey;
    return {
      bands: below.map((level, index) => ({ level, faces: prismFaces(view, outline, index * storey, (index + 1) * storey - (index === below.length - 1 ? slab : 0)) })),
      // The ground floor's slab sits just into the ground, so it reads the same as one higher up.
      slab: prismFaces(view, outline, top - slab, top),
      deck: pointsAttr(view, outline, top),
      mullions: below.length ? mullions(view, outline, 0, top - slab, storey * MULLION_SPACING) : '',
      ghost: this.site() && total > top + storey ? { roof: pointsAttr(view, outline, total), posts: outline.map((point) => ({ from: project(view, point, top + this.wallHeight()), to: project(view, point, total) })) } : null,
    };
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
    return view && building ? project(view, { x: building.outline.x, y: building.outline.y + building.outline.h }, this.floorHeight() + this.wallHeight()) : null;
  });

  protected chooseLevel(level: FloorMapLevel | null, event?: Event): void {
    event?.preventDefault();
    if (level && level.id !== this.floorId()) this.levelSelected.emit(level.id);
  }

  protected toggleMode(): void {
    this.mode.set(this.mode() === '3d' ? '2d' : '3d');
  }

  /** A point on the shown floor (sheet units) as it lands on screen. */
  private toScreen(point: FloorPoint, lift = 0): FloorPoint {
    return project(this.projection(), point, this.floorHeight() + lift);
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
    if (view) return `${planTransform(view, this.floorHeight())} ${placed}`;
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
    return Math.pow(this.view().w / k / CHIP_FRAME_W, 0.75) * k;
  });
  protected readonly panning = signal(false);
  private readonly pointers = new Map<number, Point>();
  private gesture: { start: Point; view: ViewBox; spread: number; moved: boolean } | null = null;
  private swallowClick = false;

  /** One filter per device type on this floor, in registry order. */
  protected readonly filters = computed(() => {
    const counts = new Map<string, number>();
    for (const device of this.data().devices ?? []) counts.set(device.type, (counts.get(device.type) ?? 0) + 1);
    const order = Object.keys(FLOOR_DEVICE_TYPES);
    const rank = (type: string) => (order.includes(type) ? order.indexOf(type) : order.length);
    return [...counts].map(([type, count]) => ({ type, count, label: floorDeviceType(type).label })).sort((a, b) => rank(a.type) - rank(b.type));
  });

  protected readonly devices = computed(() => {
    const places = this.scene().devices;
    return (this.data().devices ?? []).flatMap((device) => {
      const spot = places.get(device.id);
      // `place` is in floor units (glows are drawn with the floor); `at` is on the sheet.
      if (!spot || this.hidden().has(device.type)) return [];
      const at = place(this.placement(), spot);
      // `screen` is where its chip stands: the same point in 2D, lifted off the tilted floor in 3D.
      return [{ device, place: spot, at, screen: this.toScreen(at, this.projection() ? this.wallHeight() * 0.3 : 0) }];
    });
  });
  /**
   * Devices close enough to overlap on screen collapse into one numbered marker per room. Zoomed out
   * over a site, the whole floor's devices become one marker on their building.
   */
  protected readonly clusters = computed(() => {
    const far = this.far();
    // Pins may touch and overlap a little; only ones almost on top of each other merge.
    const distance = far ? Infinity : CHIP * this.chipScale() * CLUSTER_OVERLAP;
    const points = this.devices().map((entry) => ({ item: entry, x: entry.screen.x, y: entry.screen.y, group: far ? null : (entry.device.roomId ?? null) }));
    return clusterPoints(points, distance, (entry) => entry.device.id).map((cluster) => ({
      ...cluster,
      alarm: cluster.items.some(({ device }) => device.alarm),
      offline: cluster.items.some(({ device }) => !device.online),
      label: `${cluster.items.length} devices: ${cluster.items.map(({ device }) => device.name).join(', ')}`,
    }));
  });

  protected readonly lit = computed(() => this.devices().filter(({ device }) => isFloorLight(device.type) && device.on && device.online));

  protected readonly openDevice = computed(() => {
    const entry = this.devices().find(({ device }) => device.id === this.openDeviceId());
    if (!entry) return null;
    const view = this.view();
    const left = ((entry.screen.x - view.x) / view.w) * 100;
    const top = ((entry.screen.y - view.y) / view.h) * 100;
    if (left < 0 || left > 100 || top < 0 || top > 100) return null;
    return {
      device: entry.device,
      room: this.data().rooms.find((room) => room.id === entry.device.roomId) ?? null,
      left,
      top,
      align: left < 18 ? 'start' : left > 82 ? 'end' : 'middle',
      below: top < 45,
    };
  });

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
    if (!room || this.openDeviceId() || this.far()) return null;
    const view = this.view();
    const { x, y, w } = room.bounds;
    const at = this.toScreen(place(this.placement(), { x: x + w / 2, y }));
    return { name: room.name, area: this.roomArea(room), left: ((at.x - view.x) / view.w) * 100, top: ((at.y - view.y) / view.h) * 100 };
  });

  /** The details card: the building or room under the pointer, else the selected room. */
  protected readonly card = computed(() => {
    const building = this.hoverBuilding();
    if (building) {
      const rows: [string, string][] = [['Type', 'Building']];
      if (building.levels?.length) rows.push(['Floors', String(building.levels.length)]);
      if (building.devices !== undefined) rows.push(['Devices', String(building.devices)]);
      if (building.alerts) rows.push(['Open alerts', String(building.alerts)]);
      if (building.offline) rows.push(['Offline', String(building.offline)]);
      return { title: building.name, rows, lines: [] as readonly string[], hint: 'Click to open' };
    }
    const room = this.hoverRoom() ?? this.selectedRoom();
    if (!room) return null;
    const rows: [string, string][] = [['Type', kindLabel(room.kind)]];
    const area = this.roomArea(room);
    if (area) rows.push(['Area', area]);
    if (room.code) rows.push(['Code', room.code]);
    return { title: room.name, rows, lines: this.overlays()[room.id]?.tooltip ?? [], hint: room.id === this.selectedRoomId() ? '' : 'Click to select' };
  });

  /** A round length of floor and its share of the sheet width, when the plan has a scale. */
  protected readonly scaleBar = computed(() => {
    const unitsPerMetre = this.data().unitsPerMetre;
    if (!unitsPerMetre) return null;
    const perMetre = this.scene().scale * unitsPerMetre * this.placement().k;
    const metres = niceMetres((this.view().w * SCALE_SHARE) / perMetre);
    return { label: `${metres} m`, width: ((metres * perMetre) / this.view().w) * 100 };
  });

  constructor() {
    // Capture phase, so a press that panned is stopped before any room or device handler sees it.
    const host = this.host.nativeElement;
    const swallow = (event: Event) => this.captureClick(event);
    host.addEventListener('click', swallow, true);
    inject(DestroyRef).onDestroy(() => {
      host.removeEventListener('click', swallow, true);
      cancelAnimationFrame(this.glide);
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
    // A newly picked building is flown to; the site opens on the whole plan first.
    let shown: string | null = null;
    effect(() => {
      const id = this.activeBuilding()?.id ?? null;
      if (id === shown) return;
      const first = shown === null;
      shown = id;
      if (!first) untracked(() => this.focusBuilding());
    });
    // The view box lives in screen space, which a mode change redraws: start again from the building.
    let mode: FloorMapMode | null = null;
    effect(() => {
      const next = this.mode();
      const first = mode === null;
      mode = next;
      if (first) return;
      untracked(() => {
        this.closeDevice();
        if (this.site()) this.focusBuilding(false);
        else this.setView(null);
      });
    });
  }

  protected focusBuilding(glide = true): void {
    const building = this.activeBuilding();
    if (!building) return;
    const { x, y, w, h } = projectedBounds(this.projection(), building.outline, 0, this.floorHeight() + this.wallHeight());
    const pad = Math.max(w, h) * 0.04;
    this.closeDevice();
    this.setView(focusView(this.frame(), this.frame(), [{ x: x - pad, y: y - pad }, { x: x + w + pad, y: y + h + pad }], 1, 1), glide);
  }

  protected selectBuilding(building: FloorMapSiteBuilding, event?: Event): void {
    event?.preventDefault();
    if (building.id === this.site()?.activeBuildingId) this.focusBuilding();
    else this.buildingSelected.emit(building.id);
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
    if (device.alarm) return '#ef4444';
    if (!device.online) return '#6b7280';
    if (device.on === false) return '#8b8aa3';
    return floorDeviceType(device.type).color;
  }

  protected deviceLabel(device: FloorMapDevice): string {
    return [device.name, device.online ? null : 'offline', device.alarm ? 'alarm' : null, device.on === undefined ? null : device.on ? 'on' : 'off', device.reading]
      .filter(Boolean)
      .join(', ');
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
    this.roomSelected.emit(room.id);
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
    this.zoomBy(1 / ZOOM_STEP, undefined, true);
  }

  protected resetZoom(): void {
    this.setView(null, true);
  }

  /** A cluster opens by zooming in until its devices separate. */
  protected openCluster(points: readonly { readonly screen: Point }[], event: Event): void {
    event.preventDefault();
    if (this.far()) {
      this.focusBuilding();
      return;
    }
    this.closeDevice();
    this.setView(focusView(this.frame(), this.view(), points.map((entry) => entry.screen)), true);
  }

  /**
   * The wheel (and a trackpad pinch) zooms around the pointer while it is over the map; the page
   * only scrolls when the pointer is outside it.
   */
  protected wheel(event: WheelEvent): void {
    event.preventDefault();
    const factor = Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.0025));
    this.zoomBy(factor, this.toPlan(event));
  }

  protected pointerDown(event: PointerEvent): void {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    cancelAnimationFrame(this.glide);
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

  private glide = 0;

  /** Shows `view` (null: the whole floor), gliding there when asked and motion is welcome. */
  private setView(view: ViewBox | null, glide = false): void {
    cancelAnimationFrame(this.glide);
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
      if (t < 1) this.glide = requestAnimationFrame(step);
    };
    this.glide = requestAnimationFrame(step);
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

function grow(box: ViewBox, margin: number): ViewBox {
  return { x: box.x - margin, y: box.y - margin, w: box.w + margin * 2, h: box.h + margin * 2 };
}
