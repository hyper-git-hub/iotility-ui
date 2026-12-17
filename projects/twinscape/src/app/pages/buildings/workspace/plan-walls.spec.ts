import { GrayImage, findRooms } from './plan-walls';
import { missingCorner, roomRects } from './sb.plans';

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
    expect(roomRects(rooms[0]).length).toBe(2);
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
