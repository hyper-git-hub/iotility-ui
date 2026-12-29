import { FLOOR_DEVICE_STATES, deviceState, newlyAlarmed, worstState } from './floor-map.status';

describe('floor map status', () => {
  it('derives a state from alarm and online when none is given', () => {
    expect(deviceState({ online: true })).toBe('normal');
    expect(deviceState({ online: false })).toBe('offline');
    expect(deviceState({ online: false, alarm: true })).toBe('alarm');
  });

  it('lets a given state win', () => {
    expect(deviceState({ online: true, alarm: true, state: 'idle' })).toBe('idle');
  });

  it('ranks alarm over offline over uncertain over idle over normal', () => {
    expect(worstState([])).toBe('normal');
    expect(worstState(['normal', 'idle'])).toBe('idle');
    expect(worstState(['idle', 'stale', 'normal'])).toBe('stale');
    expect(worstState(['stale', 'offline'])).toBe('offline');
    expect(worstState(['offline', 'alarm', 'idle'])).toBe('alarm');
  });

  it('marks every state but normal and not seen with a badge (not seen is told apart by a hollow pin)', () => {
    for (const [state, meta] of Object.entries(FLOOR_DEVICE_STATES)) {
      if (state === 'normal' || state === 'offline') expect(meta.badge).toBeNull();
      else expect(meta.badge).not.toBeNull();
    }
  });

  it('reports only alarms that started since the last look, and none on the first', () => {
    expect(newlyAlarmed(null, new Set(['a']))).toEqual([]);
    expect(newlyAlarmed(new Set(['a']), new Set(['a', 'b']))).toEqual(['b']);
    expect(newlyAlarmed(new Set(['a', 'b']), new Set(['a']))).toEqual([]);
  });
});
