import { Asset, Movement, Zone } from '../workspace/at.model';

/** Each asset's zone moves, oldest first. */
export function movesByAsset(moves: readonly Movement[]): Map<string, Movement[]> {
  const out = new Map<string, Movement[]>();
  for (const move of moves) {
    const list = out.get(move.assetId);
    if (list) list.push(move);
    else out.set(move.assetId, [move]);
  }
  for (const list of out.values()) list.sort((a, b) => a.at - b.at);
  return out;
}

/**
 * The zone an asset was in at `at`, from its moves (oldest first): where its last move by then took
 * it; before its first move, where that move started; with no moves at all, where it is now.
 */
export function zoneAt(currentZoneId: string, moves: readonly Movement[], at: number): string {
  let zone: string | null = null;
  for (const move of moves) {
    if (move.at <= at) {
      zone = move.toZoneId;
    } else {
      zone ??= move.fromZoneId;
      break;
    }
  }
  return zone ?? currentZoneId;
}

/** How many of `sorted` (oldest first) happened at or before `at`: binary search. */
export function countUpTo<T extends { readonly at: number }>(sorted: readonly T[], at: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid].at <= at) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** FNV-1a: a small, stable string hash for placing pins. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

/**
 * Where to draw an asset inside a zone. In the zone it is in now, its tracked position; elsewhere a
 * point derived from the asset and zone, so it lands in the same spot every time the replay passes.
 */
export function pointInZone(asset: Pick<Asset, 'id' | 'zoneId' | 'x' | 'y'>, zone: Zone): { x: number; y: number } {
  if (asset.zoneId === zone.id) return { x: asset.x, y: asset.y };
  const seed = hash(`${asset.id}@${zone.id}`);
  const fx = (seed % 1000) / 999;
  const fy = (Math.floor(seed / 1000) % 1000) / 999;
  const padX = Math.min(3, zone.w / 4);
  const padY = Math.min(3, zone.h / 4);
  return { x: zone.x + padX + fx * (zone.w - 2 * padX), y: zone.y + padY + fy * (zone.h - 2 * padY) };
}
