import { prismFaces, project, projectedBounds, projection } from './floor-map.projection';

describe('floor map projection', () => {
  const view = projection(-24, 38);
  const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];

  it('leaves points alone in plan view', () => {
    expect(project(null, { x: 3, y: 4 }, 50)).toEqual({ x: 3, y: 4 });
  });

  it('lifts a raised point straight up the screen', () => {
    const ground = project(view, { x: 5, y: 5 });
    const raised = project(view, { x: 5, y: 5 }, 10);
    expect(raised.x).toBeCloseTo(ground.x);
    expect(raised.y).toBeLessThan(ground.y);
  });

  it('draws only the two walls of a box that face the viewer', () => {
    expect(prismFaces(view, square, 0, 5).length).toBe(2);
  });

  it('bounds cover the raised top', () => {
    const flat = projectedBounds(view, { x: 0, y: 0, w: 10, h: 10 });
    const tall = projectedBounds(view, { x: 0, y: 0, w: 10, h: 10 }, 0, 20);
    expect(tall.h).toBeGreaterThan(flat.h);
    expect(tall.y).toBeLessThan(flat.y);
  });
});
