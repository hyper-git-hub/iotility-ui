import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TsFloorMap } from './floor-map';
import { FloorMapData, FloorMapDevice } from './floor-map.model';

const PLAN: FloorMapData = {
  id: 'floor',
  label: 'Floor',
  rooms: [
    { id: 'store', name: 'Store', kind: 'storage', outline: { x: 0, y: 0, w: 40, h: 24 } },
    { id: 'dock', name: 'Dock', kind: 'receiving', outline: { x: 40.1, y: 0, w: 30, h: 24 } },
  ],
};

const tag = (id: string, x: number, extra: Partial<FloorMapDevice> = {}): FloorMapDevice => ({
  id,
  name: id,
  type: 'asset',
  roomId: x < 40 ? 'store' : 'dock',
  position: { x, y: 12 },
  online: true,
  ...extra,
});

describe('TsFloorMap pins', () => {
  let fixture: ComponentFixture<TsFloorMap>;
  const pinOf = (id: string) => [...fixture.nativeElement.querySelectorAll('.pin-at')].find((el: Element) => el.querySelector('.device')?.getAttribute('aria-label')?.startsWith(id)) as SVGGElement | undefined;

  function render(inputs: Record<string, unknown>): void {
    fixture = TestBed.createComponent(TsFloorMap);
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
  }

  it('places a pin with CSS translate and scale that compose to the old transform (Buildings)', () => {
    render({ data: { ...PLAN, devices: [tag('a', 10)] } });
    const pin = pinOf('a')!;
    const svg = pin.ownerSVGElement!;
    const local = svg.getCTM()!.inverse().multiply(pin.getCTM()!);
    const [x, y] = getComputedStyle(pin).translate.split(' ').map((part) => Number.parseFloat(part));
    const scale = Number.parseFloat(getComputedStyle(pin).scale);
    expect(local.e).toBeCloseTo(x, 3);
    expect(local.f).toBeCloseTo(y, 3);
    expect(local.a).toBeCloseTo(scale, 3);
    expect(local.b).toBeCloseTo(0, 5);
  });

  it('draws type-coloured pins by default and status pins only when asked', () => {
    render({ data: { ...PLAN, devices: [tag('a', 10)] } });
    expect(fixture.nativeElement.querySelector('[tsFloorPin]')).toBeNull();
    render({ data: PLAN, devices: [tag('a', 10, { state: 'idle' })], palette: 'status' });
    expect(fixture.nativeElement.querySelector('[tsFloorPin]')?.getAttribute('data-state')).toBe('idle');
  });

  it('keeps the same pin element when its device moves, so it can glide', () => {
    render({ data: PLAN, devices: [tag('a', 10)], glide: true });
    const before = pinOf('a');
    fixture.componentRef.setInput('devices', [tag('a', 55)]);
    fixture.detectChanges();
    expect(pinOf('a')).toBe(before);
    expect(fixture.nativeElement.classList).toContain('glide');
  });

  it('draws every pin once, in a fixed order, however devices come, go and move', () => {
    const at = (order: string, xs: number[]) => [...order].map((id, i) => tag(id, xs[i]));
    render({ data: PLAN, devices: at('dacb', [5, 15, 50, 60]), glide: true });
    for (const devices of [at('bcad', [5, 25, 52, 65]), at('cb', [35, 62]), at('abdc', [8, 45, 20, 66])]) {
      fixture.componentRef.setInput('devices', devices);
      expect(() => fixture.detectChanges()).not.toThrow();
    }
    const pins = [...fixture.nativeElement.querySelectorAll('.pin-at[data-pin]')].map((el: SVGElement) => el.dataset['pin']);
    expect([...new Set(pins)]).toEqual([...new Set(pins)].sort());
    expect(new Set(pins)).toEqual(new Set(['a', 'b', 'c', 'd']));
  });

  it('sends a moved pin along a path, alone, and leaves it at its reading', () => {
    render({ data: PLAN, devices: [tag('a', 10), tag('b', 55)], glide: true, tripMs: 5000 });
    fixture.componentRef.setInput('devices', [tag('a', 55), tag('b', 55)]);
    fixture.detectChanges();
    const pin = pinOf('a')!;
    const [trip] = pin.getAnimations();
    expect(trip).toBeDefined();
    expect(pinOf('b')).toBeDefined();
    const x = () => Number.parseFloat(getComputedStyle(pin).translate);
    trip.currentTime = 0;
    const start = x();
    trip.currentTime = Number(trip.effect!.getComputedTiming().endTime) / 2;
    const middle = x();
    trip.cancel();
    expect(start).toBeLessThan(middle);
    expect(middle).toBeLessThan(x());
  });

  it('pulses a focused device, and again for a new request', () => {
    render({ data: PLAN, devices: [tag('a', 10), tag('b', 60)], palette: 'status', focus: { kind: 'device', id: 'b', seq: 1 } });
    const rings = () => [...fixture.nativeElement.querySelectorAll('.ring.focus')];
    expect(rings().length).toBe(1);
    const first = rings()[0];
    fixture.componentRef.setInput('focus', { kind: 'device', id: 'b', seq: 2 });
    fixture.detectChanges();
    expect(rings().length).toBe(1);
    expect(rings()[0]).not.toBe(first);
  });

  it('waits for a focused device that is not drawn yet', () => {
    render({ data: PLAN, devices: [tag('a', 10)], palette: 'status', focus: { kind: 'device', id: 'late', seq: 1 } });
    expect(fixture.nativeElement.querySelector('.ring.focus')).toBeNull();
    fixture.componentRef.setInput('devices', [tag('a', 10), tag('late', 50)]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.ring.focus')).not.toBeNull();
  });
});
