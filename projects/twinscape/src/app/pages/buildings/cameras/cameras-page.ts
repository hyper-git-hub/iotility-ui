import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { DropdownOption, FilterBar, FilterChangeEvent, FilterDropdown } from '@iotility/shared-ui';
import { TsPageHeader } from '../../../shared/ui/page-header/page-header';
import { TsSegmented } from '../../../shared/ui/segmented/segmented';
import { TsIcon } from '../../../shared/ui/icon';
import { TsCameraFeed } from '../../../shared/ui/camera-feed/camera-feed';
import { SmartBuildingStore } from '../workspace/sb-store';
import { Camera, sceneCrowd } from '../workspace/sb.cameras';
import { ago, grouped } from '../workspace/sb.format';
import { CameraViewer } from './camera-viewer';

type Wall = '2' | '3' | '4';
const WALLS: readonly Wall[] = ['2', '3', '4'];
const GRID = (n: number) => {
  const cells: string[] = [];
  const size = 18 / n;
  for (let row = 0; row < n; row++) for (let col = 0; col < n; col++) cells.push(`M${3 + col * size} ${3 + row * size}h${size - 1.5}v${size - 1.5}h-${size - 1.5}z`);
  return cells.join('');
};

/**
 * Live Cameras: every camera in the building on a video wall (2 × 2, 3 × 3 or 4 × 4 a page), filtered
 * by floor, type and status. A camera opens in the viewer with playback over the last 24 hours,
 * zoom, snapshots and its event history. Offline feeds say when their last picture arrived.
 */
