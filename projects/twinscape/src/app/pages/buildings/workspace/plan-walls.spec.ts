import { GrayImage, findRooms } from './plan-walls';
import { missingCorner, roomArea } from './sb.plans';

type Line = readonly [x0: number, y0: number, x1: number, y1: number];

/** Two rooms above a corridor, with a door to each, a desk and a dimension line. */
const WALLS: readonly Line[] = [
  [100, 80, 900, 88],
  [100, 480, 900, 488],
  [100, 80, 108, 488],
  [892, 80, 900, 488],
  [500, 80, 508, 360],
  [100, 352, 250, 360],
  [300, 352, 650, 360],
  [700, 352, 900, 360],
];
const THIN: readonly Line[] = [
  [200, 150, 320, 151],
  [200, 200, 320, 201],
  [200, 150, 201, 200],
  [320, 150, 321, 200],
  [100, 40, 900, 41],
];

function drawing(paper: number, ink: number, lines: readonly Line[]): GrayImage {
  const [w, h] = [1000, 560];
  const data = new Uint8ClampedArray(w * h).fill(paper);
  for (const [x0, y0, x1, y1] of lines) for (let y = y0; y < y1; y++) data.fill(ink, y * w + x0, y * w + x1);
  return { w, h, data };
}

/** Both diagonals of a box, two pixels thick. */
function cross(x0: number, y0: number, x1: number, y1: number): Line[] {
  return Array.from({ length: x1 - x0 }, (_, step) => {
    const drop = Math.round((step * (y1 - y0 - 2)) / (x1 - x0));
    return [[x0 + step, y0 + drop, x0 + step + 1, y0 + drop + 2], [x0 + step, y1 - drop - 2, x0 + step + 1, y1 - drop]] as const;
  }).flat();
}

/** A wall of some thickness through any points, drawn as small squares. */
function wall(points: readonly (readonly [number, number])[], thick = 8): Line[] {
  return points.slice(1).flatMap(([x1, y1], index) => {
    const [x0, y0] = points[index];
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
    return Array.from({ length: steps + 1 }, (_, step): Line => {
      const [x, y] = [Math.round(x0 + ((x1 - x0) * step) / steps - thick / 2), Math.round(y0 + ((y1 - y0) * step) / steps - thick / 2)];
      return [x, y, x + thick, y + thick];
    });
  });
}

const ring = (cx: number, cy: number, r: number) => Array.from({ length: 361 }, (_, step) => [cx + r * Math.cos((step * Math.PI) / 180), cy + r * Math.sin((step * Math.PI) / 180)] as const);

