import { signal } from '@angular/core';
import { Zone } from './at.model';
import { zonePickKind } from './at-map-selection';
import { MapPick, MapSelection, parsePick, pickKey } from '../../../shared/map/map-selection';

const zone = (kind: Zone['kind']): Zone => ({ id: 'z', floorId: 'g', name: 'z', kind, x: 0, y: 0, w: 1, h: 1 });

describe('map selection', () => {
  it('round-trips picks through their keys, and rejects anything else', () => {
    const pick: MapPick = { kind: 'person', id: 'stf-101' };
    expect(parsePick(pickKey(pick))).toEqual(pick);
    expect(parsePick('asset:wh:odd')).toEqual({ kind: 'asset', id: 'wh:odd' });
    expect(parsePick('shelf:1')).toBeNull();
    expect(parsePick('')).toBeNull();
    expect(parsePick(null)).toBeNull();
  });

  it('calls walled zones rooms and open floor areas', () => {
    expect(zonePickKind(zone('office'))).toBe('room');
    expect(zonePickKind(zone('server'))).toBe('room');
    expect(zonePickKind(zone('storage'))).toBe('area');
    expect(zonePickKind(zone('corridor'))).toBe('area');
  });

  it('lights a picked room or area on its own', () => {
    const selection = new MapSelection(() => null);
    selection.select({ kind: 'area', id: 'packing' });
    expect(selection.highlight()).toEqual({ rooms: ['packing'], devices: [] });
    expect(selection.focus()?.kind).toBe('room');
  });

  it('follows a picked asset from room to room without asking the camera again', () => {
    const room = signal('dock');
    const selection = new MapSelection(() => room());
    selection.select({ kind: 'asset', id: 'fl-1' });
    const focus = selection.focus();
    expect(selection.highlight()).toEqual({ rooms: ['dock'], devices: ['fl-1'] });
    room.set('aisle');
    expect(selection.highlight()).toEqual({ rooms: ['aisle'], devices: ['fl-1'] });
    expect(selection.focus()).toBe(focus);
  });

  it('asks for a new camera move each time something is picked, even the same thing', () => {
    const selection = new MapSelection(() => null);
    selection.select({ kind: 'person', id: 'p' });
    const first = selection.focus()!.seq;
    selection.select({ kind: 'person', id: 'p' });
    expect(selection.focus()!.seq).toBeGreaterThan(first);
  });

  it('shows everything again when cleared, without moving the camera', () => {
    const selection = new MapSelection(() => null);
    selection.select({ kind: 'room', id: 'office' });
    const focus = selection.focus();
    selection.select(null);
    expect(selection.highlight()).toBeNull();
    expect(selection.key()).toBeNull();
    expect(selection.focus()).toBe(focus);
  });
});
