import { Injectable } from '@angular/core';
import { MapFocusBus } from '../../../shared/map/map-focus';

/** The Buildings workspace's focus requests, for its Command Center map (Find, alerts). */
@Injectable({ providedIn: 'root' })
export class SbFocus extends MapFocusBus<'room' | 'device'> {}
