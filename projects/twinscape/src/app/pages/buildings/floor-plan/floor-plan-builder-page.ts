import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, HostListener, inject, signal, untracked, viewChild } from '@angular/core';
import { TsPageHeader } from '../../../shared/ui/page-header/page-header';
import { TsSegmented } from '../../../shared/ui/segmented/segmented';
import { TsIcon } from '../../../shared/ui/icon';
import { Toaster } from '../../../shared/ui/toast/toaster';
import { SmartBuildingStore } from '../workspace/sb-store';
import { RoomKind } from '../workspace/sb.model';

/** The plan is authored in the same 1000 × 560 box the floor-plan viewer draws in. */
const WORLD_W = 1000;
const WORLD_H = 560;
/** Below this a drag is a mis-click, not a room. */
const MIN_W = 40;
const MIN_H = 30;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

type Tool = 'select' | 'room' | 'erase';

interface PlanShape {
  readonly id: string;
  readonly name: string;
  readonly kind: RoomKind;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly capacity: number;
}

interface Grab {
  readonly mode: 'draw' | 'move';
  readonly id: string | null;
  /** Pointer offset from the room's origin (move) or the drag start (draw). */
  readonly ox: number;
  readonly oy: number;
  readonly before: PlanShape[];
}

const KIND_LABEL: Record<RoomKind, string> = {
  office: 'Office',
  meeting: 'Meeting room',
  'open-plan': 'Open plan',
  lobby: 'Lobby',
  pantry: 'Pantry',
  restroom: 'Restroom',
  server: 'Server room',
  core: 'Core / lift',
  focus: 'Focus room',
  boardroom: 'Boardroom',
  corridor: 'Corridor',
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * The floor plan builder: a tool rail, the drawing surface and an inspector. Rooms are seeded
 * from the floor the workspace is on, then drawn, moved and edited locally with undo. The
 * image uploader is the headline act — a dropped plan is rendered as a 3D model (tilted,
 * extruded, shadowed) and Flat drops it back onto the drawing surface.
 */
@Component({
  selector: 'app-floor-plan-builder-page',
  imports: [TsPageHeader, TsSegmented, TsIcon],
  templateUrl: './floor-plan-builder-page.html',
  styleUrl: './floor-plan-builder-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FloorPlanBuilderPage {
  private readonly store = inject(SmartBuildingStore);
  private readonly toast = inject(Toaster);
  private readonly worldEl = viewChild<ElementRef<HTMLElement>>('stage');
  private readonly surfaceEl = viewChild<ElementRef<HTMLElement>>('surface');
  private readonly fileInput = viewChild.required<ElementRef<HTMLInputElement>>('fileInput');

  protected readonly world = { w: WORLD_W, h: WORLD_H };
  protected readonly kindOptions = (Object.keys(KIND_LABEL) as RoomKind[]).map((id) => ({ id, label: KIND_LABEL[id] }));
  protected readonly viewOptions = [
    { id: 'flat', label: 'Flat', icon: 'M3 4h18v16H3z' },
    { id: '3d', label: '3D', icon: 'm12 3 9 5-9 5-9-5 9-5zM3 13l9 5 9-5' },
  ];

  protected readonly tool = signal<Tool>('select');
  protected readonly zoom = signal(1);
  protected readonly view3d = signal(false);
  protected readonly rooms = signal<PlanShape[]>([]);
  protected readonly selectedId = signal<string | null>(null);
  protected readonly draft = signal<PlanShape | null>(null);
  protected readonly image = signal<string | null>(null);
  protected readonly imageName = signal('');
  protected readonly dragging = signal(false);
  protected readonly past = signal<readonly PlanShape[][]>([]);
  protected readonly future = signal<readonly PlanShape[][]>([]);

  protected readonly selected = computed(() => this.rooms().find((room) => room.id === this.selectedId()) ?? null);
  protected readonly canUndo = computed(() => this.past().length > 0);
  protected readonly canRedo = computed(() => this.future().length > 0);
  protected readonly empty = computed(() => !this.image() && !this.rooms().length);
  protected readonly zoomPct = computed(() => `${Math.round(this.zoom() * this.fitScale() * 100)}%`);
  /** The 1000 × 560 world is scaled down to fit the stage on small screens. */
  protected readonly fitScale = signal(1);

  private grab: Grab | null = null;
  private dirty = false;
  private surfaceObserver: ResizeObserver | null = null;

  constructor() {
    // Reseed when the operator switches floors; the store's live simulation must not wipe edits.
    effect(() => {
      const floorId = this.store.floorId();
      untracked(() => this.reseed(floorId));
    });
    // The plan box is authored at a fixed size; shrink it whenever the stage is narrower.
    effect(() => {
      const surface = this.surfaceEl()?.nativeElement;
      if (!surface) return;
      this.surfaceObserver?.disconnect();
      const observer = new ResizeObserver(() => {
        const rect = surface.getBoundingClientRect();
        if (rect.width && rect.height) {
          this.fitScale.set(Math.min(1, (rect.width - 40) / WORLD_W, (rect.height - 40) / WORLD_H));
        }
      });
      observer.observe(surface);
      this.surfaceObserver = observer;
    });
  }

  ngOnDestroy(): void {
    this.surfaceObserver?.disconnect();
  }

  private reseed(floorId: string): void {
    const discarded = untracked(() => this.dirty);
    if (discarded) untracked(() => this.toast.info('Switched floor', 'Unsaved rooms on the previous floor were discarded.'));
    const seeded = untracked(() => this.store.floorRooms()).filter((room) => room.floorId === floorId);
    this.rooms.set(
      seeded.map((room) => ({
        id: room.id,
        name: room.name,
        kind: room.kind,
        x: room.shape.x,
        y: room.shape.y,
        w: room.shape.w,
        h: room.shape.h,
        capacity: room.capacity,
      })),
    );
    this.selectedId.set(null);
    this.draft.set(null);
    this.past.set([]);
    this.future.set([]);
    this.dirty = false;
  }

  // ── Tools, view and history ───────────────────────────────────────────────────────────────────

  protected setTool(tool: Tool): void {
    this.tool.set(tool);
    if (tool !== 'select') this.selectedId.set(null);
  }

  protected setView(id: string): void {
    this.view3d.set(id === '3d');
  }

  protected zoomIn(): void {
    this.zoom.set(Math.min(2.5, Math.round(this.zoom() * 1.25 * 100) / 100));
  }

  protected zoomOut(): void {
    this.zoom.set(Math.max(0.4, Math.round((this.zoom() / 1.25) * 100) / 100));
  }

  protected fit(): void {
    this.zoom.set(1);
  }

  protected undo(): void {
    const past = this.past();
    if (!past.length) return;
    this.future.update((stack) => [...stack, this.snapshot()]);
    this.rooms.set(past[past.length - 1].map((room) => ({ ...room })));
    this.past.update((stack) => stack.slice(0, -1));
    this.keepSelection();
  }

  protected redo(): void {
    const future = this.future();
    if (!future.length) return;
    this.past.update((stack) => [...stack, this.snapshot()]);
    this.rooms.set(future[future.length - 1].map((room) => ({ ...room })));
    this.future.update((stack) => stack.slice(0, -1));
    this.keepSelection();
  }

  protected save(): void {
    const count = this.rooms().length;
    this.dirty = false;
    this.toast.success(
      'Floor plan saved',
      `${count} ${count === 1 ? 'room' : 'rooms'} on ${this.store.floor().label}${this.image() ? ' · plan image attached' : ''}`,
    );
  }

  // ── Drawing surface ───────────────────────────────────────────────────────────────────────────

  protected stageDown(event: PointerEvent): void {
    if (this.view3d() || event.button !== 0) return;
    const roomEl = (event.target as HTMLElement).closest<HTMLElement>('[data-room]');
    const point = this.toWorld(event);
    if (!point) return;

    if (this.tool() === 'erase') {
      if (roomEl) this.removeRoom(roomEl.dataset['room'] ?? '');
      return;
    }

    if (this.tool() === 'room') {
      this.grab = { mode: 'draw', id: null, ox: point.x, oy: point.y, before: this.snapshot() };
      this.draft.set({ id: 'draft', name: '', kind: 'office', x: point.x, y: point.y, w: 0, h: 0, capacity: 0 });
      this.capture(event);
      return;
    }

    // Select: click a room to select it and start a drag; click empty space to deselect.
    if (!roomEl) {
      this.selectedId.set(null);
      return;
    }
    const id = roomEl.dataset['room'] ?? '';
    const room = this.rooms().find((entry) => entry.id === id);
    if (!room) return;
    this.selectedId.set(id);
    this.grab = { mode: 'move', id, ox: point.x - room.x, oy: point.y - room.y, before: this.snapshot() };
    this.capture(event);
  }

  protected stageMove(event: PointerEvent): void {
    const grab = this.grab;
    if (!grab || this.view3d()) return;
    const point = this.toWorld(event);
    if (!point) return;

    if (grab.mode === 'draw') {
      const draft = this.draft();
      if (!draft) return;
      this.draft.set({
        ...draft,
        x: Math.round(Math.min(grab.ox, point.x)),
        y: Math.round(Math.min(grab.oy, point.y)),
        w: Math.round(Math.abs(point.x - grab.ox)),
        h: Math.round(Math.abs(point.y - grab.oy)),
      });
      return;
    }

    const rooms = this.rooms();
    const index = rooms.findIndex((room) => room.id === grab.id);
    if (index < 0) return;
    const room = rooms[index];
    const x = Math.round(clamp(point.x - grab.ox, 0, WORLD_W - room.w));
    const y = Math.round(clamp(point.y - grab.oy, 0, WORLD_H - room.h));
    if (x === room.x && y === room.y) return;
    const next = rooms.slice();
    next[index] = { ...room, x, y };
    this.rooms.set(next);
  }

  protected stageUp(): void {
    const grab = this.grab;
    this.grab = null;
    if (!grab) return;

    if (grab.mode === 'draw') {
      const draft = this.draft();
      this.draft.set(null);
      if (draft && draft.w >= MIN_W && draft.h >= MIN_H) {
        const room: PlanShape = {
          id: `room-${Date.now().toString(36)}`,
          name: `Room ${this.rooms().length + 1}`,
          kind: 'office',
          x: draft.x,
          y: draft.y,
          w: draft.w,
          h: draft.h,
          capacity: 8,
        };
        this.rooms.update((list) => [...list, room]);
        this.commit(grab.before);
        this.selectedId.set(room.id);
      }
      return;
    }
    this.commit(grab.before);
  }

  private capture(event: PointerEvent): void {
    try {
      (event.currentTarget as HTMLElement | null)?.setPointerCapture?.(event.pointerId);
    } catch {
      /* synthetic or already-released pointers: dragging still works without capture */
    }
  }

  private toWorld(event: PointerEvent): { x: number; y: number } | null {
    const el = this.worldEl()?.nativeElement;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: clamp(((event.clientX - rect.left) / rect.width) * WORLD_W, 0, WORLD_W),
      y: clamp(((event.clientY - rect.top) / rect.height) * WORLD_H, 0, WORLD_H),
    };
  }

  // ── Room editing ──────────────────────────────────────────────────────────────────────────────

  protected deleteSelected(): void {
    const id = this.selectedId();
    if (id) this.removeRoom(id);
  }

  private removeRoom(id: string): void {
    if (!id) return;
    const before = this.snapshot();
    this.rooms.update((list) => list.filter((room) => room.id !== id));
    this.commit(before);
    if (this.selectedId() === id) this.selectedId.set(null);
  }

  protected renameSelected(event: Event): void {
    const name = (event.target as HTMLInputElement).value.trim();
    if (name) this.updateSelected({ name });
  }

  protected kindSelected(event: Event): void {
    this.updateSelected({ kind: (event.target as HTMLSelectElement).value as RoomKind });
  }

  protected capacitySelected(event: Event): void {
    this.updateSelected({ capacity: Math.max(0, Number((event.target as HTMLInputElement).value) || 0) });
  }

  private updateSelected(patch: Partial<PlanShape>): void {
    const id = this.selectedId();
    if (!id) return;
    const before = this.snapshot();
    this.rooms.update((list) => list.map((room) => (room.id === id ? { ...room, ...patch } : room)));
    this.commit(before);
  }

  // ── Image uploader ────────────────────────────────────────────────────────────────────────────

  protected pickImage(): void {
    this.fileInput().nativeElement.click();
  }

  protected onPick(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.takeFile(input.files?.[0]);
    input.value = '';
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(true);
  }

  protected onDragLeave(): void {
    this.dragging.set(false);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    this.takeFile(event.dataTransfer?.files?.[0]);
  }

  protected clearImage(): void {
    this.image.set(null);
    this.imageName.set('');
    this.view3d.set(false);
  }

  /** The upload is read as a data URL and lifted straight into the 3D preview. */
  private takeFile(file: File | null | undefined): void {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      this.toast.warning('Unsupported file', 'Choose a PNG, JPG or SVG floor plan.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      this.toast.warning('Image too large', 'Pick an image under 8 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      this.image.set(String(reader.result));
      this.imageName.set(file.name);
      this.view3d.set(true);
      this.toast.success('Plan image added', 'Rendered in 3D — switch to Flat to draw rooms.');
    };
    reader.onerror = () => this.toast.warning('Could not read the image', 'Try another file.');
    reader.readAsDataURL(file);
  }

  // ── Keyboard ──────────────────────────────────────────────────────────────────────────────────

  @HostListener('document:keydown', ['$event'])
  protected onKey(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (target && /^(input|textarea|select)$/i.test(target.tagName)) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (key === 'v') this.setTool('select');
    else if (key === 'r') this.setTool('room');
    else if (key === 'e') this.setTool('erase');
    else if ((event.key === 'Delete' || event.key === 'Backspace') && this.selectedId()) {
      event.preventDefault();
      this.deleteSelected();
    } else if (event.key === 'Escape') {
      this.selectedId.set(null);
      this.setTool('select');
    }
  }

  // ── History ───────────────────────────────────────────────────────────────────────────────────

  private snapshot(): PlanShape[] {
    return this.rooms().map((room) => ({ ...room }));
  }

  /** Records the state from before a gesture; no-op when nothing actually changed. */
  private commit(before: PlanShape[]): void {
    if (JSON.stringify(before) === JSON.stringify(this.rooms())) return;
    this.past.update((stack) => [...stack.slice(-49), before]);
    this.future.set([]);
    this.dirty = true;
  }

  private keepSelection(): void {
    const id = this.selectedId();
    if (id && !this.rooms().some((room) => room.id === id)) this.selectedId.set(null);
  }
}
