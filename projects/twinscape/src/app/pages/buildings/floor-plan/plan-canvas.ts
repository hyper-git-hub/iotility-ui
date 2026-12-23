import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { TsIcon } from '../../../shared/ui/icon';
import { TsFloorDeviceIcon } from '../../../shared/ui/floor-map/floor-device-icon';
import { buildFloorScene, SceneRoom } from '../../../shared/ui/floor-map/floor-map.layout';
import { floorDeviceType } from '../../../shared/ui/floor-map/floor-map.devices';
import { FloorMapTone } from '../../../shared/ui/floor-map/floor-map.model';
import { areaLabel, niceMetres } from '../../../shared/ui/floor-map/floor-map.rooms';
import { outlinePath, wallMiddle } from '../../../shared/ui/floor-map/floor-map.outline';
import { PlanImage } from '../workspace/sb-plan-store';
import { PLAN_UNITS_PER_METRE, planToFloorMap } from '../workspace/sb-floor-map';
import { usualCapacity } from '../workspace/sb.floor-plans';
import { SmartBuildingStore } from '../workspace/sb-store';
import { RoomShape } from '../workspace/sb.model';
import {
  FloorPlan,
  MIN_ROOM_H,
  MIN_ROOM_W,
  PLAN_H,
  PLAN_W,
  PlanDeviceType,
  PlanPoint,
  PlannedRoom,
  SnapLines,
  addCorner,
  addRoom,
  bendWall,
  moveCorner,
  moveRoom,
  moveWall,
  placeDevice,
  removeCorner,
  removeRoom,
  roomOutline,
  snapEdge,
  snapLines,
  snapSpan,
  stretchRoom,
  updateRoom,
} from '../workspace/sb.plans';
import { PlanEditor } from './plan-editor';

export type PlanTool = 'select' | 'room' | 'erase';
/** A new device of a type, or one from the tray, waiting for a click on the plan. */
export type Placing = { readonly type: PlanDeviceType } | { readonly id: string };
export const DEVICE_DRAG = 'application/x-twinscape-device';

type EdgeHandle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';
type Handle = EdgeHandle | `corner-${number}` | `wall-${number}`;
type Drag =
  | { readonly mode: 'pan'; readonly from: PlanPoint; readonly view: View }
  | { readonly mode: 'draw'; readonly from: PlanPoint; readonly lines: SnapLines }
  | { readonly mode: 'move'; readonly id: string; readonly offset: PlanPoint; readonly plan: FloorPlan; readonly lines: SnapLines }
  | { readonly mode: 'resize'; readonly id: string; readonly handle: Handle; readonly from: PlanPoint; readonly plan: FloorPlan; readonly lines: SnapLines }
  | { readonly mode: 'device'; readonly id: string; readonly plan: FloorPlan };

interface View {
  readonly x: number;
  readonly y: number;
  /** Screen pixels per plan unit. */
  readonly zoom: number;
}

const SHEET: RoomShape = { x: 0, y: 0, w: PLAN_W, h: PLAN_H };
const SNAP_PX = 8;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;
const CHIP = 24;
/** The scale bar spans about this share of the visible plan, like the map's. */
const SCALE_SHARE = 0.14;
/** Room names are set 12 units apart; the area goes on the line below them. */
const LINE_GAP = 14;
/** Two presses on the same handle within this many milliseconds add or remove a corner. */
const DOUBLE_PRESS_MS = 350;

/**
 * The drawing surface of the floor plan editor: draw, move and resize rooms over a scanned plan,
 * hang devices in them, zoom and pan. All changes go through `PlanEditor`.
 */
@Component({
  selector: 'app-plan-canvas',
  imports: [TsIcon, TsFloorDeviceIcon],
  templateUrl: './plan-canvas.html',
  styleUrl: './plan-canvas.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-ts-tone]': 'tone()', '(document:keydown)': 'onKey($event)', '(document:keyup.space)': 'spaceDown.set(false)' },
})
export class PlanCanvas {
  readonly image = input<PlanImage | null>(null);
  readonly tone = input<FloorMapTone>('midnight');
  readonly tool = model<PlanTool>('select');
  readonly placing = model<Placing | null>(null);
  readonly fileDropped = output<File>();

