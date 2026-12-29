import { Injectable, signal } from '@angular/core';
import { IconName } from '../ui/icons';

/** One thing Find can jump to: an asset, a zone, a person. */
export interface FindItem {
  readonly id: string;
  /** Shown as a small label on the row, e.g. "Asset", "Zone". */
  readonly group: string;
  readonly label: string;
  /** Second line, e.g. "BLE-17A3 · Picking · seen 2 min ago". */
  readonly detail?: string;
  readonly icon?: IconName;
  /** Searched as well as the label (tag, serial, category…); never shown. */
  readonly keywords?: string;
  /** A dot on the row for an item that needs attention. */
  readonly tone?: 'danger' | 'warning' | 'muted';
}

/** What a workspace offers to Find, while one of its pages is open. */
export interface FindSource {
  readonly placeholder: string;
  /** Where its recently chosen items are remembered (localStorage). */
  readonly recentKey: string;
  items(): readonly FindItem[];
  choose(item: FindItem): void;
}

/**
 * The app header's Find box shows only while a workspace has registered what can be found there.
 * The Indoor Asset Tracker registers assets, zones and people; others can follow.
 */
@Injectable({ providedIn: 'root' })
export class FindService {
  readonly source = signal<FindSource | null>(null);

  /** Registers a source and returns the function that removes it again. */
  register(source: FindSource): () => void {
    this.source.set(source);
    return () => {
      if (this.source() === source) this.source.set(null);
    };
  }
}

/** Lower case, letters and digits only, single spaces: "BLE-17A3" and "ble 17a3" match. */
export function normalizeFind(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * The best matches for a query: every word must appear in the label or keywords; a label that is
 * the query ranks first, then one that starts with it, then one that contains it, then the rest.
 */
export function rankFind(items: readonly FindItem[], query: string, limit = 8): FindItem[] {
  const wanted = normalizeFind(query);
  if (!wanted) return [];
  const terms = wanted.split(' ');
  return items
    .map((item) => {
      const label = normalizeFind(item.label);
      const haystack = `${label} ${normalizeFind(item.keywords ?? '')} ${normalizeFind(item.detail ?? '')}`;
      if (!terms.every((term) => haystack.includes(term))) return { item, score: -1 };
      return { item, score: label === wanted ? 100 : label.startsWith(wanted) ? 80 : label.includes(wanted) ? 60 : 30 };
    })
    .filter((result) => result.score >= 0)
    .sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label))
    .slice(0, limit)
    .map((result) => result.item);
}
