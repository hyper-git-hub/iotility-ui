import { ChangeDetectionStrategy, Component, ElementRef, computed, input, output, signal, viewChild } from '@angular/core';
import { TsIcon } from '../icon';
import { FindItem, rankFind } from '../../find/find';

let nextPickerId = 0;
/** Rows per group before anything is typed; typing searches every item. */
const BROWSE_PER_GROUP = 5;
const SEARCH_LIMIT = 40;

interface PickerGroup {
  readonly label: string;
  readonly items: readonly { readonly item: FindItem; readonly index: number }[];
  readonly more: number;
}

/**
 * Pick one thing on a map to isolate it: a searchable, categorised list (rooms, areas, assets,
 * people…) in a single field. The chosen item stays in the field with a clear button, so what the map
 * is showing is always visible and one click undoes it. Keyboard: ↑/↓, Enter, Esc. Both the live map
 * and Playback use it, with the same `FindItem`s the header's Find ranks.
 */
@Component({
  selector: 'ts-map-picker',
  imports: [TsIcon],
  templateUrl: './ts-map-picker.html',
  styleUrl: './ts-map-picker.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.open]': 'open()', '(document:pointerdown)': 'outside($event)' },
})
export class TsMapPicker {
  readonly items = input.required<readonly FindItem[]>();
  /** The chosen item's id, or null. */
  readonly value = input<string | null>(null);
  readonly placeholder = input('Search rooms, areas, assets or people');
  /** Said under "Nothing matches", e.g. what can be searched while names are hidden. */
  readonly emptyHint = input('Try a name, tag or zone.');
  /** Group order, e.g. ['Room', 'Area', 'Asset', 'Person']; groups not listed follow. */
  readonly groupOrder = input<readonly string[]>([]);
  readonly picked = output<FindItem | null>();

  protected readonly uid = `ts-map-picker-${nextPickerId++}`;
  protected readonly query = signal('');
  protected readonly open = signal(false);
  protected readonly active = signal(0);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('root');

  protected readonly selected = computed(() => this.items().find((item) => item.id === this.value()) ?? null);
  protected readonly searching = computed(() => !!this.query().trim());

  /** The rows on show, grouped in order, each with its place in keyboard order. */
  protected readonly groups = computed<readonly PickerGroup[]>(() => {
    const items = this.items();
    const order = this.groupOrder();
    const labels = [...new Set([...order, ...items.map((item) => item.group)])].filter((label) => items.some((item) => item.group === label));
    const pool = this.searching() ? rankFind(items, this.query(), SEARCH_LIMIT) : items;
    let index = 0;
    return labels
      .map((label) => {
        const all = pool.filter((item) => item.group === label);
        const shown = this.searching() ? all : all.slice(0, BROWSE_PER_GROUP);
        return { label, items: shown.map((item) => ({ item, index: index++ })), more: all.length - shown.length };
      })
      .filter((group) => group.items.length);
  });
  protected readonly flat = computed(() => this.groups().flatMap((group) => group.items.map((row) => row.item)));
  protected readonly activeId = computed(() => (this.open() && this.flat().length ? `${this.uid}-opt-${this.active()}` : null));

  protected show(): void {
    if (this.open()) return;
    this.active.set(0);
    this.open.set(true);
  }

  protected edit(): void {
    this.show();
    requestAnimationFrame(() => this.field()?.nativeElement.focus());
  }

  protected close(): void {
    this.open.set(false);
    this.query.set('');
  }

  protected type(value: string): void {
    this.query.set(value);
    this.active.set(0);
    this.show();
  }

  protected key(event: KeyboardEvent): void {
    const count = this.flat().length;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.show();
        if (count) this.active.set((this.active() + 1) % count);
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (count) this.active.set((this.active() - 1 + count) % count);
        break;
      case 'Enter': {
        event.preventDefault();
        const item = this.flat()[this.active()];
        if (item) this.choose(item);
        break;
      }
      case 'Escape':
        if (this.open()) {
          event.stopPropagation();
          this.close();
        }
        break;
    }
  }

  protected choose(item: FindItem): void {
    this.picked.emit(item);
    this.close();
    this.field()?.nativeElement.blur();
  }

  protected clear(event?: Event): void {
    event?.stopPropagation();
    this.picked.emit(null);
    this.close();
  }

  protected outside(event: PointerEvent): void {
    if (this.open() && !this.host().nativeElement.contains(event.target as Node)) this.close();
  }
}
