import { Injectable, signal } from '@angular/core';

const KEY = 'at-show-people-names';

/**
 * People are tracked privately by default: shown as their role and badge. Names appear only once
 * someone switches them on, remembered in this browser, on the map and in Find alike.
 */
@Injectable({ providedIn: 'root' })
export class AtPrivacy {
  readonly showNames = signal(read());

  setShowNames(show: boolean): void {
    this.showNames.set(show);
    try {
      localStorage.setItem(KEY, show ? '1' : '0');
    } catch {
      // Storage blocked: the choice holds for this visit.
    }
  }

  /** A person as this page may show them. */
  personLabel(person: { readonly name: string; readonly role: string; readonly tagId: string }): string {
    return this.showNames() ? person.name : `${person.role === 'patient' ? 'Patient' : 'Staff'} · ${person.tagId}`;
  }
}

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
