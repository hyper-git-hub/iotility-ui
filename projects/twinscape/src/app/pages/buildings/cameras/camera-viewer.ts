import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TsIcon } from '../../../shared/ui/icon';
import { TsCameraFeed } from '../../../shared/ui/camera-feed/camera-feed';
import { SmartBuildingStore } from '../workspace/sb-store';
import { WorkspaceLinks } from '../workspace/sb-links';
import { Camera, CameraEvent, SCENE_LABEL, cameraEvents, sceneCrowd } from '../workspace/sb.cameras';
import { ago, clock, stamp } from '../workspace/sb.format';
import { campusOfGrounds } from '../workspace/sb.campus';
import { Modal, Switch, Toaster } from '@iotility/shared-ui';

const DAY = 24 * 3600;
const ZOOMS = [1, 1.5, 2, 3, 4];

/**
 * One camera, large: live or played back from any moment in the last 24 hours, zoomed and panned,
 * snapshotted, with its event history beside it. ← and → step through the cameras the wall shows.
 */
@Component({
  selector: 'ts-camera-viewer',
  imports: [RouterLink, Modal, TsIcon, Switch, TsCameraFeed],
  templateUrl: './camera-viewer.html',
  styleUrl: './camera-viewer.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CameraViewer {
  readonly camera = input<Camera | null>(null);
  readonly cameras = input<readonly Camera[]>([]);
  /** Off when the viewer opens over the Command Center map, which already shows the room. */
  readonly mapLink = input(true);
  readonly select = output<string>();
  readonly closed = output<void>();
  protected readonly onGrounds = (floorId: string): boolean => !!campusOfGrounds(floorId);

  protected readonly store = inject(SmartBuildingStore);
  protected readonly links = inject(WorkspaceLinks);
  private readonly toast = inject(Toaster);
  private readonly feed = viewChild<TsCameraFeed>('feed');
  private readonly stage = viewChild<ElementRef<HTMLElement>>('stage');
  protected readonly ago = ago;
  protected readonly sceneLabel = SCENE_LABEL;

  /** The camera on screen; kept while the dialog closes so its content doesn't vanish mid-animation. */
  protected readonly view = signal<Camera | null>(null);
  /** Playback position in seconds before now (0 = live). */
  protected readonly offset = signal(0);
  protected readonly zoomIndex = signal(0);
  protected readonly panX = signal(0);
  protected readonly panY = signal(0);
  protected readonly zoom = computed(() => ZOOMS[this.zoomIndex()]);
  protected readonly canFullscreen = typeof document !== 'undefined' && !!document.fullscreenEnabled;
  private drag: { x: number; y: number; panX: number; panY: number } | null = null;

  constructor() {
    effect(() => {
      const camera = this.camera();
      untracked(() => {
        if (!camera) return;
        const previous = this.view();
        this.view.set(camera);
        if (previous?.id !== camera.id) {
          this.offset.set(0);
          this.zoomIndex.set(0);
          this.panX.set(0);
          this.panY.set(0);
        }
      });
    });
  }

  private readonly minute = computed(() => Math.floor(this.store.now() / 60_000) * 60_000);
  protected readonly timeZone = computed(() => this.store.site().timeZone);
  protected readonly index = computed(() => this.cameras().findIndex((camera) => camera.id === this.view()?.id));
  protected readonly canPlayback = computed(() => !!this.view()?.recording);

  protected readonly people = computed(() => {
    const camera = this.view();
    if (!camera) return 0;
    if (camera.kind === 'analytics') return this.store.roomById().get(camera.roomId ?? '')?.people ?? 0;
    return sceneCrowd(camera, this.timeZone(), this.store.now() + this.offset() * 1000);
  });

  protected readonly events = computed<CameraEvent[]>(() => {
    const camera = this.view();
    return camera ? cameraEvents(camera, this.timeZone(), this.minute()) : [];
  });
  protected readonly ticks = computed(() => {
    const start = this.minute() - DAY * 1000;
    return this.events().map((event) => ({ kind: event.kind, left: ((event.at - start) / (DAY * 1000)) * 100 }));
  });
  /** Hour marks under the timeline, in the building's local time. */
  protected readonly hours = computed(() => {
    const now = this.minute();
    return [24, 18, 12, 6].map((back) => ({ left: ((DAY - back * 3600) / DAY) * 100, label: clock(now - back * 3600_000, this.timeZone()) }));
  });

  protected readonly position = computed(() => {
    const offset = this.offset();
    if (!offset) return 'Live';
    const at = this.store.now() + offset * 1000;
    return `${stamp(at, this.timeZone())}:${new Intl.DateTimeFormat('en-GB', { timeZone: this.timeZone(), second: '2-digit' }).format(at).padStart(2, '0')}`;
  });

  protected readonly lostNote = computed(() => {
    const camera = this.view();
    return camera?.status === 'offline' ? `Last picture ${ago(camera.lastFrameAt, this.store.now())}` : '';
  });

  protected step(by: number): void {
    const list = this.cameras();
    if (list.length < 2) return;
    const next = list[(this.index() + by + list.length) % list.length];
    if (next) this.select.emit(next.id);
  }

  protected scrub(event: Event): void {
    this.offset.set(Math.min(0, Math.max(-DAY, Number((event.target as HTMLInputElement).value))));
  }

  protected goLive(): void {
    this.offset.set(0);
  }

  protected jump(event: CameraEvent): void {
    if (!this.canPlayback() || event.kind === 'offline') return;
    this.offset.set(Math.max(-DAY, Math.round((event.at - this.store.now()) / 1000) - 5));
  }

  protected zoomBy(delta: number): void {
    const next = Math.max(0, Math.min(ZOOMS.length - 1, this.zoomIndex() + delta));
    this.zoomIndex.set(next);
    if (next === 0) {
      this.panX.set(0);
      this.panY.set(0);
    }
  }

  protected pan(dx: number, dy: number): void {
    this.panX.set(clamp(this.panX() + dx));
    this.panY.set(clamp(this.panY() + dy));
  }

  protected grab(event: PointerEvent): void {
    if (this.zoom() <= 1 || event.button !== 0) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.drag = { x: event.clientX, y: event.clientY, panX: this.panX(), panY: this.panY() };
  }

  protected move(event: PointerEvent): void {
    if (!this.drag) return;
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    // Dragging moves the picture with the pointer, so the pan runs opposite to the drag.
    const spareX = (box.width * (this.zoom() - 1)) / 2;
    const spareY = (box.height * (this.zoom() - 1)) / 2;
    this.panX.set(clamp(this.drag.panX - (event.clientX - this.drag.x) / spareX));
    this.panY.set(clamp(this.drag.panY - (event.clientY - this.drag.y) / spareY));
  }

  protected release(): void {
    this.drag = null;
  }

  protected snapshot(): void {
    const camera = this.view();
    const data = this.feed()?.snapshot();
    if (!camera || !data) return;
    const link = document.createElement('a');
    const at = new Date(this.store.now() + this.offset() * 1000).toISOString().slice(0, 19).replace(/[:T]/g, '-');
    link.href = data;
    link.download = `${camera.id}_${at}.png`;
    link.click();
    this.toast.success('Snapshot saved', `${camera.name} · ${this.position()}`);
  }

  protected fullscreen(): void {
    const stage = this.stage()?.nativeElement;
    if (!stage || !this.canFullscreen) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.requestFullscreen();
  }

  protected setRecording(on: boolean): void {
    const camera = this.view();
    if (camera) this.store.setRecording(camera.id, on);
  }

  protected floorLabel(camera: Camera): string {
    return this.store.floorLabel(camera.floorId);
  }

  @HostListener('document:keydown', ['$event'])
  protected keys(event: KeyboardEvent): void {
    if (!this.camera() || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable], [role="switch"]')) return;
    if (event.key === 'ArrowRight') this.step(1);
    else if (event.key === 'ArrowLeft') this.step(-1);
    else if (event.key === '+' || event.key === '=') this.zoomBy(1);
    else if (event.key === '-') this.zoomBy(-1);
    else return;
    event.preventDefault();
  }
}

function clamp(value: number): number {
  return Math.max(-1, Math.min(1, value));
}
