import { FloorPlan, PlannedRoom, checkPlan, copyPlan, coresAlign, isUnplaced, lShape, matchCores, missingCorner, moveCorner, moveRoom, parseDeviceList, placeDevice, removeRoom, roomAt, roomOutline, roomRects, snapEdge, snapSpan, stretchRoom, updateRoom } from './sb.plans';

const room = (id: string, x: number, y: number, w: number, h: number, extra: Partial<PlannedRoom> = {}): PlannedRoom => ({ id, name: id, kind: 'office', capacity: 4, shape: { x, y, w, h }, ...extra });
const plan = (rooms: PlannedRoom[], devices: FloorPlan['devices'] = []): FloorPlan => ({ rooms, devices });
const lamp = { id: 'D-1', name: 'Lamp', type: 'light', roomId: 'a', position: { x: 50, y: 50 } } as const;
const counter = () => {
  let next = 0;
  return () => `new-${++next}`;
};

describe('floor plans', () => {
  it('leaves each corner out of an L-shaped room', () => {
    const shape = { x: 0, y: 0, w: 100, h: 100 };
    for (const corner of ['nw', 'ne', 'sw', 'se'] as const) {
      const shaped = room('a', 0, 0, 100, 100, { corners: lShape(shape, corner, { w: 40, h: 30 }) });
      expect(roomRects(shaped).reduce((total, { w, h }) => total + w * h, 0)).withContext(corner).toBe(8800);
      expect(missingCorner(shaped)).withContext(corner).toBe(corner);
      const gone = { x: corner[1] === 'w' ? 10 : 90, y: corner[0] === 'n' ? 10 : 90 };
      expect(roomAt(plan([shaped]), gone)).withContext(corner).toBeUndefined();
      expect(roomAt(plan([shaped]), { x: 50, y: 50 })?.id).withContext(corner).toBe('a');
    }
  });

  it('moves one corner of a room, but never across another wall', () => {
    const shaped = room('a', 10, 20, 200, 200, { corners: lShape({ x: 10, y: 20, w: 200, h: 200 }, 'se', { w: 80, h: 60 }) });
    const inner = roomOutline(shaped).findIndex(({ x, y }) => x === 130 && y === 160);
    const moved = moveCorner(shaped, inner, { x: 150, y: 120 });
    expect(moved && roomRects(moved).reduce((total, { w, h }) => total + w * h, 0)).toBe(40000 - 60 * 100);
    expect(moveCorner(shaped, inner, { x: 0, y: 120 })).toBeNull();
    expect(roomOutline(stretchRoom(shaped, { x: 0, y: 0, w: 100, h: 100 }))).toContain({ x: 60, y: 70 });
  });

  it('lets a room fill the missing corner of an L without calling it an overlap', () => {
    const shaped = room('a', 0, 0, 100, 100, { corners: lShape({ x: 0, y: 0, w: 100, h: 100 }, 'ne', { w: 40, h: 30 }) });
    expect(checkPlan(plan([shaped, room('b', 60, 0, 40, 30)]))).toEqual([]);
    expect(checkPlan(plan([shaped, room('b', 50, 0, 50, 30)]))[0].level).toBe('error');
  });

  it('snaps to walls in reach and to the grid elsewhere', () => {
    expect(snapEdge(203, [200], 8)).toBe(200);
    expect(snapEdge(221, [200], 8)).toBe(220);
    expect(snapSpan(97, 100, [200], 8, 1000)).toBe(100);
    expect(snapSpan(960, 100, [], 8, 1000)).toBe(900);
  });

  it('keeps devices with the walls around them', () => {
    const start = plan([room('a', 0, 0, 100, 100), room('b', 200, 0, 100, 100)], [lamp]);
    expect(moveRoom(start, 'a', 20, 10).devices[0].position).toEqual({ x: 70, y: 60 });
    expect(placeDevice(start, 'D-1', { x: 250, y: 40 }).devices[0].roomId).toBe('b');
    expect(placeDevice(start, 'D-1', { x: 150, y: 40 })).toBe(start);
    expect(isUnplaced(removeRoom(start, 'a').devices[0])).toBeTrue();
    expect(isUnplaced(updateRoom(start, 'a', { shape: { x: 0, y: 0, w: 40, h: 40 } }).devices[0])).toBeTrue();
  });

  it('reports what stops a plan from being published', () => {
    const texts = (value: FloorPlan, used?: (id: string) => string | undefined) => checkPlan(value, used).map((issue) => `${issue.level}: ${issue.text}`);
    expect(texts(plan([]))).toEqual(['error: Draw at least one room']);
    expect(texts(plan([room('a', 0, 0, 100, 100)], [lamp, lamp]))).toEqual(['error: Device ID D-1 is used twice on this floor']);
    expect(texts(plan([room('a', 0, 0, 100, 100)], [lamp]), () => 'on Level 3')).toEqual(['error: Device ID D-1 is used on Level 3']);
    expect(texts(plan([room('a', 0, 0, 100, 100)], [{ ...lamp, roomId: null, position: undefined }]))).toEqual(['warning: 1 device is not on the plan yet']);
  });

  it('copies a floor with IDs of its own', () => {
    const copy = copyPlan(plan([room('a', 0, 0, 100, 100)], [lamp]), true, counter(), () => 'D-2');
    expect(copy.rooms[0].id).toBe('new-1');
    expect(copy.devices[0]).toEqual({ ...lamp, id: 'D-2', roomId: 'new-1' });
    expect(copyPlan(plan([room('a', 0, 0, 100, 100)], [lamp]), false, counter(), counter()).devices).toEqual([]);
  });

  it('puts stairs and lifts where another floor has them', () => {
    const below = plan([room('core', 400, 0, 80, 120, { kind: 'core' })]);
    const floor = plan([room('a', 0, 0, 100, 100), room('own', 600, 0, 80, 120, { kind: 'core' })]);
    expect(coresAlign(below, floor)).toBeFalse();
    const matched = matchCores(floor, below, counter());
    expect(coresAlign(below, matched)).toBeTrue();
    expect(matched.rooms.map(({ id }) => id)).toEqual(['a', 'own']);
  });

  it('reads an installer list and says what it left out', () => {
    const csv = 'Name,Type,Room,ID\n"Lamp, north",Light,A,D-9\nCounter,occupancy-sensor,,\nFan,ventilator,a,\nLamp 2,light,a,D-9\n';
    const { devices, skipped } = parseDeviceList(csv, plan([room('a', 0, 0, 100, 100)]), { light: 'light', 'occupancy-sensor': 'occupancy-sensor' }, counter());
    expect(devices).toEqual([
      { id: 'D-9', name: 'Lamp, north', type: 'light', roomId: 'a' },
      { id: 'new-1', name: 'Counter', type: 'occupancy-sensor', roomId: null },
    ]);
    expect(skipped).toEqual(['Line 4: unknown type “ventilator”', 'Line 5: ID D-9 is already on this floor']);
    expect(parseDeviceList('Lamp,light', plan([]), {}, counter()).skipped.length).toBe(1);
  });
});
