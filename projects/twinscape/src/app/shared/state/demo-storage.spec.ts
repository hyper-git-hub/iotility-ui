import { EnvironmentInjector, createEnvironmentInjector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ChangeLog, STORAGE_PREFIX } from './demo-storage';

interface Item {
  readonly id: string;
  readonly name: string;
  /** Rewritten by the simulation; not an edit. */
  readonly seenAt: number;
}

const KEY = `${STORAGE_PREFIX}changes:spec-items`;
const seed = (now: number): Item[] => [
  { id: 'a', name: 'Alpha', seenAt: now },
  { id: 'b', name: 'Bravo', seenAt: now },
  { id: 'c', name: 'Charlie', seenAt: now },
];

/** One "page load": overlays saved changes, applies `change`, saves on teardown. */
function session(now: number, change?: (items: Item[]) => Item[]): Item[] {
  const injector = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
  let loaded: Item[] = [];
  runInInjectionContext(injector, () => {
    const log = new ChangeLog<Item>('spec-items', {
      idOf: (item) => item.id,
      editable: ({ seenAt, ...rest }) => rest,
      refresh: (item, elapsed) => ({ ...item, seenAt: item.seenAt + elapsed }),
    });
    loaded = log.overlay(seed(now), now);
    const state = signal<readonly Item[]>(loaded);
    log.watch(state);
    TestBed.tick();
    if (change) {
      state.set(change(loaded));
      TestBed.tick();
    }
  });
  injector.destroy(); // flushes the pending save
  return loaded;
}

describe('ChangeLog', () => {
  beforeEach(() => localStorage.removeItem(KEY));
  afterAll(() => localStorage.removeItem(KEY));

  it('keeps added, edited and removed items across a reload', () => {
    session(1_000, (items) => [...items.filter((item) => item.id !== 'b').map((item) => (item.id === 'a' ? { ...item, name: 'Alpha 2' } : item)), { id: 'd', name: 'Delta', seenAt: 1_000 }]);
    const reloaded = session(5_000);
    expect(reloaded.map((item) => item.id)).toEqual(['a', 'c', 'd']);
    expect(reloaded.find((item) => item.id === 'a')?.name).toBe('Alpha 2');
  });

  it('does not save items the simulation only refreshed', () => {
    session(1_000, (items) => items.map((item) => ({ ...item, seenAt: 9_999 })));
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { upserts: Record<string, Item> };
    expect(Object.keys(saved.upserts)).toEqual([]);
  });

  it('moves restored times forward by the time since saving', () => {
    session(1_000, (items) => [...items, { id: 'd', name: 'Delta', seenAt: 900 }]);
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { at: number };
    const later = saved.at + 60_000;
    const delta = session(later).find((item) => item.id === 'd');
    expect(delta?.seenAt).toBe(900 + 60_000);
  });

  it('ignores saves it cannot read', () => {
    localStorage.setItem(KEY, '{not json');
    expect(session(1_000).map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });
});
