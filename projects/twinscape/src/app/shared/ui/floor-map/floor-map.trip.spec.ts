import { FloorPoint } from './floor-map.model';
import { Trip, Walkways, clearOf } from './floor-map.trip';

const box = (x: number, y: number, w: number, h: number) => ({ outline: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] });
/** Two rooms over a hall, each with one door onto it; a third room has only a window. Metres. */
const PLAN = {
  rooms: [box(0, 0, 50, 40), box(50, 0, 50, 40), box(0, 40, 100, 20), box(0, 60, 100, 40)],
  openings: [
    { kind: 'door', from: { x: 20, y: 40 }, to: { x: 22.6, y: 40 } },
    { kind: 'door', from: { x: 70, y: 40 }, to: { x: 72.6, y: 40 } },
    { kind: 'window', from: { x: 40, y: 60 }, to: { x: 60, y: 60 } },
  ],
  furniture: [{ x: 10, y: 18, w: 30, h: 2.2 }],
};
/** The path in small steps. */
const walk = (path: readonly FloorPoint[]) => {
  const trip = new Trip(path, 5, 1e9);
  return Array.from({ length: 2001 }, (_, i) => trip.at((trip.ms * i) / 2000));
};

describe('floor map trips', () => {
  const ways = new Walkways(PLAN, 1);

  it('goes straight where nothing is in the way', () => {
    expect(ways.route({ x: 5, y: 5 }, { x: 45, y: 8 })).toEqual([{ x: 5, y: 5 }, { x: 45, y: 8 }]);
  });

  it('goes round furniture', () => {
    const steps = walk(ways.route({ x: 25, y: 10 }, { x: 25, y: 30 }));
    expect(steps.some(({ x, y }) => x > 10 && x < 40 && y > 18 && y < 20.2)).toBeFalse();
    expect(steps[2000].y).toBeCloseTo(30, 5);
  });

  it('crosses walls only at doors', () => {
    const steps = walk(ways.route({ x: 10, y: 10 }, { x: 90, y: 10 }));
    const crossings = steps.slice(1).filter((step, i) => step.y > 40 !== steps[i].y > 40);
    expect(crossings.length).toBe(2);
    expect(crossings[0].x).toBeGreaterThan(20);
    expect(crossings[0].x).toBeLessThan(22.6);
    expect(crossings[1].x).toBeGreaterThan(70);
    expect(crossings[1].x).toBeLessThan(72.6);
  });

  it('falls back to a straight line where no door leads', () => {
    expect(ways.route({ x: 10, y: 10 }, { x: 50, y: 80 }).length).toBe(2);
  });

  it('sets off gently, holds its pace and brakes to a stop', () => {
    const trip = new Trip([{ x: 0, y: 0 }, { x: 100, y: 0 }], 10, 60_000);
    expect(trip.at(0).speed).toBe(0);
    expect(trip.at(trip.ms / 2).speed).toBeCloseTo(10, 5);
    expect(trip.at(trip.ms / 2).x).toBeCloseTo(50, 5);
    expect(trip.at(trip.ms)).toEqual(jasmine.objectContaining({ x: 100, speed: 0 }));
    // No frame covers more ground than the pace allows: nothing jumps.
    for (let t = 16; t <= trip.ms; t += 16) expect(trip.at(t).x - trip.at(t - 16).x).toBeLessThan(0.17);
  });

  it('hurries a long haul to arrive in time', () => {
    expect(new Trip([{ x: 0, y: 0 }, { x: 1000, y: 0 }], 2, 16_000).ms).toBeLessThanOrEqual(16_001);
  });

  it('keeps rolling when it is sent elsewhere, unless there is no room to stop', () => {
    expect(new Trip([{ x: 0, y: 0 }, { x: 50, y: 0 }], 10, 60_000, 6).at(0).speed).toBe(6);
    const short = new Trip([{ x: 0, y: 0 }, { x: 0.1, y: 0 }], 10, 60_000, 10);
    expect(short.at(0).speed).toBeLessThan(2);
    expect(short.at(short.ms).x).toBeCloseTo(0.1, 5);
  });

  it('moves a spot out of a rack to its nearest side, and leaves a free one alone', () => {
    const rack = { x: 10, y: 10, w: 40, h: 4 };
    expect(clearOf([rack], { x: 30, y: 11 }, 2)).toEqual({ x: 30, y: 8 });
    expect(clearOf([rack], { x: 30, y: 13 }, 2)).toEqual({ x: 30, y: 16 });
    expect(clearOf([rack], { x: 30, y: 30 }, 2)).toEqual({ x: 30, y: 30 });
  });
});
