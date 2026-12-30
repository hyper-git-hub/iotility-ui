import { signal } from '@angular/core';

/** A request to show one thing on a workspace's main map. */
export interface MapFocusRequest<K extends string> {
  readonly kind: K;
  readonly id: string;
  /** Rises with every request, so asking for the same thing twice still flies to it again. */
  readonly seq: number;
}

/**
 * Hands "show me this" from anywhere in a workspace (Find, an alert) to its Command Center. A deep link
 * opens it from another page; this repeats a request on the same page, where navigating to the URL
 * already showing would do nothing. Each workspace provides its own subclass in root.
 */
export class MapFocusBus<K extends string> {
  private seq = 0;
  readonly request = signal<MapFocusRequest<K> | null>(null);

  show(kind: K, id: string): void {
    this.request.set({ kind, id, seq: ++this.seq });
  }
}
