import { FloorDeviceState, FloorMapData, FloorMapDevice, FloorMapFitting, FloorMapModel, FloorMapOverlay } from '../../../shared/ui/floor-map/floor-map.model';
import { Asset, AtFloor, Zone, ZoneKind } from './at.model';
import { AssetStore } from './at-store';
import { MOTION, TECH, ago, categoryMeta, isVehicle } from './at.format';

export type AtMapLayer = 'assets' | 'people' | 'readers';

export interface AtDeviceOptions {
  /** Show people by name; otherwise as their role and badge (people are tracked privately by default). */
  readonly showNames?: boolean;
}

/**
 * An asset's state on the map, worst first: an urgent alert, then not seen, then a position the
 * tracker isn't sure of. Moving or standing still is not an exception, so neither changes the pin.
 */
export function atAssetState(store: AssetStore, asset: Asset): FloorDeviceState {
  if (store.openAlerts().some((alert) => alert.assetId === asset.id && (alert.severity === 'critical' || alert.severity === 'high'))) return 'alarm';
  const seen = store.connectivity(asset);
  if (seen === 'missing') return 'offline';
  if (seen === 'uncertain') return 'stale';
  return 'normal';
}

/** "Moving", or "Stationary · 2 h" once it has been at rest a while. */
export function motionLabel(store: AssetStore, asset: Asset, now: number): string {
  const motion = store.motion(asset);
  const label = MOTION[motion.state].label;
  return motion.state === 'stationary' && motion.since !== null && now - motion.since > 60_000 ? `${label} · ${ago(motion.since, now).replace(/ ago$/, '')}` : label;
}

/** Facility plans are drawn in metres: a 100 × 60 hospital floor is 100 m by 60 m. */
const AT_UNITS_PER_METRE = 1;

/** Zone kinds the floor map knows how to furnish; the rest are drawn empty. */
const ROOM_KIND: Partial<Record<ZoneKind, string>> = { ward: 'bedroom', icu: 'bedroom', reception: 'lobby', workshop: 'office' };

/** Rows of racking 7 m apart, with a cross aisle through the middle of a wide hall. */
function racks({ x, y, w, h }: Zone): FloorMapFitting[] {
  const rows = Math.max(1, Math.floor((h - 6) / 7));
  const gap = w > 36 ? 4 : 0;
  const run = gap ? (w - 6 - gap) / 2 : w - 6;
  return Array.from({ length: rows }, (_, row) => (gap ? [0, run + gap] : [0]).map((at) => ({ kind: 'rack' as const, x: x + 3 + at, y: y + 4 + row * 7, w: run, h: 2.2 }))).flat();
}

/** A row of work benches, a label printer after every second one. */
function benches({ x, w }: Zone, y: number): FloorMapFitting[] {
  const count = Math.max(1, Math.floor((w - 5) / 8));
  return Array.from({ length: count }, (_, index): FloorMapFitting[] => {
    const at = x + 3 + index * 8;
    return [{ kind: 'desk', x: at, y, w: 5.4, h: 2.6 }, ...(index % 2 === 0 ? [{ kind: 'printer' as const, x: at + 5.8, y: y + 0.3, w: 1.6, h: 2.1 }] : [])];
  }).flat();
}

/** What a warehouse zone is fitted out with, in metres. Docks, staging and charging stay clear for trucks. */
function warehouseFittings(zone: Zone): FloorMapFitting[] {
  const { x, y, w, h } = zone;
  switch (zone.kind) {
    case 'storage':
    case 'picking':
      return racks(zone);
    case 'packing':
      return [...(h >= 28 ? benches(zone, y + h / 2 - 1) : []), ...benches(zone, y + h - 5)];
    case 'quality':
      return benches(zone, y + h - 5.5);
    case 'workshop':
      return [...benches(zone, y + h - 5), { kind: 'rack', x: x + 2, y: y + 8, w: 9, h: 1.9 }];
    case 'office':
      return [
        ...[0, 1].flatMap((column) => [0, 1].map((row): FloorMapFitting => ({ kind: 'desk', x: x + 5 + column * 6.5, y: y + 5 + row * 4.6, w: 5.2, h: 2.5 }))),
        { kind: 'printer', x: x + w - 3, y: y + h - 3.6, w: 1.6, h: 2.1 },
        { kind: 'plants', x: x + 6, y: y + h - 2, w: 4.4, h: 1.1 },
      ];
    case 'breakroom':
      return [{ kind: 'table', x: x + 5, y: y + 5, w: 4, h: 3 }, { kind: 'table', x: x + 11, y: y + 5, w: 4, h: 3 }, { kind: 'sofa', x: x + 11, y: y + h - 3, w: 5, h: 1.8 }, { kind: 'plants', x: x + 5, y: y + h - 2, w: 4.4, h: 1.1 }];
    case 'server':
      return [4.5, 8.5].map((at) => ({ kind: 'cabinet' as const, x: x + 6, y: y + at, w: w - 9, h: 1.3 }));
    default:
      return [];
  }
}

/** Asset categories the 3D map has a model for; the others keep their chip. */
const CATEGORY_MODEL: Readonly<Record<string, FloorMapModel>> = { forklift: 'forklift', pallet: 'pallet', container: 'container' };

export function assetModel(asset: Pick<Asset, 'category'>): { model?: FloorMapModel } {
  const model = CATEGORY_MODEL[asset.category];
  return model ? { model } : {};
}

/** One facility floor as floor-map JSON: zones are rooms, tags and readers are devices at their positions. */
export function atFloorMap(store: AssetStore, floor: AtFloor, layers: ReadonlySet<AtMapLayer>, options: AtDeviceOptions = {}): FloorMapData {
  return { ...atFloorPlan(store, floor), devices: atFloorDevices(store, floor, layers, options) };
}