  protected readonly editor = inject(PlanEditor);
  private readonly store = inject(SmartBuildingStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly sheet = SHEET;
  protected readonly chip = CHIP;
  protected readonly size = signal({ w: 0, h: 0 });
  private readonly view = signal<View | null>(null);
  protected readonly spaceDown = signal(false);
  protected readonly draft = signal<RoomShape | null>(null);
  protected readonly guides = signal<SnapLines>({ x: [], y: [] });
  protected readonly dropping = signal(false);
  private drag: Drag | null = null;
  private lastPress: { readonly handle: Handle; readonly at: number } | null = null;

  private readonly fitted = computed<View>(() => {
    const { w, h } = this.size();
    const zoom = Math.max(MIN_ZOOM, Math.min((w - 48) / PLAN_W, (h - 48) / PLAN_H));
    return { zoom, x: (PLAN_W - w / zoom) / 2, y: (PLAN_H - h / zoom) / 2 };
  });
  private readonly current = computed(() => this.view() ?? this.fitted());
  protected readonly zoomLabel = computed(() => `${Math.round(this.current().zoom * 100)}%`);
  /** Plan units per screen pixel, so handles and guides keep their size at any zoom. */
  protected readonly px = computed(() => 1 / this.current().zoom);
  protected readonly atMax = computed(() => this.current().zoom >= MAX_ZOOM);
  protected readonly atMin = computed(() => this.current().zoom <= MIN_ZOOM);
  protected readonly viewBox = computed(() => {
    const { x, y, zoom } = this.current();
    const { w, h } = this.size();
    return `${x} ${y} ${w / zoom} ${h / zoom}`;
  });
  /** A round length of floor and its share of the visible width, as on the map. */
  protected readonly scaleBar = computed(() => {
    const visible = this.size().w / this.current().zoom;
    if (!visible) return null;
    const metres = niceMetres((visible * SCALE_SHARE) / PLAN_UNITS_PER_METRE);
    return { label: `${metres} m`, width: ((metres * PLAN_UNITS_PER_METRE) / visible) * 100 };
  });

  /** Labels and automatic device places come from the map itself, so the editor shows what will be published. */
  protected readonly scene = computed(() => buildFloorScene(planToFloorMap(this.store.floor(), this.editor.plan(), SHEET)));
  private readonly faulty = computed(() => new Set(this.editor.issues().flatMap((issue) => issue.roomIds ?? [])));
  protected readonly rooms = computed(() => {
    const labels = new Map(this.scene().rooms.map((room) => [room.id, room]));
    const selection = this.editor.selection();
    return this.editor.plan().rooms.map((room) => {
      const label = labels.get(room.id);
      return {
        id: room.id,
        name: room.name,
        path: outlinePath(roomOutline(room)),
        // The editor has no letter badges, so names move up to the wall.
        lines: (label?.lines ?? []).map((line) => (label?.badge && label.anchor === 'start' ? { ...line, x: label.badge.x - 12 } : line)),
        anchor: label?.anchor ?? 'start',
        area: this.areaLine(label),
        selected: selection?.id === room.id,
        faulty: this.faulty().has(room.id),
      };
    });
  });
  protected readonly devices = computed(() => {
    const places = this.scene().devices;
    const selection = this.editor.selection();
    return this.editor.plan().devices.flatMap((device) => {
      const place = device.position ?? places.get(device.id);
      return place ? [{ id: device.id, name: device.name, type: device.type, color: floorDeviceType(device.type).color, x: place.x, y: place.y, selected: selection?.id === device.id }] : [];
    });
  });

  protected readonly handles = computed(() => {
    const room = this.editor.room();
    if (!room || !this.editor.canEdit() || this.tool() !== 'select') return [];
    const { x, y, w, h } = room.shape;
    const at: Record<EdgeHandle, PlanPoint> = {
      nw: { x, y },
      n: { x: x + w / 2, y },
      ne: { x: x + w, y },
      e: { x: x + w, y: y + h / 2 },
      se: { x: x + w, y: y + h },
      s: { x: x + w / 2, y: y + h },
      sw: { x, y: y + h },
      w: { x, y: y + h / 2 },
    };
    if (!room.corners) return (Object.keys(at) as EdgeHandle[]).map((id) => ({ id: id as Handle, kind: 'box', ...at[id] }));
    // Any other shape is changed wall by wall and corner by corner.
    const points = roomOutline(room);
    const walls = points.map((point, index) => ({ id: `wall-${index}` as Handle, kind: 'wall', ...wallMiddle(point, points[(index + 1) % points.length]) }));
    return [...walls, ...points.map((point, index) => ({ id: `corner-${index}` as Handle, kind: 'corner', x: point.x, y: point.y }))];
  });

  protected readonly cursor = computed(() => {
    if (this.spaceDown()) return 'grab';
    if (this.placing()) return 'copy';
    return this.tool() === 'room' ? 'crosshair' : this.tool() === 'erase' ? 'not-allowed' : 'default';
  });

  constructor() {
    const observer = new ResizeObserver(([entry]) => this.size.set({ w: entry.contentRect.width, h: entry.contentRect.height }));
    afterNextRender(() => observer.observe(this.host.nativeElement));
    inject(DestroyRef).onDestroy(() => observer.disconnect());
    // A floor that is left mid-drag keeps its last saved state.
    effect(() => {
      this.store.floorId();
      untracked(() => {
        this.stopDrag();
        this.editor.cancelGesture();
        this.view.set(null);
      });
    });
  }

  /** "24.5 m²" under the room's name, from the same scene the map draws. */
  private areaLine(label: SceneRoom | undefined): { readonly x: number; readonly y: number; readonly text: string } | null {
    const last = label?.lines.at(-1);
    const text = label ? areaLabel(label.area, PLAN_UNITS_PER_METRE) : null;
    if (!label || !last || !text) return null;
    const x = label.badge && label.anchor === 'start' ? label.badge.x - 12 : last.x;
    return { x, y: last.y + LINE_GAP, text };
  }

  // ── View ───────────────────────────────────────────────────────────────────────────────────────

  protected zoomBy(factor: number, at?: PlanPoint): void {
    const view = this.current();
    const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, view.zoom * factor));
    const { w, h } = this.size();
    const point = at ?? { x: view.x + w / view.zoom / 2, y: view.y + h / view.zoom / 2 };
    const ratio = view.zoom / zoom;
    this.view.set({ zoom, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio });
  }

  protected fit(): void {
    this.view.set(null);
  }

  /** The wheel zooms around the pointer while it is over the plan, as on the map. */
  protected onWheel(event: WheelEvent): void {
    event.preventDefault();
    this.zoomBy(Math.exp(-event.deltaY * 0.005), this.toPlan(event));
  }

  private toPlan(event: MouseEvent): PlanPoint {
    const rect = this.host.nativeElement.getBoundingClientRect();
    const { x, y, zoom } = this.current();
    return { x: x + (event.clientX - rect.left) / zoom, y: y + (event.clientY - rect.top) / zoom };
  }

  // ── Pointer ────────────────────────────────────────────────────────────────────────────────────

  protected onDown(event: PointerEvent): void {
    if (this.drag) return;
    // A field being typed in saves first, and stops taking the canvas shortcuts.
    (document.activeElement as HTMLElement | null)?.blur();
    const target = event.target as Element;
    const point = this.toPlan(event);
    if (event.button === 1 || this.spaceDown()) return this.startDrag(event, { mode: 'pan', from: { x: event.clientX, y: event.clientY }, view: this.current() });
    if (event.button !== 0) return;
    const roomId = target.closest('[data-room]')?.getAttribute('data-room');
    const deviceId = target.closest('[data-device]')?.getAttribute('data-device');
    const plan = this.editor.plan();

    if (this.editor.canEdit()) {
      const handle = target.getAttribute('data-handle') as Handle | null;
      const room = this.editor.room();
      if (handle && room) {
        if (this.pressedTwice(handle)) return this.addOrRemoveCorner(handle);
        return this.startDrag(event, { mode: 'resize', id: room.id, handle, from: point, plan, lines: snapLines(plan, room.id) });
      }
      if (this.placing()) return this.drop(point);
      if (this.tool() === 'erase') return this.erase(roomId, deviceId);
      if (this.tool() === 'room') return this.startDrag(event, { mode: 'draw', from: point, lines: snapLines(plan) });
    }
    if (deviceId) {
      this.editor.selection.set({ kind: 'device', id: deviceId });
      // Its neighbours stay where they are shown instead of closing the gap it leaves.
      if (this.editor.canEdit()) this.startDrag(event, { mode: 'device', id: deviceId, plan: this.pinned(plan, deviceId) });
      return;
    }
    if (roomId) {
      this.editor.selection.set({ kind: 'room', id: roomId });
      const room = plan.rooms.find((entry) => entry.id === roomId);
      if (room && this.editor.canEdit()) this.startDrag(event, { mode: 'move', id: roomId, offset: { x: point.x - room.shape.x, y: point.y - room.shape.y }, plan, lines: snapLines(plan, roomId) });
      return;
    }
    this.editor.selection.set(null);
    this.startDrag(event, { mode: 'pan', from: { x: event.clientX, y: event.clientY }, view: this.current() });
  }

  protected onMove(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag) return;
    const point = this.toPlan(event);
    const reach = SNAP_PX * this.px();
    switch (drag.mode) {
      case 'pan':
        this.view.set({ ...drag.view, x: drag.view.x - (event.clientX - drag.from.x) / drag.view.zoom, y: drag.view.y - (event.clientY - drag.from.y) / drag.view.zoom });
        return;
      case 'draw': {
        const ends = [drag.from, point].map(({ x, y }) => ({ x: within(snapEdge(x, drag.lines.x, reach), PLAN_W), y: within(snapEdge(y, drag.lines.y, reach), PLAN_H) }));
        this.draft.set({ x: Math.min(ends[0].x, ends[1].x), y: Math.min(ends[0].y, ends[1].y), w: Math.abs(ends[1].x - ends[0].x), h: Math.abs(ends[1].y - ends[0].y) });
        return this.showGuides(drag.lines, this.draft());
      }
      case 'move': {
        const room = drag.plan.rooms.find((entry) => entry.id === drag.id);
        if (!room) return;
        const x = snapSpan(point.x - drag.offset.x, room.shape.w, drag.lines.x, reach, PLAN_W);
        const y = snapSpan(point.y - drag.offset.y, room.shape.h, drag.lines.y, reach, PLAN_H);
        this.editor.preview(moveRoom(drag.plan, drag.id, x, y));
        return this.showGuides(drag.lines, { ...room.shape, x, y });
      }
      case 'resize': {
        const room = drag.plan.rooms.find((entry) => entry.id === drag.id);
        if (!room) return;
        if (drag.handle.startsWith('corner-') || drag.handle.startsWith('wall-')) {
          const next = this.reshaped(room, drag, point, event.altKey, reach);
          if (next) this.editor.preview(updateRoom(drag.plan, drag.id, next));
          return;
        }
        const shape = this.resized(room.shape, drag.handle, point, drag.lines, reach);
        this.editor.preview(updateRoom(drag.plan, drag.id, stretchRoom(room, shape)));
        return this.showGuides(drag.lines, shape);
      }
      case 'device':
        this.editor.preview(placeDevice(drag.plan, drag.id, point));
    }
  }

  protected onUp(): void {
    const { drag } = this;
    const draft = this.draft();
    this.stopDrag();
    if (drag?.mode === 'draw') {
      if (draft && draft.w >= MIN_ROOM_W && draft.h >= MIN_ROOM_H) this.createRoom(draft);
    } else if (drag && drag.mode !== 'pan') {
      this.editor.finishGesture();
    }
  }

  protected onCancel(): void {
    this.stopDrag();
    this.editor.cancelGesture();
  }

  private startDrag(event: PointerEvent, drag: Drag): void {
    this.drag = drag;
    event.preventDefault();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
  }

  private stopDrag(): void {
    this.drag = null;
    this.draft.set(null);
    this.guides.set({ x: [], y: [] });
  }

  /** A corner moves to the pointer; a wall moves along with it, or curves through it while Alt is held. */
  private reshaped(room: PlannedRoom, drag: Extract<Drag, { mode: 'resize' }>, point: PlanPoint, curve: boolean, reach: number): ReturnType<typeof moveCorner> {
    const index = Number(drag.handle.split('-')[1]);
    const snapped = (at: PlanPoint) => ({ x: Math.round(within(snapEdge(at.x, drag.lines.x, reach), PLAN_W)), y: Math.round(within(snapEdge(at.y, drag.lines.y, reach), PLAN_H)) });
    if (drag.handle.startsWith('corner-')) {
      const to = snapped(point);
      this.guides.set({ x: drag.lines.x.filter((at) => at === to.x), y: drag.lines.y.filter((at) => at === to.y) });
      return moveCorner(room, index, to);
    }
    this.guides.set({ x: [], y: [] });
    if (curve) return bendWall(room, index, point);
    // The wall's first corner snaps to the walls around, and the whole wall follows it.
    const start = roomOutline(room)[index];
    const to = snapped({ x: start.x + point.x - drag.from.x, y: start.y + point.y - drag.from.y });
    return moveWall(room, index, { x: to.x - start.x, y: to.y - start.y });
  }

  private pressedTwice(handle: Handle): boolean {
    const now = Date.now();
    const twice = this.lastPress?.handle === handle && now - this.lastPress.at < DOUBLE_PRESS_MS;
    this.lastPress = twice ? null : { handle, at: now };
    return twice;
  }

  /** A double press on a wall puts a corner in its middle; on a corner it takes the corner out. */
  private addOrRemoveCorner(handle: Handle): void {
    const room = this.editor.room();
    if (!room) return;
    const index = Number(handle.split('-')[1]);
    const next = handle.startsWith('wall-') ? addCorner(room, index) : handle.startsWith('corner-') ? removeCorner(room, index) : null;
    if (next) this.editor.commit(updateRoom(this.editor.plan(), room.id, next));
  }

  private resized({ x, y, w, h }: RoomShape, handle: Handle, point: PlanPoint, lines: SnapLines, reach: number): RoomShape {
    let [left, top, right, bottom] = [x, y, x + w, y + h];
    if (handle.includes('w')) left = Math.max(0, Math.min(right - MIN_ROOM_W, snapEdge(point.x, lines.x, reach)));
    if (handle.includes('e')) right = Math.min(PLAN_W, Math.max(left + MIN_ROOM_W, snapEdge(point.x, lines.x, reach)));
    if (handle.includes('n')) top = Math.max(0, Math.min(bottom - MIN_ROOM_H, snapEdge(point.y, lines.y, reach)));
    if (handle.includes('s')) bottom = Math.min(PLAN_H, Math.max(top + MIN_ROOM_H, snapEdge(point.y, lines.y, reach)));
    return { x: left, y: top, w: right - left, h: bottom - top };
  }

  /** Lines through the walls the room now lines up with. */
  private showGuides(lines: SnapLines, shape: RoomShape | null): void {
    if (!shape) return;
    const { x, y, w, h } = shape;
    this.guides.set({ x: lines.x.filter((at) => at === x || at === x + w), y: lines.y.filter((at) => at === y || at === y + h) });
  }

  private pinned(plan: FloorPlan, deviceId: string): FloorPlan {
    const roomId = plan.devices.find((device) => device.id === deviceId)?.roomId;
    const places = this.scene().devices;
    return {
      ...plan,
      devices: plan.devices.map((device) => {
        const place = places.get(device.id);
        return device.roomId !== roomId || device.position || !place ? device : { ...device, position: { x: Math.round(place.x), y: Math.round(place.y) } };
      }),
    };
  }

  private createRoom(shape: RoomShape): void {
    const plan = this.editor.plan();
    const id = this.editor.newRoomId();
    const names = new Set(plan.rooms.map((room) => room.name));
    const kind = this.editor.newRoomKind();
    let number = 1;
    while (names.has(`Room ${number}`)) number++;
    this.editor.commit(addRoom(plan, { id, name: `Room ${number}`, kind, capacity: usualCapacity(kind, shape), shape }));
    this.editor.selection.set({ kind: 'room', id });
  }

  private erase(roomId: string | null | undefined, deviceId: string | null | undefined): void {
    if (deviceId) this.removeDevice(deviceId);
    else if (roomId) this.editor.commit(removeRoom(this.editor.plan(), roomId));
    this.editor.selection.set(null);
  }

  private removeDevice(id: string): void {
    const plan = this.editor.plan();
    this.editor.commit({ ...plan, devices: plan.devices.filter((device) => device.id !== id) });
  }

  // ── Devices ────────────────────────────────────────────────────────────────────────────────────

  private drop(point: PlanPoint): void {
    const placing = this.placing();
    if (!placing) return;
    // A new type stays in hand for the next one; a device from the tray is done.
    if ('type' in placing) this.editor.addDevice(placing.type, point);
    else if (this.hang(placing.id, point)) this.placing.set(null);
  }

  private hang(id: string, point: PlanPoint): boolean {
    const plan = this.editor.plan();
    const next = placeDevice(plan, id, point);
    if (next === plan) return false;
    this.editor.commit(next);
    this.editor.selection.set({ kind: 'device', id });
    return true;
  }

  protected onDragOver(event: DragEvent): void {
    if (!this.editor.canEdit()) return;
    event.preventDefault();
    this.dropping.set(true);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dropping.set(false);
    if (!this.editor.canEdit()) return;
    const file = event.dataTransfer?.files[0];
    if (file) return this.fileDropped.emit(file);
    const payload = event.dataTransfer?.getData(DEVICE_DRAG);
    if (!payload) return;
    const placing = JSON.parse(payload) as Placing;
    if ('type' in placing) this.editor.addDevice(placing.type, this.toPlan(event));
    else this.hang(placing.id, this.toPlan(event));
  }

  // ── Keyboard ───────────────────────────────────────────────────────────────────────────────────

  protected onKey(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable], [role=dialog], .modal-panel')) return;
    const key = event.key.toLowerCase();
    if (key === 'escape') {
      this.onCancel();
      this.placing.set(null);
      this.tool.set('select');
      this.editor.selection.set(null);
      return;
    }
    if (!this.editor.canEdit()) return;
    if ((event.ctrlKey || event.metaKey) && (key === 'z' || key === 'y')) {
      event.preventDefault();
      if (key === 'y' || event.shiftKey) this.editor.redo();
      else this.editor.undo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const tool = ({ v: 'select', r: 'room', e: 'erase' } as const)[key];
    if (tool) {
      this.placing.set(null);
      this.tool.set(tool);
    } else if (key === ' ' && !target?.closest('button, a, [role=button]')) {
      event.preventDefault();
      this.spaceDown.set(true);
    } else if (key === 'delete' || key === 'backspace') {
      event.preventDefault();
      const selection = this.editor.selection();
      if (selection) this.erase(selection.kind === 'room' ? selection.id : null, selection.kind === 'device' ? selection.id : null);
    } else {
      this.nudge(event);
    }
  }

  private nudge(event: KeyboardEvent): void {
    const step = event.shiftKey ? 20 : 4;
    const by = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number] | undefined>)[event.key];
    const room = this.editor.room();
    const device = this.devices().find((entry) => entry.selected);
    if (!by || (!room && !device)) return;
    event.preventDefault();
    const plan = this.editor.plan();
    if (room) {
      const { x, y, w, h } = room.shape;
      this.editor.commit(moveRoom(plan, room.id, within(x + by[0], PLAN_W - w), within(y + by[1], PLAN_H - h)));
    } else if (device) {
      this.editor.commit(placeDevice(this.pinned(plan, device.id), device.id, { x: device.x + by[0], y: device.y + by[1] }));
    }
  }

  protected selectByKey(kind: 'room' | 'device', id: string, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.editor.selection.set({ kind, id });
  }
}

const within = (value: number, max: number) => Math.max(0, Math.min(max, value));
