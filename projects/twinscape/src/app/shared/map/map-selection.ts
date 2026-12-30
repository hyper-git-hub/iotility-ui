import { Signal, computed, signal } from '@angular/core';
import { FloorMapFocus, FloorMapHighlight } from '../ui/floor-map/floor-map.model';

/**
 * Map selection, shared by every live and replayed floor map. Pick a room, an area or a thing on the
 * map (an asset, a person, a building device) and the map isolates it: the rest greys out (in 2D and
 * in three.js), the camera frames it once, and the highlight then follows the thing as it moves. The
 * engine only turns a pick into a highlight and a focus request; where things are comes from the page,
 * and drawing is the floor map's job.
 */

/** Places (`room`, `area`) are highlighted on their own; anything else also lights the room it is in. */
export type MapPickKind = 'room' | 'area' | 'asset' | 'person' | 'device';

export interface MapPick {
  readonly kind: MapPickKind;
  readonly id: string;
}

/** Group labels in the picker, in the order they are listed. */
export const PICK_GROUP: Readonly<Record<MapPickKind, string>> = { room: 'Rooms', area: 'Areas', asset: 'Assets', person: 'People', device: 'Devices' };
export const PICK_ORDER: readonly string[] = [PICK_GROUP.room, PICK_GROUP.area, PICK_GROUP.device, PICK_GROUP.asset, PICK_GROUP.person];

export function isPlacePick(pick: MapPick): boolean {
  return pick.kind === 'room' || pick.kind === 'area';
}

export function pickKey(pick: MapPick): string {
  return `${pick.kind}:${pick.id}`;
}

export function parsePick(key: string | null | undefined): MapPick | null {
  const at = key?.indexOf(':') ?? -1;
  if (!key || at < 1) return null;
  const kind = key.slice(0, at) as MapPickKind;
  return kind in PICK_GROUP ? { kind, id: key.slice(at + 1) } : null;
}

/**
 * One map's selection. `roomOf` says which room a picked thing is in right now (on the live map, or at
 * the replay's moment); it is read inside a computed, so the highlight follows it.
 */
export class MapSelection {
  readonly pick = signal<MapPick | null>(null);
  /** Camera requests: one per pick, never on a live update, so the view isn't yanked while you look. */
  readonly focus = signal<FloorMapFocus | null>(null);
  readonly key: Signal<string | null> = computed(() => (this.pick() ? pickKey(this.pick()!) : null));
  /** The picked room or area, for the 3D view to turn round; null when nothing or a thing is picked. */
  readonly placeId: Signal<string | null> = computed(() => {
    const pick = this.pick();
    return pick && isPlacePick(pick) ? pick.id : null;
  });
  private seq = 0;

  constructor(private readonly roomOf: (pick: MapPick) => string | null) {}

  readonly highlight = computed<FloorMapHighlight | null>(() => {
    const pick = this.pick();
    if (!pick) return null;
    if (isPlacePick(pick)) return { rooms: [pick.id], devices: [] };
    const room = this.roomOf(pick);
    return { rooms: room ? [room] : [], devices: [pick.id] };
  });

  /** Isolate a pick (null shows everything). `fly` frames it; a click on the map itself doesn't need to. */
  select(pick: MapPick | null, fly = true): void {
    this.pick.set(pick);
    if (pick && fly) this.refocus();
  }

  /** Frame the current pick again, e.g. after its floor changed. */
  refocus(): void {
    const pick = this.pick();
    if (pick) this.focus.set({ kind: isPlacePick(pick) ? 'room' : 'device', id: pick.id, seq: ++this.seq });
  }
}
