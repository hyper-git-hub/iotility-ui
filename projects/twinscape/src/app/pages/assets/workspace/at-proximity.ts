import { Asset, AtAlert, Person, Zone, ZoneKind } from './at.model';

/** Work areas people share with forklifts on foot: a moving forklift there with people around is flagged. */
export const SHARED_ZONES: ReadonlySet<ZoneKind> = new Set<ZoneKind>(['receiving', 'picking', 'packing', 'shipping']);

/** Drivers ride the forklifts, so their being in the same zone is expected. */
export const isDriver = (person: Pick<Person, 'detail'>) => /forklift/i.test(person.detail);

/**
 * A moving forklift sharing a work zone with people on foot. BLE places tags to the zone, not the
 * metre, so this is "in the same zone", said as such, rather than a distance it can't measure.
 * One alert per forklift (its id is stable, so an operator's acknowledgement sticks).
 */
export function sharedZoneAlerts(
  vehicles: readonly Asset[],
  people: readonly Person[],
  zones: ReadonlyMap<string, Zone>,
  arrivedAt: (asset: Asset) => number,
): Omit<AtAlert, 'status' | 'handledBy' | 'note'>[] {
  const out: Omit<AtAlert, 'status' | 'handledBy' | 'note'>[] = [];
  for (const vehicle of vehicles) {
    if (vehicle.motion?.state !== 'moving') continue;
    const zone = zones.get(vehicle.zoneId);
    if (!zone || !SHARED_ZONES.has(zone.kind)) continue;
    const near = people.filter((person) => person.zoneId === zone.id && !isDriver(person));
    if (!near.length) continue;
    out.push({
      id: `proximity:${vehicle.id}`,
      kind: 'proximity',
      severity: 'high',
      title: `${vehicle.name} working near people`,
      detail: `${near.length} ${near.length === 1 ? 'person' : 'people'} on foot in ${zone.name} while it moves`,
      createdAt: Math.max(vehicle.motion.since ?? 0, arrivedAt(vehicle)),
      assetId: vehicle.id,
      zoneId: zone.id,
    });
  }
  return out;
}
