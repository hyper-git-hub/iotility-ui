import { FindItem } from '../../../shared/find/find';
import { PICK_GROUP, pickKey } from '../../../shared/map/map-selection';
import { Asset, Person, Zone, ZoneKind } from './at.model';
import { CONNECTIVITY, ago, categoryMeta } from './at.format';
import { AssetStore } from './at-store';
import { AtPrivacy } from './at-privacy';

/** Zones with walls and a door count as rooms; open floor (racking, docks, aisles, yards) as areas. */
const ROOM_KINDS: ReadonlySet<ZoneKind> = new Set<ZoneKind>(['office', 'breakroom', 'server', 'quality', 'workshop', 'pharmacy', 'theatre', 'icu', 'imaging', 'ward', 'store', 'reception', 'emergency']);

export function zonePickKind(zone: Zone): 'room' | 'area' {
  return ROOM_KINDS.has(zone.kind) ? 'room' : 'area';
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
