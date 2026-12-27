import { Asset, Person, Zone } from './at.model';
import { sharedZoneAlerts } from './at-proximity';

const zone = (id: string, kind: Zone['kind']): Zone => ({ id, floorId: 'g', name: id, kind, x: 0, y: 0, w: 10, h: 10 });
const ZONES = new Map([zone('dock', 'receiving'), zone('store', 'storage'), zone('pick', 'picking')].map((item) => [item.id, item]));
const forklift = (id: string, zoneId: string, state: 'moving' | 'idle' | 'off') =>
  ({ id, name: id, zoneId, power: { state, since: 100, onMsToday: 0 } }) as unknown as Asset;
const person = (id: string, zoneId: string, detail = 'Picker') => ({ id, zoneId, detail }) as unknown as Person;

describe('sharedZoneAlerts', () => {
  const arrived = () => 0;

  it('flags a moving forklift in a shared work zone with people on foot', () => {
    const alerts = sharedZoneAlerts([forklift('f1', 'dock', 'moving')], [person('p1', 'dock'), person('p2', 'dock')], ZONES, arrived);
    expect(alerts.length).toBe(1);
    expect(alerts[0].id).toBe('proximity:f1');
    expect(alerts[0].detail).toContain('2 people on foot in dock');
  });

  it('ignores idle or switched-off forklifts', () => {
    expect(sharedZoneAlerts([forklift('f1', 'dock', 'idle'), forklift('f2', 'dock', 'off')], [person('p1', 'dock')], ZONES, arrived)).toEqual([]);
  });

  it('ignores storage and other zones people do not work in on foot', () => {
    expect(sharedZoneAlerts([forklift('f1', 'store', 'moving')], [person('p1', 'store')], ZONES, arrived)).toEqual([]);
  });

  it('does not count forklift drivers, and needs someone in the same zone', () => {
    expect(sharedZoneAlerts([forklift('f1', 'pick', 'moving')], [person('d', 'pick', 'Forklift Operator')], ZONES, arrived)).toEqual([]);
    expect(sharedZoneAlerts([forklift('f1', 'pick', 'moving')], [person('p', 'dock')], ZONES, arrived)).toEqual([]);
  });

  it('dates the alert from when it started moving or arrived, whichever is later', () => {
    const [alert] = sharedZoneAlerts([forklift('f1', 'dock', 'moving')], [person('p', 'dock')], ZONES, () => 500);
    expect(alert.createdAt).toBe(500);
  });
});
