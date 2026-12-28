import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { TsFloorDeviceIcon } from '../../../shared/ui/floor-map/floor-device-icon';
import { FLOOR_DEVICE_TYPES } from '../../../shared/ui/floor-map/floor-map.devices';
import { TsFloorMap } from '../../../shared/ui/floor-map/floor-map';
import { TsIcon, segmentIcon } from '../../../shared/ui/icon';
import { TsPageHeader } from '../../../shared/ui/page-header/page-header';
import { Segmented, Toaster } from '@iotility/shared-ui';
import { groundsSiteMap, planToFloorMap, plannedGroundsDevices } from '../workspace/sb-floor-map';
import { WorkspaceLinks } from '../workspace/sb-links';
import { LockedPdfError, PlanPdf, isPdf, openPlanPdf } from '../workspace/plan-pdf';
import { FloorPlanStore, PlanImage, readPlanImage, readPlanRooms } from '../workspace/sb-plan-store';
import { SmartBuildingStore } from '../workspace/sb-store';
import { usualCapacity } from '../workspace/sb.floor-plans';
import { ROOM_KIND_LABEL, count } from '../workspace/sb.format';
import { RoomCorner, RoomKind } from '../workspace/sb.model';
import { EMPTY_PLAN, PlanDeviceType, PlannedRoom, RoomShapeKind, RoomSide, archSide, isMeter, isUnplaced, lShape, removeRoom, replaceRooms, shapeKindOf, shapePreset, updateDevice, updateRoom } from '../workspace/sb.plans';
import { CopyFloorDialog } from './copy-floor-dialog';
import { DEVICE_DRAG, Placing, PlanCanvas, PlanTool } from './plan-canvas';
import { PdfPageDialog } from './pdf-page-dialog';
import { FloorStatus, PlanEditor, planDeviceLabel } from './plan-editor';
import { VersionsDialog } from './versions-dialog';
import { TsSelect } from '../../../shared/ui/select/select';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** Only one page is kept, as an image, so a PDF may be larger. */
const MAX_PDF_BYTES = 40 * 1024 * 1024;

type PlanView = 'draw' | 'preview';
type Panel = 'rooms' | 'devices';
type Dialog = 'copy' | 'versions' | null;

interface KindGroup {
  readonly label: string;
  readonly kinds: readonly RoomKind[];
}
const HOME_ROOMS: KindGroup = { label: 'Home', kinds: ['living', 'dining', 'kitchen', 'bedroom', 'bathroom', 'wardrobe', 'laundry', 'balcony', 'garage'] };
const WORK_ROOMS: KindGroup = { label: 'Workplace', kinds: ['office', 'meeting', 'open-plan', 'boardroom', 'focus', 'lobby', 'pantry', 'restroom', 'server'] };
const SHARED_ROOMS: KindGroup = { label: 'Any building', kinds: ['corridor', 'core', 'storage'] };
const GROUNDS_AREAS: KindGroup = { label: 'Grounds', kinds: ['lawn', 'road', 'path', 'plaza', 'parking', 'sports', 'water', 'trees', 'gate'] };
/** The boundary and building footprints come with the campus: they are moved and resized, never retyped or deleted. */
const FIXED_KINDS: ReadonlySet<RoomKind> = new Set<RoomKind>(['site', 'building']);
const STATUS_LABEL: Record<FloorStatus, string> = { empty: 'No plan', draft: 'Draft', live: 'Published' };
/** The shared map also draws the Indoor tracker's asset types; only building device types can be planned. */
const DEVICE_TYPES = (Object.keys(FLOOR_DEVICE_TYPES) as PlanDeviceType[]).filter((type) => !!planDeviceLabel(type));
/** A device list may name a type by its key or by the label shown here. */
const TYPE_BY_NAME: Readonly<Record<string, PlanDeviceType>> = Object.fromEntries(DEVICE_TYPES.flatMap((type) => [[type, type], [planDeviceLabel(type).toLowerCase(), type]]));

/**
 * The floor plan editor. One floor at a time: trace a scan or draw freely, hang the devices, check
 * it as it will look on the map, publish. A published floor is edited the same way: changes stay a
 * draft, so people keep seeing the last published plan until the new one is right.
 */
/** The shape buttons: a rectangle, an L with one corner cut out, or a starting shape for any other outline. */
type RoomShapeChoice = 'box' | RoomCorner | RoomShapeKind;

/** A rounded end turns clockwise each time it is picked again. */
const nextArchSide = (side: RoomSide | null): RoomSide => (side ? ({ n: 'e', e: 's', s: 'w', w: 'n' } as const)[side] : 'n');

