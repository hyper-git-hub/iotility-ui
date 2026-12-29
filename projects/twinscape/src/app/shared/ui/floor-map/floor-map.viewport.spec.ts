import { MAX_ZOOM, MIN_ZOOM, clusterPoints, focusPointView, focusView, splitView, zoomView } from './floor-map.viewport';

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
    { item: 'a', x: 0, y: 0 },
    { item: 'b', x: 5, y: 0 },
    { item: 'c', x: 6, y: 0 },
    { item: 'd', x: 100, y: 0 },
  ];

  it('merges overlapping items whatever room they are in', () => {
    const clusters = clusterPoints(items, 20, (item) => item);
    expect(clusters.map((cluster) => cluster.items)).toEqual([['a', 'b', 'c'], ['d']]);
    expect(clusters[0].x).toBeCloseTo(11 / 3);
  });

  it('merges counts whose moved centres end up overlapping', () => {
    // First pass: a and c start apart (30), b and d join a and pull its centre to 11.7, within 20 of c.
    const chain = [
      { item: 'a', x: 0, y: 0 },
      { item: 'c', x: 30, y: 0 },
      { item: 'b', x: 15, y: 0 },
      { item: 'd', x: 20, y: 0 },
    ];
    const clusters = clusterPoints(chain, 20, (item) => item);
    expect(clusters.map((cluster) => cluster.items)).toEqual([['a', 'b', 'd', 'c']]);
    expect(clusters[0].x).toBeCloseTo(16.25);
  });

  it('splits everything when the distance is small', () => {
    expect(clusterPoints(items, 1, (item) => item).length).toBe(4);
  });
});

describe('splitView', () => {
  const view = { x: 0, y: 0, w: 1000, h: 500 };

  it('zooms in until the closest pair sits clear of each other', () => {
    // Pins 20 wide, 10 apart: they part once pins shrink to 10 / 1.15 wide.
    const out = splitView(FRAME, view, [{ x: 495, y: 250 }, { x: 505, y: 250 }], 20, 1.15, 1);
    expect(out.w).toBeCloseTo(1000 * (10 / 23));
    expect(out.x + out.w / 2).toBeCloseTo(500);
  });

  it('always zooms in at least one step', () => {
    const out = splitView(FRAME, view, [{ x: 400, y: 250 }, { x: 600, y: 250 }], 20, 1.15, 1);
    expect(out.w).toBeCloseTo(1000 / 1.4);
  });

  it('never zooms past the closest zoom, even for pins on the same spot', () => {
    const out = splitView(FRAME, view, [{ x: 500, y: 250 }, { x: 500.001, y: 250 }], 20, 1.15, 1);
    expect(out.w).toBeCloseTo(FRAME.w / MAX_ZOOM);
  });
});

describe('clusterPoints ids', () => {
  it('do not depend on the order the devices joined in', () => {
    const at = (id: string, x: number) => ({ item: id, x, y: 0 });
    const one = clusterPoints([at('b', 0), at('a', 1)], 10, (id) => id);
    const two = clusterPoints([at('a', 1), at('b', 0)], 10, (id) => id);
    expect(one[0].id).toBe('a|b');
    expect(two[0].id).toBe(one[0].id);
  });
});

describe('focusPointView', () => {
  const frame = { x: 0, y: 0, w: 1000, h: 500 };

  it('centres on the point and fits its room', () => {
    const view = focusPointView(frame, { x: 500, y: 250 }, { x: 450, y: 200, w: 100, h: 100 });
    expect(view.x + view.w / 2).toBeCloseTo(500, 5);
    expect(view.y + view.h / 2).toBeCloseTo(250, 5);
    expect(view.w).toBeGreaterThanOrEqual(260);
  });

  it('never zooms closer than the deepest zoom, nor wider than two-thirds of the frame', () => {
    expect(focusPointView(frame, { x: 500, y: 250 }, { x: 499, y: 249, w: 1, h: 1 }).w).toBeCloseTo(frame.w / MAX_ZOOM, 5);
    expect(focusPointView(frame, { x: 500, y: 250 }, { x: 0, y: 0, w: 2000, h: 900 }).w).toBeCloseTo((frame.w * 2) / 3, 5);
  });

  it('stays inside the frame at its edges', () => {
    const view = focusPointView(frame, { x: 5, y: 5 }, null);
    expect(view.x).toBeGreaterThanOrEqual(frame.x - 1e-6);
    expect(view.y).toBeGreaterThanOrEqual(frame.y - 1e-6);
  });
});
