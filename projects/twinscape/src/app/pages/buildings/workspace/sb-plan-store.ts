import { Injectable, inject, signal } from '@angular/core';
import { Toaster } from '@iotility/shared-ui';
import { FoundRoom, findRooms } from './plan-walls';
import { RoomCorner } from './sb.model';
import { FloorPlan, PLAN_H, PLAN_W, PlannedRoom, fromOutline, lShape, roomOutline } from './sb.plans';

export interface PlanVersion {
  readonly id: string;
  readonly at: number;
  readonly by: string;
  readonly plan: FloorPlan;
}

/** What is kept per floor. The newest version is the one that is live. */
export interface PlanRecord {
  readonly draft?: FloorPlan;
  readonly versions: readonly PlanVersion[];
}

export interface PlanImage {
  readonly src: string;
  readonly name: string;
  /** 0–1, so rooms stay readable on top of a busy scan. */
  readonly opacity: number;
}

const PLANS_KEY = 'twinscape:floor-plans';
const IMAGE_KEY = 'twinscape:plan-image:';
const MAX_VERSIONS = 6;
export const MAX_IMAGE_SIDE = 1600;
/** Enough to tell walls from thin lines, and small enough to search in a moment. */
const SEARCH_SIDE = 1000;
const NO_RECORD: PlanRecord = { versions: [] };

/**
 * Drafts, published versions and scanned plan images, by floor. Kept in this browser until a floor
 * plan API exists; that API replaces `load`, `save` and the image methods.
 */
@Injectable({ providedIn: 'root' })
export class FloorPlanStore {
  private readonly toast = inject(Toaster);
  private readonly state = signal<Readonly<Record<string, PlanRecord>>>(load());
  private warned = false;

  readonly records = this.state.asReadonly();

  record(floorId: string): PlanRecord {
    return this.state()[floorId] ?? NO_RECORD;
  }

  setDraft(floorId: string, draft: FloorPlan | undefined): void {
    this.patch({ [floorId]: { ...this.record(floorId), draft } });
  }

  /** Several floors at once, e.g. copying a typical level; saved in one go. */
  setDrafts(drafts: Readonly<Record<string, FloorPlan>>): void {
    this.patch(Object.fromEntries(Object.entries(drafts).map(([floorId, draft]) => [floorId, { ...this.record(floorId), draft }])));
  }

  /** Makes a plan the live version. `original` is what the floor had before its first edit, so it can be restored. */
  addVersion(floorId: string, plan: FloorPlan, by: string, original?: FloorPlan): void {
    const versions = this.record(floorId).versions;
    const now = Date.now();
    const first = !versions.length && original ? [{ id: `${floorId}:original`, at: now, by: 'Original', plan: original }] : versions;
    this.patch({ [floorId]: { draft: undefined, versions: [{ id: `${floorId}:${now}`, at: now, by, plan }, ...first].slice(0, MAX_VERSIONS) } });
  }

  image(floorId: string): PlanImage | null {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(IMAGE_KEY + floorId) ?? 'null');
      return parsed && typeof parsed === 'object' && 'src' in parsed ? (parsed as PlanImage) : null;
    } catch {
      return null;
    }
  }

  saveImage(floorId: string, image: PlanImage | null): void {
    if (image) this.write(IMAGE_KEY + floorId, image);
    else localStorage.removeItem(IMAGE_KEY + floorId);
  }

  private patch(records: Readonly<Record<string, PlanRecord>>): void {
    this.state.update((state) => ({ ...state, ...records }));
    this.write(PLANS_KEY, this.state());
  }

  private write(key: string, value: unknown): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      this.warned = false;
    } catch {
      if (!this.warned) this.toast.warning('Browser storage is full', 'This change works until you reload. Remove some plan images to make room.');
      this.warned = true;
    }
  }
}

/** Plans saved before rooms had corner points hold an L-shape as the size of its missing corner. */
function withCorners(_key: string, value: unknown): unknown {
  if (!value || typeof value !== 'object' || !('cut' in value)) return value;
  const { cut, ...room } = value as PlannedRoom & { readonly cut: { readonly corner: RoomCorner; readonly w: number; readonly h: number } };
  return { ...room, corners: lShape(room.shape, cut.corner, cut) };
}

function load(): Record<string, PlanRecord> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PLANS_KEY) ?? '{}', withCorners);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, PlanRecord>) : {};
  } catch {
    return {};
  }
}

/** Reads an uploaded plan and scales it down to what tracing needs, so it fits in browser storage. */
export async function readPlanImage(file: File): Promise<PlanImage> {
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    // An SVG without a size of its own reports none.
    const width = picture.naturalWidth || MAX_IMAGE_SIDE;
    const height = picture.naturalHeight || MAX_IMAGE_SIDE;
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is not available');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    return toPlanImage(canvas, file.name);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const toPlanImage = (canvas: HTMLCanvasElement, name: string): PlanImage => ({ src: canvas.toDataURL('image/webp', 0.82), name, opacity: 0.7 });

/** Rooms found on a plan image, placed the way the editor shows the image: whole and centred on the sheet. */
export async function readPlanRooms({ src }: PlanImage): Promise<FoundRoom[]> {
  const picture = new Image();
  picture.src = src;
  await picture.decode();
  const shrink = SEARCH_SIDE / Math.max(picture.naturalWidth, picture.naturalHeight);
  const w = Math.max(1, Math.round(picture.naturalWidth * shrink));
  const h = Math.max(1, Math.round(picture.naturalHeight * shrink));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is not available');
  context.drawImage(picture, 0, 0, w, h);
  const { data: pixels } = context.getImageData(0, 0, w, h);
  const gray = new Uint8ClampedArray(w * h).map((_, at) => pixels[at * 4] * 0.299 + pixels[at * 4 + 1] * 0.587 + pixels[at * 4 + 2] * 0.114);

  const scale = Math.min(PLAN_W / w, PLAN_H / h);
  const x = (edge: number) => Math.round((PLAN_W - w * scale) / 2 + edge * scale);
  const y = (edge: number) => Math.round((PLAN_H - h * scale) / 2 + edge * scale);
  return findRooms({ w, h, data: gray }).map((room) =>
    fromOutline(roomOutline(room).map((point) => ({ x: x(point.x), y: y(point.y), ...(point.bend && { bend: Math.round(point.bend * scale) }) }))),
  );
}
