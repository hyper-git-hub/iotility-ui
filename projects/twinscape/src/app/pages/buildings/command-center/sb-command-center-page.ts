import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TsPageHeader } from '../../../shared/ui/page-header/page-header';
import { TsFloorMap } from '../../../shared/ui/floor-map/floor-map';
import { SmartBuildingStore } from '../workspace/sb-store';
import { LAYER_OPTIONS, planRooms } from '../workspace/sb-plan';
import { toFloorMap, toFloorOverlays } from '../workspace/sb-floor-map';
import { campusOfGrounds } from '../workspace/sb.campus';
import { MapLayer, Room, Rule } from '../workspace/sb.model';
import { RUN_LABEL, ago, airBand, count, grouped } from '../workspace/sb.format';
import { NoPlan } from '../workspace/no-plan';
import { WorkspaceLinks } from '../workspace/sb-links';
import { TsIcon, segmentIcon } from '../../../shared/ui/icon';
import { RoomPanel } from '../map/room-panel';
import { CameraViewer } from '../cameras/camera-viewer';
import { AlertDrawer } from '../alerts/alert-drawer';
import { RuleDraft, RuleEditor } from '../automations/rule-editor';
import { nextRunLabel } from '../automations/rule-schedule';
import { Drawer, Segmented, StatCard, Toaster } from '@iotility/shared-ui';
import { TsDepthCarousel } from '../../../shared/ui/depth-carousel/ts-depth-carousel';
import { MapPick, MapSelection, PICK_ORDER, isPlacePick, parsePick, pickKey } from '../../../shared/map/map-selection';
import { TsMapPicker } from '../../../shared/ui/map-picker/ts-map-picker';
import { TsFloorLegend } from '../../../shared/ui/floor-map/floor-legend';
import { floorMapLegend } from '../../../shared/ui/floor-map/floor-map.legend';
import { FindItem } from '../../../shared/find/find';
import { deviceItem, roomItem, roomPick } from '../workspace/sb-map-selection';
import { SbFocus } from '../workspace/sb-focus';
import { buildingBySlug } from '../buildings.data';
import { sumSeries, usageSeries } from '../workspace/sb.utilities';
import { Utility } from '../workspace/sb.model';

type MapView = 'plan' | 'list';
const VIEW_OPTIONS = [
  { id: 'plan', label: 'Plan', ...segmentIcon('floorPlan') },
  { id: 'list', label: 'List', ...segmentIcon('list') },
];
const LAYERS: MapLayer[] = ['occupancy', 'lighting', 'air'];

/** Rules runs listed under the map; the rest are on the Automations page. */
const SHOWN_RUNS = 5;

/**
 * The Command Center, where opening a building lands: live figures across the top, the building's
 * facts, then the map (building → floor → room). The elevation rail picks a floor (with its live load),
 * the floor map shows its rooms and devices under one data layer, and selecting a room opens everything
 * about it. The list view carries the same rooms for keyboard users and for floors without a drawn plan.
 * Alerts live on the Alerts page and the header bell; consumption history on Utilities & Reports.
 */
