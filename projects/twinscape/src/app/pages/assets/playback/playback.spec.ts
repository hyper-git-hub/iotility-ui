import { Movement, Zone } from '../workspace/at.model';
import { countUpTo, movesByAsset, pointInZone, zoneAt } from './playback';

const move = (assetId: string, at: number, fromZoneId: string, toZoneId: string): Movement => ({
  id: `${assetId}-${at}`,
  assetId,
  at,
  fromZoneId,
  toZoneId,
});

const zone = (id: string, x = 0, y = 0, w = 20, h = 10): Zone => ({ id, floorId: 'f1', name: id, kind: 'storage', x, y, w, h });

describe('playback', () => {
  describe('zoneAt', () => {
    const moves = [move('a', 100, 'dock', 'store'), move('a', 200, 'store', 'pick')];

    it('is where the first move started, before any move', () => {
      expect(zoneAt('pick', moves, 50)).toBe('dock');
    });

    it('follows each move once it has happened', () => {
      expect(zoneAt('pick', moves, 100)).toBe('store');
      expect(zoneAt('pick', moves, 150)).toBe('store');
      expect(zoneAt('pick', moves, 200)).toBe('pick');
      expect(zoneAt('pick', moves, 999)).toBe('pick');
    });

    it('is the current zone for an asset that never moved', () => {
      expect(zoneAt('yard', [], 150)).toBe('yard');
    });
  });

  it('groups moves per asset, oldest first', () => {
    const grouped = movesByAsset([move('a', 300, 'x', 'y'), move('b', 50, 'p', 'q'), move('a', 100, 'w', 'x')]);
    expect(grouped.get('a')!.map((item) => item.at)).toEqual([100, 300]);
    expect(grouped.get('b')!.length).toBe(1);
  });

  it('counts the items at or before a time', () => {
    const sorted = [{ at: 10 }, { at: 20 }, { at: 20 }, { at: 30 }];
    expect(countUpTo(sorted, 5)).toBe(0);
    expect(countUpTo(sorted, 20)).toBe(3);
    expect(countUpTo(sorted, 99)).toBe(4);
  });

  describe('pointInZone', () => {
    const asset = { id: 'forklift-1', zoneId: 'store', x: 7, y: 4 };

    it('uses the tracked position in the zone the asset is in now', () => {
      expect(pointInZone(asset, zone('store'))).toEqual({ x: 7, y: 4 });
    });

    it('places it inside any other zone, clear of the walls, the same way every time', () => {
      const dock = zone('dock', 40, 30, 12, 8);
      const point = pointInZone(asset, dock);
      expect(point.x).toBeGreaterThanOrEqual(43);
      expect(point.x).toBeLessThanOrEqual(49);
      expect(point.y).toBeGreaterThanOrEqual(32);
      expect(point.y).toBeLessThanOrEqual(36);
      expect(pointInZone(asset, dock)).toEqual(point);
    });
  });
});
