import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TsPageHeader } from '../../../shared/ui/page-header/page-header';
import { TsFloorMap } from '../../../shared/ui/floor-map/floor-map';
import { SmartBuildingStore } from '../workspace/sb-store';
import { LAYER_OPTIONS, planRooms } from '../workspace/sb-plan';
import { CampusFigures, liveGroundsDevices, toFloorMap, toFloorMapLevels, toFloorMapSite, toFloorOverlays } from '../workspace/sb-floor-map';
import { groundsFloor } from '../workspace/sb.campus';
import { MapLayer, Room, Rule } from '../workspace/sb.model';
import { ago, airBand, count, grouped } from '../workspace/sb.format';
import { NoPlan } from '../workspace/no-plan';
import { WorkspaceLinks } from '../workspace/sb-links';
import { TsIcon } from '../../../shared/ui/icon';
import { RoomPanel } from './room-panel';
import { CameraViewer } from '../cameras/camera-viewer';
import { AlertDrawer } from '../alerts/alert-drawer';
import { RuleDraft, RuleEditor } from '../automations/rule-editor';
import { nextRunLabel } from '../automations/rule-schedule';
import { Drawer, Segmented, Toaster } from '@iotility/shared-ui';

type MapView = 'plan' | 'list';
const VIEW_OPTIONS = [
  { id: 'plan', label: 'Plan', icon: 'M4 4h16v16H4zM4 10h16M14 10v10' },
  { id: 'list', label: 'List', icon: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01' },
];
const LAYERS: MapLayer[] = ['occupancy', 'lighting', 'air'];

/**
 * Building Map: building → floor → room. The elevation rail picks a floor (with its live load), the
 * floor map shows its rooms and devices under one data layer, and selecting a room opens everything
 * about it. The list view carries the same rooms for keyboard users and for floors without a drawn plan.
 */
@Component({
  selector: 'app-building-map-page',
  imports: [TsPageHeader, TsFloorMap, Segmented, Drawer, TsIcon, NoPlan, RoomPanel, CameraViewer, AlertDrawer, RuleEditor],
  templateUrl: './building-map-page.html',
  styleUrl: './building-map-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BuildingMapPage {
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

    // Deep links (?room=…&layer=…) from the Overview, alerts and devices land on the right floor.
    effect(() => {
      const params = this.query();
      untracked(() => {
        const layer = params.get('layer') as MapLayer | null;
        if (layer && LAYERS.includes(layer)) this.layer.set(layer);
        if (params.get('view') === 'list') this.view.set('list');
        const roomId = params.get('room');
        const room = roomId ? this.store.roomById().get(roomId) : undefined;
        if (room) {
          if (room.buildingSlug !== this.store.buildingSlug()) this.store.setBuilding(room.buildingSlug);
          if (room.floorId !== this.store.floorId()) this.store.setFloor(room.floorId);
          // A link to a room opens its building, even when the map was left on the whole campus.
          this.store.wholeSite.set(false);
          this.selectedId.set(room.id);
        } else if (!roomId) {
          this.selectedId.set(null);
        }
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
  protected readonly site = computed(() => {
    const figures = new Map<string, CampusFigures>(
      this.store.portfolio().map((entry) => [entry.site.slug, { name: entry.site.short, floors: entry.floors.length, levels: toFloorMapLevels(entry.floors), devices: entry.devices, offline: entry.devices - entry.online, alerts: entry.alerts }]),
    );
    return toFloorMapSite(this.store.buildingSlug(), figures, (campus) => {
      const floorId = groundsFloor(campus).id;
      return { plan: this.store.planOf(floorId), devices: liveGroundsDevices(this.store.devicesOn(floorId)) };
    }, this.store.wholeSite());
  });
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

  protected select(id: string | null): void {
    this.selectedId.set(this.selectedId() === id ? null : id);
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
      queryParams: { room: this.selectedId(), layer: this.layer() === 'occupancy' ? null : this.layer() },
      replaceUrl: true,
    });
  }
}