@Component({
  selector: 'app-cameras-page',
  imports: [FilterBar, TsPageHeader, TsSegmented, TsIcon, TsCameraFeed, CameraViewer],
  templateUrl: './cameras-page.html',
  styleUrl: './cameras-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CamerasPage {
  protected readonly store = inject(SmartBuildingStore);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly grouped = grouped;

  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly search = signal('');
  protected readonly floor = signal('all');
  protected readonly type = signal('all');
  protected readonly status = signal('all');
  protected readonly wall = signal<Wall>('3');
  protected readonly page = signal(0);
  protected readonly openId = signal<string | null>(null);

  protected readonly wallOptions = WALLS.map((n) => ({ id: n, label: `${n} × ${n}`, icon: GRID(Number(n)) }));

  constructor() {
    effect(() => {
      const params = this.query();
      untracked(() => {
        this.floor.set(params.get('floor') ?? 'all');
        this.type.set(params.get('type') ?? 'all');
        this.status.set(params.get('status') ?? 'all');
        const wall = params.get('wall') as Wall | null;
        if (wall && WALLS.includes(wall)) this.wall.set(wall);
        this.openId.set(params.get('camera'));
      });
    });
    // A new filter or wall size starts from the first page.
    effect(() => {
      this.search();
      this.floor();
      this.type();
      this.status();
      this.wall();
      this.store.buildingSlug();
      untracked(() => this.page.set(0));
    });
    // Another building: its floors and cameras are different, so floor and open camera no longer apply.
    let building = this.store.buildingSlug();
    effect(() => {
      const next = this.store.buildingSlug();
      if (next === building) return;
      building = next;
      untracked(() => {
        this.floor.set('all');
        this.openId.set(null);
        this.syncUrl();
      });
    });
  }

  protected readonly counts = computed(() => {
    const cameras = this.store.cameras();
    const offline = cameras.filter((camera) => camera.status === 'offline').length;
    return {
      total: cameras.length,
      live: cameras.length - offline,
      offline,
      recording: cameras.filter((camera) => camera.recording && camera.status === 'live').length,
      security: cameras.filter((camera) => camera.kind === 'security').length,
    };
  });

  protected readonly dropdowns = computed<FilterDropdown[]>(() => {
    const withCameras = new Set(this.store.cameras().map((camera) => camera.floorId));
    const floors: DropdownOption[] = [
      { id: 'all', label: 'All floors' },
      ...this.store
        .siteFloors()
        .slice()
        .reverse()
        .filter((floor) => withCameras.has(floor.id))
        .map((floor) => ({ id: floor.id, label: floor.label })),
    ];
    const types: DropdownOption[] = [
      { id: 'all', label: 'All cameras' },
      { id: 'security', label: 'Security', description: 'Recorded to the NVR' },
      { id: 'analytics', label: 'People counting', description: 'Counts only, privacy masked' },
    ];
    const statuses: DropdownOption[] = [
      { id: 'all', label: 'Any status' },
      { id: 'live', label: 'Live' },
      { id: 'offline', label: 'Offline' },
    ];
    return [
      { id: 'floor', label: 'Floor', options: floors, selected: this.floor(), mode: 'single', searchable: true, width: '11rem' },
      { id: 'type', label: 'Type', options: types, selected: this.type(), mode: 'single', width: '12rem' },
      { id: 'status', label: 'Status', options: statuses, selected: this.status(), mode: 'single', width: '9.5rem' },
    ];
  });

  protected readonly filtered = computed(() => {
    const search = this.search().trim().toLowerCase();
    const floor = this.floor();
    const type = this.type();
    const status = this.status();
    return this.store.cameras().filter(
      (camera) =>
        (floor === 'all' || camera.floorId === floor) &&
        (type === 'all' || camera.kind === type) &&
        (status === 'all' || camera.status === status) &&
        (!search || `${camera.name} ${camera.id} ${camera.zone} ${this.store.floorLabel(camera.floorId)}`.toLowerCase().includes(search)),
    );
  });

  protected readonly pageSize = computed(() => Number(this.wall()) ** 2);
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.filtered().length / this.pageSize())));
  protected readonly shown = computed(() => {
    const size = this.pageSize();
    const page = Math.min(this.page(), this.pages() - 1);
    return this.filtered().slice(page * size, page * size + size);
  });
  protected readonly range = computed(() => {
    const total = this.filtered().length;
    if (!total) return '';
    const start = Math.min(this.page(), this.pages() - 1) * this.pageSize();
    return `${grouped(start + 1)}–${grouped(Math.min(total, start + this.pageSize()))} of ${grouped(total)}`;
  });
  protected readonly activeFilters = computed(() => [this.floor(), this.type(), this.status()].filter((value) => value !== 'all').length + (this.search() ? 1 : 0));

  /** Drawing-buffer width per tile: smaller tiles on denser walls. */
  protected readonly tileWidth = computed(() => ({ '2': 960, '3': 720, '4': 560 })[this.wall()]);

  protected readonly openCamera = computed(() => this.store.cameras().find((camera) => camera.id === this.openId()) ?? null);
  /** The viewer steps through what the wall is filtered to (or every camera, for a deep link outside it). */
  protected readonly viewerList = computed(() => {
    const open = this.openCamera();
    const list = this.filtered();
    return open && !list.some((camera) => camera.id === open.id) ? this.store.cameras() : list;
  });

  protected people(camera: Camera): number {
    if (camera.kind === 'analytics') return this.store.roomById().get(camera.roomId ?? '')?.people ?? 0;
    return sceneCrowd(camera, this.store.site().timeZone, this.store.now());
  }

  protected lostNote(camera: Camera): string {
    return camera.status === 'offline' ? `Last picture ${ago(camera.lastFrameAt, this.store.now())}` : '';
  }

  protected floorShort(camera: Camera): string {
    return this.store.floorById().get(camera.floorId)?.label ?? '';
  }

  protected filter(event: FilterChangeEvent): void {
    const value = event.option.id;
    if (event.id === 'floor') this.floor.set(value);
    if (event.id === 'type') this.type.set(value);
    if (event.id === 'status') this.status.set(value);
    this.syncUrl();
  }

  protected showOffline(): void {
    this.status.set(this.status() === 'offline' ? 'all' : 'offline');
    this.syncUrl();
  }

  protected setWall(value: string): void {
    this.wall.set(value as Wall);
    this.syncUrl();
  }

  protected clear(): void {
    this.search.set('');
    this.floor.set('all');
    this.type.set('all');
    this.status.set('all');
    this.syncUrl();
  }

  protected go(step: number): void {
    this.page.set(Math.max(0, Math.min(this.pages() - 1, this.page() + step)));
  }

  protected open(id: string | null): void {
    this.openId.set(id);
    this.syncUrl();
  }

  private syncUrl(): void {
    const value = (current: string) => (current === 'all' ? null : current);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        floor: value(this.floor()),
        type: value(this.type()),
        status: value(this.status()),
        wall: this.wall() === '3' ? null : this.wall(),
        camera: this.openId(),
      },
      replaceUrl: true,
    });
  }
}
