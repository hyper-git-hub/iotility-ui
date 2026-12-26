import { SITES, floorsFor, hasSouthCore, seeded } from './sb.seed';
import { RoomTemplate, floorPlanFor } from './sb.floor-plans';

const PLANS = SITES.flatMap((site) => floorsFor(site).map((floor) => ({ floor, rooms: floorPlanFor(floor.level, seeded(`plan:${floor.id}`), hasSouthCore(site.slug)) })));

const overlaps = ({ shape: a }: RoomTemplate, { shape: b }: RoomTemplate) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('floorPlanFor', () => {
  it('gives every floor its own plan', () => {
    const plans = PLANS.map(({ rooms }) => JSON.stringify(rooms.map(({ shape }) => shape)));
    expect(new Set(plans).size).toBe(PLANS.length);
  });

  it('keeps the stairs and lifts in one place all the way up a building', () => {
    for (const site of SITES) {
      const cores = PLANS.filter(({ floor }) => floor.buildingSlug === site.slug).map(({ rooms }) => JSON.stringify(rooms.filter((room) => room.kind === 'core').map(({ shape }) => shape)));
      expect(new Set(cores).size).withContext(site.slug).toBe(1);
    }
  });

  it('keeps rooms on the floor and apart from each other', () => {
    for (const { floor, rooms } of PLANS) {
      for (const [index, room] of rooms.entries()) {
        const { x, y, w, h } = room.shape;
        expect(x >= 24 && y >= 24 && x + w <= 976 && y + h <= 536 && w >= 50 && h >= 36).withContext(`${floor.id} ${room.name}`).toBeTrue();
        expect(rooms.slice(index + 1).filter((other) => overlaps(room, other)).map((other) => other.name)).withContext(`${floor.id} ${room.name}`).toEqual([]);
      }
    }
  });

  it('has the rooms the demo alerts and cameras point at', () => {
    for (const { floor, rooms } of PLANS) {
      const kinds = rooms.map((room) => room.kind);
      expect(kinds).withContext(floor.id).toEqual(jasmine.arrayContaining(['corridor', 'core', 'pantry', 'restroom', 'server', 'meeting', 'open-plan'].filter((kind) => floor.level > 0 || kind !== 'open-plan')));
      if (floor.level % 3 === 0 && floor.level > 0) expect(kinds).withContext(floor.id).toContain('boardroom');
    }
  });
});
