import { Zone } from '../workspace/at.model';
import { LAHORE_PACK } from './lahore.pack';
import { WAREHOUSE_PACK } from './warehouse.pack';

/** The zones with an outside or shared wall running through both points. */
const zonesOn = (zones: readonly Zone[], from: { x: number; y: number }, to: { x: number; y: number }) =>
  zones.filter(({ x, y, w, h }) =>
    from.x === to.x
      ? (from.x === x || from.x === x + w) && Math.min(from.y, to.y) >= y && Math.max(from.y, to.y) <= y + h
      : (from.y === y || from.y === y + h) && Math.min(from.x, to.x) >= x && Math.max(from.x, to.x) <= x + w,
  );

for (const pack of [WAREHOUSE_PACK, LAHORE_PACK]) {
  describe(`${pack.facility.name} floor plan`, () => {
    const [floor] = pack.floors;
    const openings = floor.openings ?? [];

    it('covers the whole floor without overlaps', () => {
      expect(pack.zones.reduce((sum, { w, h }) => sum + w * h, 0)).toBe(floor.width * floor.height);
      pack.zones.forEach((a, index) =>
        pack.zones.slice(index + 1).forEach((b) => expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).withContext(`${a.name} / ${b.name}`).toBeFalse()),
      );
    });

    it('puts doors in walls between two zones, and dock bays and windows in outside walls', () => {
      for (const { kind, from, to } of openings) {
        const outside = kind === 'dock' || kind === 'window';
        expect(zonesOn(pack.zones, from, to).length).withContext(`${kind} at ${from.x},${from.y}`).toBe(outside ? 1 : 2);
      }
    });

    it('lets people walk from any zone to any other', () => {
      const reached = new Set([pack.zones[0].id]);
      for (let grown = true; grown; ) {
        const before = reached.size;
        for (const { kind, from, to } of openings) {
          const sides = kind === 'dock' || kind === 'window' ? [] : zonesOn(pack.zones, from, to);
          if (sides.some((zone) => reached.has(zone.id))) sides.forEach((zone) => reached.add(zone.id));
        }
        grown = reached.size > before;
      }
      expect(pack.zones.filter((zone) => !reached.has(zone.id)).map((zone) => zone.name)).toEqual([]);
    });
  });
}
