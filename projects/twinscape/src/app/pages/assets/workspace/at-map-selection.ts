import { Signal, computed, signal } from '@angular/core';
import { FindItem } from '../../../shared/find/find';
import { FloorMapFocus, FloorMapHighlight } from '../../../shared/ui/floor-map/floor-map.model';
import { Asset, Person, Zone, ZoneKind } from './at.model';
import { CONNECTIVITY, ago, categoryMeta } from './at.format';
import { AssetStore } from './at-store';
import { AtPrivacy } from './at-privacy';

/**
 * Map selection, shared by the live Command Center map and the Playback map. Pick a room, an area, an
 * asset or a person and the map isolates it: the rest greys out (in 2D and in three.js), the camera
 * frames it once, and the highlight then follows the asset or person as live or replayed positions
 * move it. The engine only turns a pick into a highlight and a focus request; where things are comes
 * from the page (live tracking or the replay timeline), and drawing is the floor map's job.
 */

export type MapPickKind = 'room' | 'area' | 'asset' | 'person';

export interface MapPick {
  readonly kind: MapPickKind;
  readonly id: string;
}

/** Group labels in the picker, in the order they are listed. */
export const PICK_GROUP: Readonly<Record<MapPickKind, string>> = { room: 'Rooms', area: 'Areas', asset: 'Assets', person: 'People' };
export const PICK_ORDER: readonly string[] = [PICK_GROUP.room, PICK_GROUP.area, PICK_GROUP.asset, PICK_GROUP.person];

/** Zones with walls and a door count as rooms; open floor (racking, docks, aisles, yards) as areas. */
const ROOM_KINDS: ReadonlySet<ZoneKind> = new Set<ZoneKind>(['office', 'breakroom', 'server', 'quality', 'workshop', 'pharmacy', 'theatre', 'icu', 'imaging', 'ward', 'store', 'reception', 'emergency']);

export function zonePickKind(zone: Zone): 'room' | 'area' {
  return ROOM_KINDS.has(zone.kind) ? 'room' : 'area';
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
 * The picker's rows for one floor's worth of things. Pass the assets and people as the map shows them
 * (live now, or where the replay has them), so details such as the zone match the map.
 */
export function mapPickItems(store: AssetStore, privacy: AtPrivacy, zones: readonly Zone[], assets: readonly Asset[], people: readonly Person[]): FindItem[] {
  const now = store.now();
  const count = new Map<string, number>();
  for (const asset of assets) count.set(asset.zoneId, (count.get(asset.zoneId) ?? 0) + 1);
  const place = (zone: Zone): FindItem => {
    const kind = zonePickKind(zone);
    const n = count.get(zone.id) ?? 0;
    return { id: pickKey({ kind, id: zone.id }), group: PICK_GROUP[kind], label: zone.name, detail: `${n} ${n === 1 ? 'asset' : 'assets'}`, icon: kind === 'room' ? 'door' : 'floorPlan', keywords: zone.kind };
  };
  return [
    ...zones.map(place),
    ...assets.map((asset): FindItem => {
      const meta = categoryMeta(store.kind(), asset.category);
      const seen = store.connectivity(asset);
      return {
        id: pickKey({ kind: 'asset', id: asset.id }),
        group: PICK_GROUP.asset,
        label: asset.name,
        detail: `${asset.tagId} · ${store.zoneName(asset.zoneId)}${seen === 'offline' ? ` · offline, seen ${ago(asset.lastSeenAt, now)}` : ''}`,
        icon: meta.icon,
        keywords: `${asset.tagId} ${asset.serial} ${meta.label} ${asset.model} ${CONNECTIVITY[seen].label}`,
        tone: seen === 'offline' ? 'muted' : undefined,
      };
    }),
    ...people.map((person): FindItem => ({
      id: pickKey({ kind: 'person', id: person.id }),
      group: PICK_GROUP.person,
      label: privacy.personLabel(person),
      detail: `${store.zoneName(person.zoneId)} · ${person.detail}`,
      icon: 'user',
      // Badge ids are always searchable; names only once they are shown.
      keywords: `${person.tagId} ${person.detail}${privacy.showNames() ? ` ${person.name}` : ''}`,
    })),
  ];
}

/**
 * One map's selection. `roomOf` says which room a picked asset or person is in right now (on the live
 * map, or at the replay's moment); it is read inside a computed, so the highlight follows them.
 */
export class AtMapSelection {
  readonly pick = signal<MapPick | null>(null);
  /** Camera requests: one per pick, never on a live update, so the view isn't yanked while you look. */
  readonly focus = signal<FloorMapFocus | null>(null);
  readonly key: Signal<string | null> = computed(() => (this.pick() ? pickKey(this.pick()!) : null));
  private seq = 0;

  constructor(private readonly roomOf: (pick: MapPick) => string | null) {}

  readonly highlight = computed<FloorMapHighlight | null>(() => {
    const pick = this.pick();
    if (!pick) return null;
    if (pick.kind === 'room' || pick.kind === 'area') return { rooms: [pick.id], devices: [] };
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
    if (pick) this.focus.set({ kind: pick.kind === 'room' || pick.kind === 'area' ? 'room' : 'device', id: pick.id, seq: ++this.seq });
  }
}