/**
 * The floor itself (zones as rooms, racking), without devices. It only changes with the facility's
 * zones, so a page can hand live devices to the map separately and the plan is laid out once.
 */
export function atFloorPlan(store: AssetStore, floor: AtFloor): FloorMapData {
  const zones = store.zones().filter((zone) => zone.floorId === floor.id);
  const warehouse = store.kind() === 'warehouse';
  return {
    id: floor.id,
    label: floor.label,
    extent: { x: 0, y: 0, w: floor.width, h: floor.height },
    rooms: zones.map((zone) => ({ id: zone.id, name: zone.name, kind: ROOM_KIND[zone.kind] ?? zone.kind, outline: { x: zone.x, y: zone.y, w: zone.w, h: zone.h } })),
    unitsPerMetre: AT_UNITS_PER_METRE,
    ...(warehouse ? { fittings: zones.flatMap(warehouseFittings), ...(floor.openings && { openings: floor.openings }) } : {}),
  };
}

/** The floor's live devices: tags, people and readers at their positions, by layer. */
export function atFloorDevices(store: AssetStore, floor: AtFloor, layers: ReadonlySet<AtMapLayer>, options: AtDeviceOptions = {}): FloorMapDevice[] {
  const devices: FloorMapDevice[] = [];
  const now = store.now();
  if (layers.has('assets')) {
    for (const asset of store.assets()) {
      if (asset.floorId !== floor.id || asset.lifecycle === 'retired') continue;
      const state = store.connectivity(asset);
      const tech = TECH[asset.tech];
      devices.push({
        id: asset.id,
        name: asset.name,
        type: isVehicle(asset) ? 'vehicle' : asset.critical ? 'asset-critical' : 'asset',
        icon: categoryMeta(store.kind(), asset.category).icon,
        ...assetModel(asset),
        roomId: asset.zoneId,
        position: { x: asset.x, y: asset.y },
        online: state !== 'missing',
        alarm: store.openAlerts().some((alert) => alert.assetId === asset.id && (alert.severity === 'critical' || alert.severity === 'high')),
        // Indoor tracking reports where a thing is and whether it moves; nothing else.
        reading: motionLabel(store, asset, now),
        state: atAssetState(store, asset),
        live: tech.live,
        ...(tech.live && tech.radius ? { accuracy: tech.radius } : {}),
        ...(tech.live ? {} : { seen: `Last read ${ago(asset.lastSeenAt, now)} in ${store.zoneName(asset.zoneId)}` }),
      });
    }
  }
  if (layers.has('people')) {
    for (const person of store.people()) {
      if (person.floorId !== floor.id) continue;
      const tech = TECH[person.tech];
      const role = person.role === 'patient' ? 'Patient' : 'Staff';
      const alarm = store.openAlerts().some((alert) => alert.personId === person.id);
      devices.push({
        id: person.id,
        // Private by default: a role and a badge, not a name, until names are switched on.
        name: options.showNames ? person.name : `${role} · ${person.tagId}`,
        type: 'person',
        // The model is a warehouse worker in a hard hat, so patients keep their chip.
        ...(person.role === 'staff' && store.kind() === 'warehouse' ? { model: 'worker' as const } : {}),
        roomId: person.zoneId,
        position: { x: person.x, y: person.y },
        online: true,
        alarm,
        state: alarm ? 'alarm' : 'normal',
        reading: person.role === 'patient' ? person.detail : `Staff · ${person.detail}`,
        live: tech.live,
        ...(tech.live && tech.radius ? { accuracy: tech.radius } : {}),
        ...(tech.live ? {} : { seen: `Last read ${ago(person.lastSeenAt, now)} in ${store.zoneName(person.zoneId)}` }),
      });
    }
  }
  if (layers.has('readers')) {
    for (const reader of store.readers()) {
      if (reader.floorId !== floor.id) continue;
      devices.push({ id: reader.id, name: reader.name, type: 'reader', roomId: reader.zoneId, position: { x: reader.x, y: reader.y }, online: reader.online, reading: reader.tech.toUpperCase() });
    }
  }
  return devices;
}

/** Zone shading: how many tracked assets are in each zone, red where something there needs attention. */
export function atZoneOverlays(store: AssetStore, floor: AtFloor): Record<string, FloorMapOverlay> {
  const counts = new Map<string, number>();
  for (const asset of store.activeAssets()) if (asset.floorId === floor.id) counts.set(asset.zoneId, (counts.get(asset.zoneId) ?? 0) + 1);
  const alerting = new Set(store.openAlerts().flatMap((alert) => (alert.zoneId && (alert.severity === 'critical' || alert.severity === 'high') ? [alert.zoneId] : [])));
  const restricted = new Set(store.safetyZones().flatMap((rule) => (rule.active && rule.rule === 'keep-out' ? rule.zoneIds : [])));
  const most = Math.max(1, ...counts.values());
  const out: Record<string, FloorMapOverlay> = {};
  for (const zone of store.zones()) {
    if (zone.floorId !== floor.id) continue;
    const count = counts.get(zone.id) ?? 0;
    const alert = alerting.has(zone.id);
    out[zone.id] = {
      // Calm map, loud exceptions: density is a quiet shade of the plan's own ink; only alerts are red.
      fill: alert ? 'var(--color-danger)' : 'var(--ink)',
      strength: alert ? 0.2 : 0.015 + (count / most) * 0.1,
      // An office or a break room with nothing tracked in it needs no count.
      value: [restricted.has(zone.id) ? 'Restricted' : '', count ? `${count} ${count === 1 ? 'asset' : 'assets'}` : ''].filter(Boolean).join(' · '),
      alert,
      restricted: restricted.has(zone.id),
    };
  }
  return out;
}
