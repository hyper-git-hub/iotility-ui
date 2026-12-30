import { Injectable } from '@angular/core';
import { MapFocusBus, MapFocusRequest } from '../../../shared/map/map-focus';

export type AtFocusRequest = MapFocusRequest<'asset' | 'zone' | 'person'>;

/** The asset workspace's focus requests, for its Command Center map. */
@Injectable({ providedIn: 'root' })
export class AtFocus extends MapFocusBus<'asset' | 'zone' | 'person'> {
  asset(id: string): void {
    this.show('asset', id);
  }

  zone(id: string): void {
    this.show('zone', id);
  }

  person(id: string): void {
    this.show('person', id);
  }
}