@Component({
  selector: 'sb-command-center-page',
  imports: [RouterLink, TsPageHeader, TsFloorMap, TsMapPicker, TsFloorLegend, StatCard, TsDepthCarousel, Segmented, Drawer, TsIcon, NoPlan, RoomPanel, CameraViewer, AlertDrawer, RuleEditor],
  templateUrl: './sb-command-center-page.html',
  styleUrl: './sb-command-center-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SbCommandCenterPage {
  protected readonly store = inject(SmartBuildingStore);
  protected readonly links = inject(WorkspaceLinks);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(Toaster);

  protected readonly layerOptions = LAYER_OPTIONS;
  protected readonly viewOptions = VIEW_OPTIONS;
  protected readonly ago = ago;
  protected readonly count = count;
  protected readonly grouped = grouped;
  /** Rail counts stay inside their 1.5rem column: 1284 → 1.3k. */
  protected compact(value: number): string {
    return value < 1000 ? String(value) : `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}k`;
  }
  protected readonly airBand = airBand;
  protected readonly runLabel = RUN_LABEL;
  protected readonly pickOrder = PICK_ORDER;

  // ── Selection (the same engine as the Indoor Asset Tracker's map) ─────────────────────────────

  /** A picked room or device isolates it: the rest greys out and the camera frames it once. */
  protected readonly selection = new MapSelection((pick) => (pick.kind === 'device' ? (this.store.deviceById().get(pick.id)?.roomId ?? null) : null));
  /** The picker lists the open floor's rooms and devices. */
  protected readonly pickItems = computed<FindItem[]>(() => {
    const floorId = this.store.floorId();
    return [
      ...this.store.floorRooms().map((room) => roomItem(this.store, room)),
      ...this.store
        .devices()
        .filter((device) => device.floorId === floorId)
        .map((device) => deviceItem(this.store, device)),
    ];
  });
  protected readonly legend = floorMapLegend({ palette: 'status', states: ['normal', 'offline', 'alarm'], labels: { normal: 'Online', offline: 'Offline', alarm: 'Alarm' } });

  // ── Live figures ──────────────────────────────────────────────────────────────────────────────

  protected readonly summary = this.store.summary;

  /** Today's meters, whatever period the reports use: each card opens its utility already filtered. */
  protected readonly today = computed(() => {
    const site = this.store.site();
    this.store.now(); // refresh with the clock so "today" keeps growing
    const total = (utility: Utility) => sumSeries(usageSeries(site, utility, 'today'));
    return { electricity: grouped(total('electricity')), water: grouped(total('water'), 1), gas: grouped(total('gas'), 1) };
  });

  /** The building's property facts (floors, units, area…), from its portfolio record. */
  protected readonly facts = computed(() => (this.whole() ? [] : (buildingBySlug(this.store.buildingSlug())?.glance ?? [])));

  protected readonly recentRuns = computed(() => {
    const names = new Map(this.store.rules().map((rule) => [rule.id, rule.name]));
    return this.store
      .ruleRuns()
      .slice(0, SHOWN_RUNS)
      .map((run) => ({ ...run, rule: names.get(run.ruleId) ?? 'Rule' }));
  });

  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly layer = signal<MapLayer>('occupancy');
  /** Phones start on the list: the plan is legible but small at 375px. */
  protected readonly view = signal<MapView>(window.matchMedia('(max-width: 639px)').matches ? 'list' : 'plan');
  protected readonly selectedId = signal<string | null>(null);
  /** Opened from the room panel over the map, so the operator never leaves the room. */
  protected readonly cameraId = signal<string | null>(null);
  protected readonly alertId = signal<string | null>(null);
  protected readonly draft = signal<RuleDraft | null>(null);

  /** The room panel docks beside the plan on wide screens and becomes a sheet below that. */
  private readonly wideQuery = window.matchMedia('(min-width: 1440px)');
  protected readonly wide = signal(this.wideQuery.matches);

  constructor() {
    const onChange = (event: MediaQueryListEvent) => this.wide.set(event.matches);
    this.wideQuery.addEventListener('change', onChange);
    inject(DestroyRef).onDestroy(() => this.wideQuery.removeEventListener('change', onChange));

    // Deep links (?room=…&layer=…) from alerts, devices and cameras land on the right floor.
    effect(() => {
      const params = this.query();
      untracked(() => {
        const layer = params.get('layer') as MapLayer | null;
        if (layer && LAYERS.includes(layer)) this.layer.set(layer);
        if (params.get('view') === 'list') this.view.set('list');
        const device = params.get('device') ? this.store.deviceById().get(params.get('device')!) : undefined;
        if (device) {
          // Our own URL sync echoes back here: only a new device moves the camera.
          if (this.selection.key() !== pickKey({ kind: 'device', id: device.id })) this.pickDevice(device.id);
          return;
        }
        const roomId = params.get('room');
        const room = roomId ? this.store.roomById().get(roomId) : undefined;
        const groundsId = params.get('floor');
        if (!room && groundsId && campusOfGrounds(groundsId)) {
          // Outdoor devices have no room: their link names the grounds floor.
          this.store.setFloor(groundsId);
          this.selectedId.set(null);
        } else if (room && campusOfGrounds(room.floorId)) {
          // An outdoor area is part of the campus plan, not a room with a panel: show the whole campus.
          this.store.setFloor(room.floorId);
          this.selectedId.set(null);
        } else if (room) {
          if (room.buildingSlug !== this.store.buildingSlug()) this.store.setBuilding(room.buildingSlug);
          if (room.floorId !== this.store.floorId()) this.store.setFloor(room.floorId);
          // A link to a room opens its building, even when the map was left on the whole campus.
          this.store.wholeSite.set(false);
          // A room already open (a click on the map, echoed by the URL) is not framed again.
          if (this.selectedId() !== room.id) this.selection.select(roomPick(room));
          this.selectedId.set(room.id);
        } else if (!roomId) {
          this.selectedId.set(null);
          this.selection.select(null);
        }
      });
    });

    // Find in the header while already here: the same request flies again.
    const focus = inject(SbFocus);
    effect(() => {
      const request = focus.request();
      if (!request) return;
      untracked(() => {
        if (request.kind === 'device') this.pickDevice(request.id);
        else this.openRoom(request.id);
      });
    });

    // Changing floor from the header or the rail closes a room from another floor.
    effect(() => {
      const floorId = this.store.floorId();
      untracked(() => {
        const room = this.selected();
        if (room && room.floorId !== floorId) this.select(null);
      });
    });
  }

  protected readonly selected = computed<Room | null>(() => {
    const id = this.selectedId();
    return id ? (this.store.roomById().get(id) ?? null) : null;
  });

  protected readonly camera = computed(() => this.store.cameraById().get(this.cameraId() ?? '') ?? null);
  /** Previous and Next step through the cameras of the room the camera watches. */
  protected readonly roomCameras = computed(() => {
    const roomId = this.camera()?.roomId;
    return roomId ? this.store.cameras().filter((camera) => camera.roomId === roomId) : [];
  });

  protected automate(room: Room): void {
    if (!this.store.canControl()) {
      this.toast.danger('Viewers can’t create rules', 'Ask an administrator for operator access.');
      return;
    }
    this.draft.set({ rule: null, roomId: room.id });
  }

  protected ruleSaved(rule: Rule): void {
    this.draft.set(null);
    this.toast.success('Rule created', `${rule.name} · next: ${nextRunLabel(rule, Date.now(), this.store.site().timeZone)}`);
  }

  /** The building's storeys for the 3D view when it stands alone (a site gives its own). */
  protected readonly floorMap = computed(() => toFloorMap(this.store.floor(), this.store.floorRooms(), this.store.devices()));
  /** The campus around this building, with every building's live device and alert counts. */
  protected readonly site = this.store.mapSite;
  /** The whole campus is shown with no building open. */
  protected readonly whole = computed(() => this.store.wholeSite() && !!this.site());
  /** The side panel only shows on wide screens with a room picked; narrow screens use the drawer. */
  protected readonly docked = computed(() => (this.wide() && !this.whole() ? this.selected() : null));
  /** Whole-campus rail: the campus's buildings with their live load, alerts and devices. */
  protected readonly campusBuildings = computed(() => {
    const site = this.site();
    if (!site) return [];
    const bySlug = new Map(this.store.portfolio().map((entry) => [entry.site.slug, entry]));
    return site.buildings.flatMap((building) => {
      const entry = bySlug.get(building.id);
      if (!entry) return [];
      return [{ slug: building.id, code: building.code, name: entry.site.short, people: entry.people, share: Math.min(1, entry.people / Math.max(1, entry.capacity)), alerts: entry.alerts, devices: entry.devices }];
    });
  });
  protected readonly campusTotals = computed(() =>
    this.campusBuildings().reduce((sum, building) => ({ people: sum.people + building.people, alerts: sum.alerts + building.alerts, devices: sum.devices + building.devices }), { people: 0, alerts: 0, devices: 0 }),
  );
  protected readonly overlays = computed(() => toFloorOverlays(planRooms(this.store, this.store.floorRooms(), this.layer(), this.store.alerts()), this.layer()));

  /** Elevation rail: every floor, top down, with its live head-count against capacity. */
  protected readonly floors = computed(() => {
    const byFloor = new Map<string, { people: number; capacity: number; alerts: number; missing: number }>();
    for (const room of this.store.rooms()) {
      const entry = byFloor.get(room.floorId) ?? { people: 0, capacity: 0, alerts: 0, missing: 0 };
      entry.people += room.people ?? 0;
      entry.capacity += room.capacity;
      if (room.source !== 'none' && room.countStatus === 'unavailable') entry.missing++;
      byFloor.set(room.floorId, entry);
    }
    for (const alert of this.store.openAlerts()) {
      const entry = alert.floorId ? byFloor.get(alert.floorId) : undefined;
      if (entry) entry.alerts++;
    }
    return this.store
      .siteFloors()
      .slice()
      .reverse()
      .map((floor) => {
        const stats = byFloor.get(floor.id) ?? { people: 0, capacity: 1, alerts: 0, missing: 0 };
        return { ...floor, ...stats, share: Math.min(1, stats.people / Math.max(1, stats.capacity)) };
      });
  });

  /** Rooms people use (the corridor and core are drawn but are not destinations). */
  protected readonly listRooms = computed(() =>
    this.store
      .floorRooms()
      .filter((room) => room.kind !== 'corridor' && room.kind !== 'core')
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name)),
  );

  protected readonly floorTotals = computed(() => {
    const rooms = this.listRooms();
    const people = rooms.reduce((total, room) => total + (room.people ?? 0), 0);
    const capacity = rooms.reduce((total, room) => total + room.capacity, 0);
    const lit = rooms.filter((room) => this.store.lighting(room.id).on > 0).length;
    const poorAir = rooms.filter((room) => airBand(room.co2).tone === 'poor').length;
    return { people, capacity, lit, poorAir, rooms: rooms.length };
  });

  protected setLayer(id: string): void {
    this.layer.set(id as MapLayer);
    this.syncUrl();
  }

  protected setView(id: string): void {
    this.view.set(id as MapView);
  }

  protected chooseFloor(id: string): void {
    this.store.setFloor(id);
  }

  /** A room clicked on the map (or in the list) opens it and isolates it; clicking it again shows everything. */
  protected select(id: string | null): void {
    const next = this.selectedId() === id ? null : id;
    const room = next ? this.store.roomById().get(next) : undefined;
    this.selectedId.set(next);
    this.selection.select(room ? roomPick(room) : null, false);
    this.syncUrl();
  }

  /** From the picker: a room opens and is framed; a device is framed with its room's panel open. */
  protected pickItem(item: FindItem | null): void {
    const pick = item ? parsePick(item.id) : null;
    if (!pick) this.select(null);
    else if (isPlacePick(pick)) this.pickRoom(pick);
    else this.pickDevice(pick.id);
  }

  private pickRoom(pick: MapPick): void {
    this.selectedId.set(pick.id);
    this.selection.select(pick);
    this.syncUrl();
  }

  /** A room by id from anywhere in the building: its floor comes up and the map frames it. */
  private openRoom(id: string): void {
    const room = this.store.roomById().get(id);
    if (!room) return;
    if (room.floorId !== this.store.floorId()) this.store.setFloor(room.floorId);
    this.store.wholeSite.set(false);
    this.pickRoom(roomPick(room));
  }

  private pickDevice(id: string): void {
    const device = this.store.deviceById().get(id);
    if (!device) return;
    if (device.buildingSlug !== this.store.buildingSlug()) this.store.setBuilding(device.buildingSlug);
    if (device.floorId !== this.store.floorId()) this.store.setFloor(device.floorId);
    this.store.wholeSite.set(false);
    this.selectedId.set(device.roomId);
    this.selection.select({ kind: 'device', id });
    this.syncUrl();
  }

  /** Clicking open ground on the campus closes the building and its room. */
  protected showWholeSite(): void {
    this.select(null);
    this.store.wholeSite.set(true);
  }

  protected toggleDevice({ id, on }: { readonly id: string; readonly on: boolean }): void {
    const device = this.store.deviceById().get(id);
    if (device) this.store.setLights([id], on, `${device.name} ${on ? 'on' : 'off'}`);
  }

  protected setSetpoint({ id, setpoint }: { readonly id: string; readonly setpoint: number }): void {
    const device = this.store.deviceById().get(id);
    if (device) this.store.setSetpoint([id], setpoint, `${device.name} → ${setpoint.toFixed(1)}°C`);
  }

  /** A camera on the plan opens its live feed. */
  protected openFeed(deviceId: string): void {
    const camera = this.store.cameraOfDevice(deviceId);
    if (camera) this.cameraId.set(camera.id);
    else this.toast.danger('No live feed', 'This camera is not connected to a video stream yet.');
  }

  protected lighting(room: Room) {
    return this.store.lighting(room.id);
  }

  protected rail(event: KeyboardEvent): void {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const floors = this.floors();
    const index = floors.findIndex((floor) => floor.id === this.store.floorId());
    const next = floors[Math.max(0, Math.min(floors.length - 1, index + (event.key === 'ArrowUp' ? -1 : 1)))];
    if (!next) return;
    this.store.setFloor(next.id);
    queueMicrotask(() => document.getElementById(`floor-${next.id}`)?.focus());
  }

  private syncUrl(): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { room: this.selectedId(), device: this.selection.pick()?.kind === 'device' ? this.selection.pick()!.id : null, layer: this.layer() === 'occupancy' ? null : this.layer() },
      replaceUrl: true,
    });
  }
}