describe('rooms on a plan image', () => {
  for (const [name, paper, ink] of [['dark lines on white', 255, 40], ['light lines on a blueprint', 90, 240]] as const) {
    it(`finds the rooms between ${name}`, () => {
      const rooms = findRooms(drawing(paper, ink, [...WALLS, ...THIN]));
      expect(rooms.length).toBe(3);
      const [left, right, corridor] = rooms.map((room) => room.shape);
      expect(Math.abs(left.x - 108)).toBeLessThan(12);
      expect(Math.abs(left.w - 396)).toBeLessThan(16);
      expect(right.x).withContext('neighbours share a wall').toBe(left.x + left.w);
      expect(corridor.y).toBe(left.y + left.h);
      expect(corridor.w).toBeGreaterThan(770);
    });
  }

  it('reads an L-shaped room as one room', () => {
    const rooms = findRooms(drawing(255, 40, [[100, 80, 900, 88], [100, 80, 108, 488], [100, 480, 508, 488], [500, 280, 508, 488], [500, 280, 900, 288], [892, 80, 900, 288]]));
    expect(rooms.length).toBe(1);
    expect(missingCorner(rooms[0])).toBe('se');
    expect(rooms[0].corners?.length).toBe(6);
  });

  it('follows slanted walls, as in a triangular building', () => {
    const rooms = findRooms(drawing(255, 40, wall([[500, 60], [900, 500], [100, 500], [500, 60]])));
    expect(rooms.length).toBe(1);
    expect(rooms[0].corners?.length).toBe(3);
    // The walls' middles enclose 800 × 440 / 2.
    expect(Math.abs(roomArea(rooms[0]) - 176000) / 176000).toBeLessThan(0.03);
  });

  it('follows a round wall with curves, not steps', () => {
    const rooms = findRooms(drawing(255, 40, wall(ring(500, 280, 200))));
    expect(rooms.length).toBe(1);
    expect(rooms[0].corners?.every((corner) => corner.bend)).toBeTrue();
    expect(Math.abs(roomArea(rooms[0]) - Math.PI * 200 * 200) / (Math.PI * 200 * 200)).toBeLessThan(0.06);
  });

  it('reads a hall with a round end and a door in its curve as one room', () => {
    const arc = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, step) => [500 + 200 * Math.cos(((from + step) * Math.PI) / 180), 260 + 200 * Math.sin(((from + step) * Math.PI) / 180)] as const);
    const hall = [...wall([[300, 260], [300, 500], [700, 500], [700, 260]]), ...wall(arc(180, 300)), ...wall(arc(318, 360))];
    const rooms = findRooms(drawing(255, 40, hall));
    expect(rooms.length).toBe(1);
    expect(rooms[0].corners?.some((corner) => corner.bend)).toBeTrue();
    expect(Math.abs(roomArea(rooms[0]) - (400 * 240 + (Math.PI * 200 * 200) / 2)) / 160000).toBeLessThan(0.06);
  });

  it('keeps upright walls on shared lines next to a slanted one', () => {
    const rooms = findRooms(drawing(255, 40, [...wall([[100, 80], [900, 80], [900, 480], [100, 480], [100, 80]]), ...wall([[500, 80], [500, 480]]), ...wall([[500, 280], [900, 480]])]));
    expect(rooms.length).toBe(3);
    const box = rooms.find((room) => !room.corners);
    expect(box).withContext('the left room stays a rectangle').toBeDefined();
    expect(rooms.filter((room) => room.corners?.length === 3 || room.corners?.length === 4).length).toBe(2);
  });

  it('keeps a room that wraps around its neighbours in one piece', () => {
    const outer: Line[] = [[100, 80, 900, 88], [100, 480, 900, 488], [100, 80, 108, 488], [892, 80, 900, 488]];
    const neighbours: Line[] = [[400, 80, 408, 208], [100, 200, 408, 208], [300, 360, 308, 488], [100, 360, 308, 368], [600, 280, 608, 488], [600, 280, 900, 288]];
    const rooms = findRooms(drawing(255, 40, [...outer, ...neighbours]));
    expect(rooms.length).toBe(4);
    expect(rooms.map((room) => room.corners?.length ?? 4).sort((a, b) => a - b)).toEqual([4, 4, 4, 10]);
  });

  it('leaves a crossed closet to the room it stands in', () => {
    const front: Line[] = [[108, 290, 260, 292], [260, 290, 262, 352]];
    const closet = [...front, ...cross(108, 292, 260, 352)];
    expect(findRooms(drawing(255, 40, [...WALLS, ...closet]))).toEqual(findRooms(drawing(255, 40, WALLS)));
  });

  it('keeps a crossed lift with walls around it', () => {
    const shaft: Line[] = [[108, 208, 228, 216], [228, 88, 236, 216]];
    const rooms = findRooms(drawing(255, 40, [...WALLS, ...shaft, ...cross(108, 88, 228, 208)]));
    expect(rooms.length).toBe(4);
    expect(rooms.some(({ shape }) => Math.abs(shape.w - 120) < 16 && Math.abs(shape.h - 120) < 16)).toBeTrue();
  });

  it('reads walls drawn as two lines', () => {
    const faces = WALLS.flatMap(([x0, y0, x1, y1]): Line[] => [[x0, y0, x1, y0 + 2], [x0, y1 - 2, x1, y1], [x0, y0, x0 + 2, y1], [x1 - 2, y0, x1, y1]]);
    expect(findRooms(drawing(255, 40, faces)).length).toBe(3);
  });

  it('finds nothing on an empty sheet', () => {
    expect(findRooms(drawing(255, 255, []))).toEqual([]);
  });
});
