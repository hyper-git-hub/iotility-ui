import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { TsIcon } from '../icon';
import { FindItem, FindService, rankFind } from '../../find/find';

let nextFindId = 0;
const RECENT_LIMIT = 5;

/**
 * "Find an asset" in the app header: Ctrl/Cmd + K from anywhere, type a name, tag or serial, and
 * pick with the arrow keys and Enter. Shows only while a workspace has something to find; the
 * workspace decides what choosing an item does (the Asset Tracker flies its map to it).
 */
@Component({
  selector: 'ts-find',
  imports: [TsIcon],
  templateUrl: './ts-find.html',
  styleUrl: './ts-find.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'shortcut($event)', '[class.open]': 'open()' },
})
export class TsFind {
  private readonly finder = inject(FindService);
  protected readonly source = this.finder.source;
  protected readonly uid = `ts-find-${nextFindId++}`;
  protected readonly query = signal('');
  protected readonly open = signal(false);
  protected readonly active = signal(0);
  protected readonly mac = /Mac|iPhone|iPad/.test(navigator.platform);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');
  private readonly recentIds = signal<readonly string[]>([]);

  protected readonly searching = computed(() => !!this.query().trim());
  protected readonly results = computed<readonly FindItem[]>(() => {
    const source = this.source();
    if (!source) return [];
    if (this.searching()) return rankFind(source.items(), this.query());
    const items = source.items();
    return this.recentIds().flatMap((id) => items.filter((item) => item.id === id));
  });
  protected readonly activeId = computed(() => (this.open() && this.results().length ? `${this.uid}-opt-${this.active()}` : null));

  /** Ctrl/Cmd + K opens Find from anywhere a source is registered. */
  protected shortcut(event: KeyboardEvent): void {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k' || !this.source()) return;
    event.preventDefault();
    this.show();
    requestAnimationFrame(() => this.field()?.nativeElement.focus());
  }

  /** The phone's search button: the field appears with the panel, so it is focused once drawn. */
  protected openFromButton(): void {
    this.show();
    requestAnimationFrame(() => this.field()?.nativeElement.focus());
  }

  protected show(): void {
    if (this.open()) return;
    this.recentIds.set(this.readRecent());
    this.active.set(0);
    this.open.set(true);
  }

  protected close(): void {
    this.open.set(false);
    this.query.set('');
    this.active.set(0);
  }

  protected type(value: string): void {
    this.query.set(value);
    this.active.set(0);
    if (!this.open()) this.show();
  }

  protected key(event: KeyboardEvent): void {
    const results = this.results();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!this.open()) this.show();
      this.active.update((index) => (results.length ? (index + 1) % results.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.active.update((index) => (results.length ? (index - 1 + results.length) % results.length : 0));
    } else if (event.key === 'Enter' && results[this.active()]) {
      event.preventDefault();
      this.choose(results[this.active()]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.close();
      this.field()?.nativeElement.blur();
    }
  }

  protected choose(item: FindItem): void {
    const source = this.source();
    if (!source) return;
    const recent = [item.id, ...this.readRecent().filter((id) => id !== item.id)].slice(0, RECENT_LIMIT);
    try {
      localStorage.setItem(source.recentKey, JSON.stringify(recent));
    } catch {
      // Storage blocked: recents just aren't kept.
    }
    this.close();
    this.field()?.nativeElement.blur();
    source.choose(item);
  }

  private readRecent(): string[] {
    const source = this.source();
    if (!source) return [];
    try {
      const stored = JSON.parse(localStorage.getItem(source.recentKey) || '[]');
      return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string').slice(0, RECENT_LIMIT) : [];
    } catch {
      return [];
    }
  }
}
