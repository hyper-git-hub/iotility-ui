import { alongPath, clearOf, pathLength, routeThroughDoors } from './floor-3d.route';

const box = (id: string, x: number, y: number, w: number, h: number) => ({
  id, name: id, centre: { x: x + w / 2, y: y + h / 2 }, tint: null, alert: false, restricted: false, value: '',
  outline: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }],
});
/** Two rooms over a corridor, each with one door onto it; a third room has only a window. */
const PLAN = {
  rooms: [box('a', 0, 0, 50, 40), box('b', 50, 0, 50, 40), box('hall', 0, 40, 100, 20), box('sealed', 0, 60, 100, 40)],
  openings: [
    { kind: 'door' as const, from: { x: 20, y: 40 }, to: { x: 30, y: 40 } },
    { kind: 'door' as const, from: { x: 70, y: 40 }, to: { x: 80, y: 40 } },
    { kind: 'window' as const, from: { x: 40, y: 60 }, to: { x: 60, y: 60 } },
  ],
};

describe('floor 3D routes', () => {
  it('goes straight inside one room and through the doors between rooms', () => {
    expect(routeThroughDoors(PLAN, { x: 5, y: 5 }, { x: 40, y: 30 }, 2).length).toBe(2);
    expect(routeThroughDoors(PLAN, { x: 10, y: 10 }, { x: 90, y: 10 }, 2)).toEqual([{ x: 10, y: 10 }, { x: 25, y: 40 }, { x: 75, y: 40 }, { x: 90, y: 10 }]);
  });

  it('falls back to a straight line where no door leads', () => {
    expect(routeThroughDoors(PLAN, { x: 10, y: 10 }, { x: 50, y: 80 }, 2)).toEqual([{ x: 10, y: 10 }, { x: 50, y: 80 }]);
  });

  it('walks a path by share of its length', () => {
    const path = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 30 }];
    expect(pathLength(path)).toBe(40);
    expect(alongPath(path, 0.5)).toEqual({ at: { x: 10, y: 10 }, dx: 0, dy: 30 });
    expect(alongPath(path, 1).at).toEqual({ x: 10, y: 30 });
  });

  it('moves a spot out of a rack to its nearest side, and leaves a free one alone', () => {
    const rack = { x: 10, y: 10, w: 40, h: 4 };
    expect(clearOf([rack], { x: 30, y: 11 }, 2)).toEqual({ x: 30, y: 8 });
    expect(clearOf([rack], { x: 30, y: 13 }, 2)).toEqual({ x: 30, y: 16 });
    expect(clearOf([rack], { x: 30, y: 30 }, 2)).toEqual({ x: 30, y: 30 });
  });
});
