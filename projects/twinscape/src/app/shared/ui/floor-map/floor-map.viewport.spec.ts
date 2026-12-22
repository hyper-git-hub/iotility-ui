import { MAX_ZOOM, MIN_ZOOM, clusterPoints, focusView, zoomView } from './floor-map.viewport';

const FRAME = { x: 0, y: 0, w: 1000, h: 500 };

describe('zoomView', () => {
  it('keeps the anchor point still while zooming', () => {
    const view = zoomView(FRAME, FRAME, 2, { x: 250, y: 125 });
    expect(view.w).toBe(500);
    expect(view.h).toBe(250);
    expect(view.x + ((250 - view.x) / view.w) * view.w).toBeCloseTo(250);
    expect((250 - view.x) / view.w).toBeCloseTo(0.25);
  });

  it('zooms out to the limit with the floor centred, and no deeper than the limit', () => {
    const out = zoomView(FRAME, FRAME, 0.01, { x: 100, y: 100 });
    expect(out.w).toBeCloseTo(FRAME.w / MIN_ZOOM);
    expect(out.x + out.w / 2).toBeCloseTo(500);
    expect(out.y + out.h / 2).toBeCloseTo(250);
    expect(zoomView(FRAME, FRAME, 100, { x: 500, y: 250 }).w).toBe(FRAME.w / MAX_ZOOM);
  });

  it('stays inside the floor', () => {
    const view = zoomView(FRAME, FRAME, 4, { x: 990, y: 490 });
    expect(view.x + view.w).toBeLessThanOrEqual(1000);
    expect(view.y + view.h).toBeLessThanOrEqual(500);
  });
});

describe('focusView', () => {
  it('zooms in at least the minimum factor around the points', () => {
    const view = focusView(FRAME, FRAME, [{ x: 400, y: 200 }, { x: 410, y: 205 }]);
    expect(view.w).toBeLessThanOrEqual(500);
    expect(view.x).toBeLessThan(400);
    expect(view.x + view.w).toBeGreaterThan(410);
  });
});

describe('clusterPoints', () => {
  const items = [
    { item: 'a', x: 0, y: 0, group: 'r1' },
    { item: 'b', x: 5, y: 0, group: 'r1' },
    { item: 'c', x: 6, y: 0, group: 'r2' },
    { item: 'd', x: 100, y: 0, group: 'r1' },
  ];

  it('groups close items in the same room only', () => {
    const clusters = clusterPoints(items, 20, (item) => item);
    expect(clusters.map((cluster) => cluster.items)).toEqual([['a', 'b'], ['c'], ['d']]);
    expect(clusters[0].x).toBe(2.5);
  });

  it('collapses a crowded room into one cluster when asked', () => {
    const clusters = clusterPoints(items, 20, (item) => item, true);
    expect(clusters.map((cluster) => cluster.items)).toEqual([['a', 'b', 'd'], ['c']]);
    expect(clusters[0].x).toBe(0);
  });

  it('splits everything when the distance is small', () => {
    expect(clusterPoints(items, 1, (item) => item).length).toBe(4);
  });
});