@Component({
  selector: 'app-floor-plan-builder-page',
  imports: [TsPageHeader, Segmented, TsIcon, TsFloorMap, TsFloorDeviceIcon, PlanCanvas, CopyFloorDialog, VersionsDialog, PdfPageDialog, TsSelect],
  templateUrl: './floor-plan-builder-page.html',
  styleUrl: './floor-plan-builder-page.css',
  providers: [PlanEditor],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FloorPlanBuilderPage {
  protected readonly store = inject(SmartBuildingStore);
  protected readonly editor = inject(PlanEditor);
  protected readonly links = inject(WorkspaceLinks);
  private readonly plans = inject(FloorPlanStore);
  private readonly toast = inject(Toaster);
  private readonly fileInput = viewChild.required<ElementRef<HTMLInputElement>>('fileInput');
  private readonly floorStrip = viewChild<ElementRef<HTMLElement>>('floorStrip');

  protected readonly count = count;
  protected readonly planDeviceLabel = planDeviceLabel;
  protected readonly statusLabel = STATUS_LABEL;
  protected readonly kindLabel = ROOM_KIND_LABEL;
  /** What the building is used for comes first. */
  protected readonly kindGroups = computed(() => {
    if (this.editor.campus()) return [GROUNDS_AREAS];
    return this.store.site().residential ? [HOME_ROOMS, WORK_ROOMS, SHARED_ROOMS] : [WORK_ROOMS, HOME_ROOMS, SHARED_ROOMS];
  });
  protected readonly isFixed = (room: PlannedRoom) => FIXED_KINDS.has(room.kind);
  protected readonly deviceTypes = DEVICE_TYPES;
  protected readonly deviceTypeOptions = DEVICE_TYPES.map((id) => ({ id, label: planDeviceLabel(id) }));
  /** Room kinds flattened for the picker; the group shows as each option's second line. */
  protected readonly kindOptions = computed(() =>
    this.kindGroups().flatMap((group) => group.kinds.map((kind) => ({ id: kind, label: ROOM_KIND_LABEL[kind], description: group.label }))),
  );
  protected readonly shapes: readonly { readonly id: RoomShapeChoice; readonly label: string }[] = [
    { id: 'box', label: 'Rectangle' },
    { id: 'nw', label: 'L-shape, top left cut out' },
    { id: 'ne', label: 'L-shape, top right cut out' },
    { id: 'sw', label: 'L-shape, bottom left cut out' },
    { id: 'se', label: 'L-shape, bottom right cut out' },
    { id: 'triangle', label: 'Triangle' },
    { id: 'round', label: 'Round' },
    { id: 'arch', label: 'Rounded end: click again to turn it' },
    { id: 'free', label: 'Free shape: move every corner and wall' },
  ];
  protected readonly viewOptions = [
    { id: 'draw', label: 'Draw', ...segmentIcon('edit') },
    { id: 'preview', label: 'Preview', ...segmentIcon('eye') },
  ];
  protected readonly panelOptions = computed(() => [
    { id: 'rooms', label: `Rooms ${this.editor.plan().rooms.length || ''}`.trim() },
    { id: 'devices', label: `Devices ${this.editor.plan().devices.length || ''}`.trim() },
  ]);

  protected readonly tool = signal<PlanTool>('select');
  protected readonly placing = signal<Placing | null>(null);
  protected readonly view = signal<PlanView>('draw');
  /** One plan colour for drawing and preview, picked in either. */
  protected readonly panel = signal<Panel>('rooms');
  protected readonly dialog = signal<Dialog>(null);
  protected readonly image = signal<PlanImage | null>(null);
  protected readonly finding = signal(false);
  /** The PDF whose page is being picked. */
  protected readonly pdf = signal<PlanPdf | null>(null);
  protected readonly readingPdf = signal(false);
  protected readonly choosingPage = computed(() => ((this.pdf()?.pages ?? 0) > 1 ? this.pdf() : null));
  protected readonly importIssues = signal<readonly string[]>([]);

  protected readonly floors = computed(() => (this.editor.campus() ? [this.editor.floor()] : this.store.siteFloors()).map((floor) => ({ ...floor, status: this.editor.statusOf(floor.id) })));
  protected readonly copySources = computed(() => this.floors().filter((floor) => floor.id !== this.editor.floorId() && floor.status !== 'empty'));
  protected readonly copyOptions = computed(() => this.copySources().map((floor) => ({ id: floor.id, label: floor.label })));
  protected readonly blank = computed(() => !this.image() && !this.editor.plan().rooms.length && this.tool() === 'select');
  protected readonly shapeKind = computed(() => {
    const room = this.editor.room();
    return room && shapeKindOf(room);
  });
  protected readonly preview = computed(() => planToFloorMap(this.editor.floor(), this.editor.campus() ? EMPTY_PLAN : this.editor.plan()));
  /** The grounds being edited, drawn as the campus map will show them. */
  protected readonly previewSite = computed(() => {
    const campus = this.editor.campus();
    return campus ? groundsSiteMap(campus, { plan: this.editor.plan(), devices: plannedGroundsDevices(this.editor.plan()) }, new Map(), null) : null;
  });
  protected readonly unplaced = computed(() => this.editor.plan().devices.filter(isUnplaced));
  protected readonly placed = computed(() => {
    const rooms = new Map(this.editor.plan().rooms.map((room) => [room.id, room.name]));
    return this.editor
      .plan()
      .devices.filter((device) => !isUnplaced(device))
      .map((device) => ({ ...device, place: (device.roomId && rooms.get(device.roomId)) || 'Whole floor' }));
  });
  protected readonly placingLabel = computed(() => {
    const placing = this.placing();
    if (!placing) return '';
    if ('type' in placing) return `Click in a room to add a ${planDeviceLabel(placing.type).toLowerCase()}`;
    return `Click where ${this.editor.plan().devices.find((device) => device.id === placing.id)?.name ?? 'the device'} hangs`;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.closePdf());
    effect(() => {
      const floorId = this.editor.floorId();
      untracked(() => {
        this.image.set(this.plans.image(floorId));
        this.editor.selection.set(null);
        this.placing.set(null);
        this.tool.set('select');
        this.importIssues.set([]);
      });
    });
    // What is picked on the plan opens in the panel.
    effect(() => {
      const kind = this.editor.selection()?.kind;
      if (kind) untracked(() => this.panel.set(kind === 'room' ? 'rooms' : 'devices'));
    });
    effect(() => {
      const index = this.floors().findIndex((floor) => floor.id === this.editor.floorId());
      const strip = this.floorStrip()?.nativeElement;
      const chip = strip?.children[index] as HTMLElement | undefined;
      if (strip && chip) strip.scrollTo({ left: chip.offsetLeft - (strip.clientWidth - chip.offsetWidth) / 2 });
    });
  }

  protected setView(id: string): void {
    this.view.set(id as PlanView);
    this.placing.set(null);
  }

  protected setPanel(id: string): void {
    this.panel.set(id as Panel);
    this.editor.selection.set(null);
  }

  protected setTool(tool: PlanTool): void {
    this.tool.set(tool);
    this.placing.set(null);
    this.view.set('draw');
    if (tool !== 'select') this.editor.selection.set(null);
  }

  // ── Rooms ──────────────────────────────────────────────────────────────────────────────────────

  protected renameRoom(event: Event): void {
    const name = value(event).trim();
    if (name) this.patchRoom({ name });
    else (event.target as HTMLInputElement).value = this.editor.room()?.name ?? '';
  }

  protected setKind(id: string): void {
    const room = this.editor.room();
    if (!room) return;
    const kind = id as RoomKind;
    // A capacity someone typed in stays.
    const usual = room.capacity === usualCapacity(room.kind, room.shape);
    this.patchRoom({ kind, capacity: usual ? usualCapacity(kind, room.shape) : room.capacity });
  }

  protected setCapacity(event: Event): void {
    this.patchRoom({ capacity: Math.max(0, Math.round(Number(value(event)) || 0)) });
  }

  protected setShape(kind: RoomShapeChoice): void {
    const room = this.editor.room();
    // A room already shaped by hand keeps its corners when asked to be a free shape.
    if (!room || (kind === 'free' && room.corners)) return;
    const corners = kind === 'box' ? undefined : kind.length === 2 ? lShape(room.shape, kind as RoomCorner) : shapePreset(room.shape, kind as RoomShapeKind, nextArchSide(archSide(room)));
    this.patchRoom({ corners });
  }

  private patchRoom(patch: Parameters<typeof updateRoom>[2]): void {
    const room = this.editor.room();
    if (room) this.editor.commit(updateRoom(this.editor.plan(), room.id, patch));
  }

  protected deleteRoom(id: string): void {
    this.editor.commit(removeRoom(this.editor.plan(), id));
    this.editor.selection.set(null);
  }

  protected deleteAllRooms(): void {
    const plan = this.editor.plan();
    this.editor.commit(replaceRooms(plan, []));
    this.editor.selection.set(null);
    this.placing.set(null);
    const kept = plan.devices.length ? ' The devices stay in the Devices list.' : '';
    this.toast.info(`${count(plan.rooms.length, 'room')} deleted`, `Undo brings them back.${kept}`);
  }

  // ── Devices ────────────────────────────────────────────────────────────────────────────────────

  protected pickUp(placing: Placing): void {
    const current = this.placing();
    const same = JSON.stringify(current) === JSON.stringify(placing);
    this.placing.set(same ? null : placing);
    this.tool.set('select');
    this.view.set('draw');
  }

  protected isPlacing(type: PlanDeviceType): boolean {
    const placing = this.placing();
    return !!placing && 'type' in placing && placing.type === type;
  }

  protected dragDevice(event: DragEvent, placing: Placing): void {
    event.dataTransfer?.setData(DEVICE_DRAG, JSON.stringify(placing));
  }

  protected renameDevice(event: Event): void {
    const device = this.editor.device();
    const name = value(event).trim();
    if (device && name) this.editor.commit(updateDevice(this.editor.plan(), device.id, { name }));
    else (event.target as HTMLInputElement).value = device?.name ?? '';
  }

  protected setDeviceType(id: string): void {
    const device = this.editor.device();
    const type = this.deviceTypes.find((t) => t === id);
    if (device && type) this.editor.commit(updateDevice(this.editor.plan(), device.id, { type }));
  }

  protected setDeviceId(event: Event): void {
    const device = this.editor.device();
    const id = value(event).trim();
    if (!device || id === device.id) return;
    if (!id || this.editor.plan().devices.some((entry) => entry.id === id)) {
      (event.target as HTMLInputElement).value = device.id;
      this.toast.warning('Device ID not changed', id ? `${id} is already on this floor.` : 'Every device needs an ID.');
      return;
    }
    this.editor.commit(updateDevice(this.editor.plan(), device.id, { id }));
    this.editor.selection.set({ kind: 'device', id });
  }

  protected takeOffPlan(id: string): void {
    this.editor.commit(updateDevice(this.editor.plan(), id, { roomId: null, position: undefined }));
  }

  protected deleteDevice(id: string): void {
    this.dropDevices([id]);
  }

  protected deleteDevices(devices: readonly { readonly id: string }[]): void {
    this.dropDevices(devices.map((device) => device.id));
    this.placing.set(null);
    this.toast.info(`${count(devices.length, 'device')} deleted`, 'Undo brings them back.');
  }

  private dropDevices(ids: readonly string[]): void {
    const plan = this.editor.plan();
    const dropped = new Set(ids);
    this.editor.commit({ ...plan, devices: plan.devices.filter((device) => !dropped.has(device.id)) });
    this.editor.selection.set(null);
  }

  protected readonly isMeter = isMeter;

  protected async importList(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const { devices, skipped } = this.editor.importDevices(await file.text(), TYPE_BY_NAME);
    this.importIssues.set(skipped);
    if (devices.length) this.toast.success(`${count(devices.length, 'device')} added`, devices.some(isUnplaced) ? 'Place the ones without a room on the plan.' : 'All of them are in their rooms.');
    else this.toast.warning('No devices added', 'Check the notes under the device list.');
  }

  protected downloadTemplate(): void {
    const csv = 'name,type,room,id\nReception lights,light,Reception,\nReception camera,occupancy-camera,Reception,CAM-001\nMain board,electricity-meter,,\n';
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'device-list.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── Plan image ─────────────────────────────────────────────────────────────────────────────────

  protected pickImage(): void {
    this.fileInput().nativeElement.click();
  }

  protected onPick(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) void this.useFile(file);
  }

  protected async useFile(file: File): Promise<void> {
    if (isPdf(file)) return this.openPdf(file);
    if (!file.type.startsWith('image/')) {
      this.toast.warning('Unsupported file', 'Choose a PDF, PNG, JPG or SVG floor plan.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      this.toast.warning('Image too large', 'Pick an image under 8 MB.');
      return;
    }
    await this.useImage(() => readPlanImage(file));
  }

  private async openPdf(file: File): Promise<void> {
    if (this.readingPdf()) return;
    if (file.size > MAX_PDF_BYTES) {
      this.toast.warning('PDF too large', 'Pick a PDF under 40 MB.');
      return;
    }
    const floorId = this.editor.floorId();
    this.readingPdf.set(true);
    try {
      const pdf = await openPlanPdf(file);
      if (floorId !== this.editor.floorId()) return void pdf.close();
      this.closePdf();
      this.pdf.set(pdf);
    } catch (error) {
      if (error instanceof LockedPdfError) this.toast.warning('PDF is locked', 'Save a copy without a password, then upload that.');
      else this.toast.warning('Could not read the PDF', 'Try another file, or export the plan as an image.');
    } finally {
      this.readingPdf.set(false);
    }
    if (this.pdf()?.pages === 1) await this.usePage(1);
  }

  protected async usePage(page: number): Promise<void> {
    const pdf = this.pdf();
    if (!pdf) return;
    this.pdf.set(null);
    this.readingPdf.set(true);
    try {
      await this.useImage(() => pdf.image(page).finally(() => this.readingPdf.set(false)));
    } finally {
      void pdf.close();
    }
  }

  protected closePdf(): void {
    void this.pdf()?.close();
    this.pdf.set(null);
  }

  private async useImage(read: () => Promise<PlanImage>): Promise<void> {
    const floorId = this.editor.floorId();
    try {
      const image = await read();
      this.plans.saveImage(floorId, image);
      if (floorId !== this.editor.floorId()) return;
      this.image.set(image);
      this.setTool('select');
      if (this.editor.plan().rooms.length) this.toast.success('Plan image added', 'Press Find rooms to replace the current rooms with the ones on the image.');
    } catch {
      this.toast.warning('Could not read the plan', 'Try another file.');
      return;
    }
    if (!this.editor.plan().rooms.length) await this.findRooms();
  }

  /** Draws the rooms for the user; a wrong guess is adjusted like any other room, or undone. */
  protected async findRooms(): Promise<void> {
    const image = this.image();
    if (!image || this.finding() || !this.editor.canEdit()) return;
    const floorId = this.editor.floorId();
    this.finding.set(true);
    try {
      // The search keeps the browser busy, so the message has to be on screen first.
      await new Promise((resolve) => setTimeout(resolve, 60));
      const found = await readPlanRooms(image);
      if (floorId !== this.editor.floorId()) return;
      if (found.length) {
        const replaced = this.editor.plan().rooms.length > 0;
        this.editor.useFoundRooms(found);
        this.setTool('select');
        this.toast.success(`${count(found.length, 'room')} found`, replaced ? 'They replace the old rooms. Undo brings those back.' : 'Check the walls, then name each room.');
      } else {
        this.setTool('room');
        this.toast.warning('No rooms found', 'The walls are not clear enough on this image. Drag over each room to trace it.');
      }
    } catch {
      this.toast.warning('Could not search the image', 'Drag over each room to trace it.');
    } finally {
      this.finding.set(false);
    }
  }

  protected setOpacity(event: Event): void {
    const image = this.image();
    if (!image) return;
    const next = { ...image, opacity: Number(value(event)) / 100 };
    this.image.set(next);
    if (event.type === 'change') this.plans.saveImage(this.editor.floorId(), next);
  }

  protected clearImage(): void {
    this.plans.saveImage(this.editor.floorId(), null);
    this.image.set(null);
  }

  // ── Publishing ─────────────────────────────────────────────────────────────────────────────────

  protected publish(): void {
    const { label } = this.editor.floor();
    if (this.editor.publish()) this.toast.success(`${label} published`, 'It now shows on the Building Map, Overview and Devices.');
  }

  protected publishAll(): void {
    const { published, held } = this.editor.publishAll();
    if (published) this.toast.success(`${count(published, 'floor')} published`, 'They now show on the Building Map, Overview and Devices.');
    if (held.length) this.toast.warning(`${count(held.length, 'floor')} not published`, `Fix the plan first: ${held.map((floor) => floor.short).join(', ')}.`);
  }

  protected discard(): void {
    const hadImage = !!this.image();
    this.editor.discard();
    this.editor.selection.set(null);
    this.clearImage();
    this.toast.info('Draft discarded', hadImage ? 'The plan image is removed too. Undo brings back the rooms and devices.' : 'Undo brings it back.');
  }

  protected restore(versionId: string): void {
    this.editor.restore(versionId);
    this.dialog.set(null);
    this.toast.info('Version opened as a draft', 'Publish it to make it live.');
  }

  protected onCopied(floors: number): void {
    this.dialog.set(null);
    this.toast.success(`Copied to ${count(floors, 'floor')}`, 'Open each one to adjust it, or publish them all.');
  }
}

const value = (event: Event) => (event.target as HTMLInputElement | HTMLSelectElement).value;
