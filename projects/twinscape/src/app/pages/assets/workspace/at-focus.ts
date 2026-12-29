import { Injectable, signal } from '@angular/core';

/** A request to show an asset, a person or a zone on the Command Center map. */
export interface AtFocusRequest {
  readonly kind: 'asset' | 'zone' | 'person';
  readonly id: string;
  /** Rises with every request, so asking for the same asset twice still flies to it again. */
  readonly seq: number;
}

/**
 * Hands "show me this" from anywhere in the asset workspace (Find, an alert) to the Command Center.
 * A deep link (`?asset=`, `?zone=`) opens it from another page; this repeats a request on the same
 * page, where navigating to the URL already showing would do nothing.
 */
@Injectable({ providedIn: 'root' })
export class AtFocus {
  private seq = 0;
  readonly request = signal<AtFocusRequest | null>(null);

  asset(id: string): void {
    this.request.set({ kind: 'asset', id, seq: ++this.seq });
  }

  zone(id: string): void {
    this.request.set({ kind: 'zone', id, seq: ++this.seq });
  }

  person(id: string): void {
    this.request.set({ kind: 'person', id, seq: ++this.seq });
  }
}
