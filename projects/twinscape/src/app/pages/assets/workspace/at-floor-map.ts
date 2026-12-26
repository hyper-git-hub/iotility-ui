import { FloorMapData, FloorMapDevice, FloorMapFitting, FloorMapOverlay } from '../../../shared/ui/floor-map/floor-map.model';
import { AtFloor, Zone, ZoneKind } from './at.model';
import { AssetStore } from './at-store';
import { LIFECYCLE, POWER, categoryMeta } from './at.format';

export type AtMapLayer = 'assets' | 'people' | 'readers';

/** Facility plans are drawn in metres: a 100 × 60 hospital floor is 100 m by 60 m. */
const AT_UNITS_PER_METRE = 1;

/** Zone kinds the floor map knows how to furnish; the rest are drawn empty. */
const ROOM_KIND: Partial<Record<ZoneKind, string>> = { ward: 'bedroom', icu: 'bedroom', reception: 'lobby', workshop: 'office' };

/** Warehouse storage and picking zones get rows of racking with aisles between them. */
function racks(zone: Zone): FloorMapFitting[] {
  if (zone.kind !== 'storage' && zone.kind !== 'picking') return [];
  const rows = Math.max(1, Math.floor((zone.h - 6) / 7));
  return Array.from({ length: rows }, (_, row) => ({ kind: 'rack' as const, x: zone.x + 3, y: zone.y + 4 + row * 7, w: zone.w - 6, h: 2.2 }));
}

/** One facility floor as floor-map JSON: zones are rooms, tags and readers are devices at their positions. */
export function atFloorMap(store: AssetStore, floor: AtFloor, layers: ReadonlySet<AtMapLayer>): FloorMapData {
  const zones = store.zones().filter((zone) => zone.floorId === floor.id);
  const warehouse = store.kind() === 'warehouse';
  const devices: FloorMapDevice[] = [];
  if (layers.has('assets')) {
    for (const asset of store.assets()) {
      if (asset.floorId !== floor.id || asset.lifecycle === 'retired') continue;
      const state = store.connectivity(asset);
      devices.push({
        id: asset.id,
        name: asset.name,
        type: asset.power ? 'vehicle' : asset.critical ? 'asset-critical' : 'asset',
        icon: categoryMeta(store.kind(), asset.category).icon,
        roomId: asset.zoneId,
        position: { x: asset.x, y: asset.y },
        online: state !== 'missing',
        // Vehicles show ignition: a switched-off forklift's pin greys out.
        ...(asset.power ? { on: asset.power.state !== 'off', powerLabel: true } : {}),
        alarm: store.openAlerts().some((alert) => alert.assetId === asset.id && (alert.severity === 'critical' || alert.severity === 'high')),
        reading: `${asset.power ? POWER[asset.power.state].short : LIFECYCLE[asset.lifecycle].label}${asset.battery !== null ? ` · ${asset.battery}%` : ''}`,
      });
    }
  }
  if (layers.has('people')) {
    for (const person of store.people()) {
      if (person.floorId !== floor.id) continue;
      devices.push({
        id: person.id,
        name: person.name,
        type: 'person',
        roomId: person.zoneId,
        position: { x: person.x, y: person.y },
        online: true,
        alarm: store.openAlerts().some((alert) => alert.personId === person.id),
        reading: person.role === 'patient' ? person.detail : `Staff · ${person.detail}`,
      });
    }
  }
  if (layers.has('readers')) {
    for (const reader of store.readers()) {
      if (reader.floorId !== floor.id) continue;
      devices.push({ id: reader.id, name: reader.name, type: 'reader', roomId: reader.zoneId, position: { x: reader.x, y: reader.y }, online: reader.online, reading: reader.tech.toUpperCase() });
    }
  }
  return {
    id: floor.id,
    label: floor.label,
    extent: { x: 0, y: 0, w: floor.width, h: floor.height },
    rooms: zones.map((zone) => ({ id: zone.id, name: zone.name, kind: ROOM_KIND[zone.kind] ?? zone.kind, outline: { x: zone.x, y: zone.y, w: zone.w, h: zone.h } })),
    devices,
    unitsPerMetre: AT_UNITS_PER_METRE,
    ...(warehouse ? { fittings: zones.flatMap(racks) } : {}),
  };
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
      fill: alert ? '#ef4444' : '#22c55e',
      strength: alert ? 0.55 : 0.12 + (count / most) * 0.45,
      value: `${restricted.has(zone.id) ? 'Restricted · ' : ''}${count} ${count === 1 ? 'asset' : 'assets'}`,
      alert,
      restricted: restricted.has(zone.id),
    };
  }
  return out;
}
