import { TestBed } from '@angular/core/testing';
import { AssetStore } from '../workspace/at-store';
import { buildHistory, windowOf } from './at-history';

describe('analytics history', () => {
  const now = new Date(2026, 11, 28, 14, 30).getTime();

  it('covers the last 24 hours by the hour, and whole days for longer windows', () => {
    const day = windowOf('today', now, null);
    expect(day.grain).toBe('hour');
    expect((day.to - day.from) / 3_600_000).toBe(24);
    const week = windowOf('7d', now, null);
    expect(week.grain).toBe('day');
    expect(Math.round((week.to - week.from) / 86_400_000)).toBe(7);
    expect(Math.round((windowOf('30d', now, null).to - windowOf('30d', now, null).from) / 86_400_000)).toBe(30);
  });

  it('takes a custom range day by day, up to today', () => {
    const custom = windowOf('custom', now, { from: '2026-12-20', to: '2026-12-22' });
    expect(Math.round((custom.to - custom.from) / 86_400_000)).toBe(3);
    const future = windowOf('custom', now, { from: '2026-12-27', to: '2027-01-05' });
    expect(future.to).toBe(new Date(2026, 11, 29).getTime());
  });

  describe('built from the store', () => {
    let store: AssetStore;
    beforeEach(() => {
      localStorage.clear();
      store = TestBed.inject(AssetStore);
    });

    it('ends on the live figures, so Analytics agrees with the rest of the app', () => {
      const buckets = buildHistory(store, windowOf('7d', store.now(), null));
      const summary = store.summary();
      expect(buckets.length).toBe(7);
      const last = buckets[buckets.length - 1];
      expect(last.offline).toBe(summary.offline);
      expect(last.online + last.offline).toBe(summary.total);
    });

    it('reads the same on every visit', () => {
      const window = windowOf('30d', store.now(), null);
      expect(buildHistory(store, window).map((bucket) => bucket.moves)).toEqual(buildHistory(store, window).map((bucket) => bucket.moves));
    });

    it('keeps reader availability and counts in range', () => {
      for (const bucket of buildHistory(store, windowOf('30d', store.now(), null))) {
        expect(bucket.readerUptime).toBeGreaterThanOrEqual(0);
        expect(bucket.readerUptime).toBeLessThanOrEqual(100);
        expect(bucket.offline).toBeGreaterThanOrEqual(0);
        expect(bucket.moves).toBeGreaterThanOrEqual(0);
      }
    });
  });
});
