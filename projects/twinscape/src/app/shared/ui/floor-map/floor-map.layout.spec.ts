import { buildFloorScene, placeDevices } from './floor-map.layout';
import { FloorMapData } from './floor-map.model';

/** An apartment in metres with an L-shaped living room and no corridor. */
const APARTMENT: FloorMapData = {
  id: 'apt',
  label: 'Apartment',
  rooms: [
    { id: 'living', name: 'Living Room', kind: 'living', outline: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 5 }, { x: 5, y: 5 }, { x: 5, y: 8 }, { x: 0, y: 8 }] },
    { id: 'bed', name: 'Bedroom', kind: 'bedroom', outline: { x: 8.1, y: 0, w: 6, h: 5 } },
    { id: 'bath', name: 'Bathroom', kind: 'bathroom', outline: { x: 5, y: 5.1, w: 4, h: 2.9 } },
    { id: 'kitchen', name: 'Kitchen', kind: 'kitchen', outline: { x: 9, y: 5.1, w: 5.1, h: 2.9 } },
  ],
  devices: [
    { id: 'lamp', name: 'Lamp', type: 'light', roomId: 'living', online: true, on: true },
    { id: 'placed', name: 'Camera', type: 'occupancy-camera', roomId: 'bed', position: { x: 10, y: 1 }, online: true },
    { id: 'meter', name: 'Meter', type: 'unheard-of', roomId: null, online: true },
  ],
};

describe('buildFloorScene', () => {
  const scene = buildFloorScene(APARTMENT);
  const scale = 1000 / 14.1;

  it('scales any unit to the same drawing size', () => {
    expect(scene.width).toBeCloseTo(1000, 0);
    expect(scene.height).toBeCloseTo(8 * scale, 0);
  });

  it('places every device, honouring surveyed positions', () => {
    expect(scene.devices.size).toBe(3);
    expect(scene.devices.get('placed')!.x).toBeCloseTo(10 * scale, 0);
    expect(scene.devices.get('placed')!.y).toBeCloseTo(scale, 0);
  });

  it('keeps devices of an L-shaped room inside it', () => {
    const lamp = scene.devices.get('lamp')!;
    const inNotch = lamp.x > 5 * scale && lamp.y > 5 * scale;
    expect(inNotch).toBeFalse();
  });

  it('derives doors and windows, and letters the rooms', () => {
    expect(scene.doorLeaves).not.toBe('');
    expect(scene.glazing).not.toBe('');
    expect(scene.rooms.map((room) => room.code)).toEqual(['A', 'B', 'C', 'D']);
  });

  it('uses surveyed openings and furniture when given', () => {
    const bare = buildFloorScene({ ...APARTMENT, openings: [], fittings: [] });
    expect(bare.gaps).toBe('');
    expect(bare.furniture.length).toBe(0);
  });

  it('joins facing walls but leaves walls that only nearly line up', () => {
    const rect = (id: string, x: number, y: number, w: number, h: number) => ({ id, name: id, kind: 'office', outline: { x, y, w, h } });
    const { rooms } = buildFloorScene({
      id: 'offset',
      label: 'Offset',
      rooms: [rect('a', 0, 0, 492, 250), rect('b', 500, 0, 500, 250), rect('mid', 0, 258, 1000, 50), rect('c', 0, 316, 498, 250), rect('d', 506, 316, 494, 250)],
    });
    const xs = (id: string) => rooms.find((room) => room.id === id)!.path.match(/[\d.]+(?= )/g)!.map(Number);
    expect(Math.max(...xs('a'))).toBe(496);
    expect(Math.min(...xs('b'))).toBe(496);
    expect(Math.max(...xs('c'))).toBe(502);
    expect(Math.min(...xs('d'))).toBe(502);
  });

  it('copes with a floor that has no rooms', () => {
    expect(buildFloorScene({ id: 'x', label: 'Empty', rooms: [] }).rooms).toEqual([]);
  });
});

describe('placeDevices', () => {
  const full = buildFloorScene(APARTMENT);
  const loose = APARTMENT.devices!.filter((device) => !device.position);
  const plan = buildFloorScene({ ...APARTMENT, devices: loose });

  it('places every device exactly where the full scene does', () => {
    const placed = placeDevices(plan, APARTMENT.devices!);
    expect(placed.size).toBe(full.devices.size);
    for (const [id, spot] of full.devices) expect(placed.get(id)).toEqual(spot);
  });

  it('moves a positioned device without changing the walls, rooms or furniture', () => {
    const moved = APARTMENT.devices!.map((device) => (device.id === 'placed' ? { ...device, position: { x: 12, y: 3 } } : device));
    const again = buildFloorScene({ ...APARTMENT, devices: moved });
    expect(again.walls).toBe(full.walls);
    expect(again.rooms).toEqual(full.rooms);
    expect(again.furniture).toEqual(full.furniture);
    expect(placeDevices(plan, moved).get('placed')!.x).toBeCloseTo(12 * (1000 / 14.1), 0);
  });

  it('places nothing on a floor without rooms', () => {
    const empty = buildFloorScene({ id: 'none', label: 'None', rooms: [] });
    expect(placeDevices(empty, APARTMENT.devices!).size).toBe(0);
  });
});
