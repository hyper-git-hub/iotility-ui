import { DestroyRef, Signal, effect, inject } from '@angular/core';

/** Every key Twinscape saves starts with this, so a reset can find them all. */
export const STORAGE_PREFIX = 'twinscape:';
/** Bumped when saved changes can no longer be laid over the seed; older saves are then ignored. */
const VERSION = 1;
const SAVE_DELAY_MS = 800;
/** Layout preferences, not demo data: they survive a reset. */
const KEPT_ON_RESET = /collapsed$/;

interface SavedChanges<T> {
  readonly v: number;
  /** When it was saved, so restored times can move forward by the time since. */
  readonly at: number;
  /** Items added, or seed items edited, keyed by id, as they were when last saved. */
  readonly upserts: Readonly<Record<string, T>>;
  /** Seed items that were removed. */
  readonly removed: readonly string[];
}

export interface ChangeLogOptions<T> {
  readonly idOf: (item: T) => string;
  /**
   * The parts of an item a person can change. Live fields the simulation rewrites every tick
   * (position, last seen, readings) are left out, so the simulation alone never marks an item edited.
   */
  readonly editable?: (item: T) => unknown;
  /** Brings a restored item up to the present: `elapsed` is the time since it was saved. */
  readonly refresh?: (item: T, elapsed: number) => T;
}

const warned = new Set<string>();
function warnOnce(message: string, error: unknown): void {
  if (warned.has(message)) return;
  warned.add(message);
  console.warn(message, error);
}

function readJson<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch (error) {
    warnOnce('Twinscape could not read saved demo changes; starting from the original demo data.', error);
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    warnOnce('Twinscape could not save demo changes to local storage; they last until reload only.', error);
  }
}

/**
 * Keeps what people add, edit and remove in one list across reloads, while the rest of the list stays
 * freshly generated demo data. Only the differences from the seed are saved, so live readings never
 * go stale in storage. Create it in an injection context.
 */
export class ChangeLog<T> {
  private readonly key: string;
  private readonly baseline = new Map<string, string>();
  private readonly saved: SavedChanges<T> | null;
  private appended = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending: readonly T[] | null = null;

  constructor(
    name: string,
    private readonly options: ChangeLogOptions<T>,
  ) {
    this.key = `${STORAGE_PREFIX}changes:${name}`;
    const stored = readJson<SavedChanges<T>>(this.key);
    this.saved = stored && stored.v === VERSION && typeof stored.at === 'number' && stored.upserts && Array.isArray(stored.removed) ? stored : null;
    inject(DestroyRef).onDestroy(() => this.flush());
  }

  /**
   * Lays the saved changes over freshly seeded items. Call it with every batch of seed items as it is
   * created; items added by people come back with the first batch.
   */
  overlay(seed: readonly T[], now = Date.now()): T[] {
    const { idOf, refresh } = this.options;
    for (const item of seed) this.baseline.set(idOf(item), this.fingerprint(item));
    if (!this.saved) return [...seed];
    const removed = new Set(this.saved.removed);
    const elapsed = Math.max(0, now - this.saved.at);
    const restore = (item: T): T => (refresh ? refresh(item, elapsed) : item);
    const out = seed.filter((item) => !removed.has(idOf(item))).map((item) => (this.saved!.upserts[idOf(item)] ? restore(this.saved!.upserts[idOf(item)]) : item));
    if (!this.appended) {
      this.appended = true;
      const added = Object.entries(this.saved.upserts).filter(([id]) => !this.baseline.has(id) && !removed.has(id));
      out.push(...added.map(([, item]) => restore(item)));
    }
    return out;
  }

  /** Saves the list's changes whenever it changes, a moment after the last change. */
  watch(items: Signal<readonly T[]>): void {
    effect(() => this.schedule(items()));
  }

  private schedule(items: readonly T[]): void {
    this.pending = items;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), SAVE_DELAY_MS);
  }

  private flush(): void {
    clearTimeout(this.timer);
    if (!this.pending) return;
    const items = this.pending;
    this.pending = null;
    const { idOf } = this.options;
    const upserts: Record<string, T> = {};
    const present = new Set<string>();
    for (const item of items) {
      const id = idOf(item);
      present.add(id);
      if (this.baseline.get(id) !== this.fingerprint(item)) upserts[id] = item;
    }
    // Removed seed items, plus removals saved for batches this session hasn't seeded yet.
    const removed = [...this.baseline.keys()].filter((id) => !present.has(id));
    for (const id of this.saved?.removed ?? []) if (!this.baseline.has(id)) removed.push(id);
    writeJson(this.key, { v: VERSION, at: Date.now(), upserts, removed } satisfies SavedChanges<T>);
  }

  private fingerprint(item: T): string {
    return JSON.stringify(this.options.editable ? this.options.editable(item) : item);
  }
}

/** A single saved value, such as a settings object; falls back when nothing usable is stored. */
export function loadValue<T>(name: string, fallback: T, isValid: (value: unknown) => value is T = (value): value is T => value !== null && value !== undefined): T {
  const stored = readJson<{ v: number; value: unknown }>(`${STORAGE_PREFIX}value:${name}`);
  return stored && stored.v === VERSION && isValid(stored.value) ? stored.value : fallback;
}

/** Saves a value whenever it changes. Create it in an injection context. */
export function saveValue<T>(name: string, value: Signal<T>, toJson: (value: T) => unknown = (v) => v): void {
  effect(() => writeJson(`${STORAGE_PREFIX}value:${name}`, { v: VERSION, value: toJson(value()) }));
}

/** Clears every saved Twinscape change and reloads, for a clean start before a demo. */
export function resetDemoData(): void {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(STORAGE_PREFIX) && !KEPT_ON_RESET.test(key)) localStorage.removeItem(key);
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(STORAGE_PREFIX)) sessionStorage.removeItem(key);
  } catch (error) {
    console.error('Twinscape could not clear its saved demo data.', error);
  }
  location.reload();
}
