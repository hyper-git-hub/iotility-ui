import { Injectable, effect, inject, untracked } from '@angular/core';
import { Toaster } from '@iotility/shared-ui';
import { AssetStore } from './at-store';
import { AtAlert } from './at.model';
import { notifyLabel } from './at.format';

/**
 * Pops up a breach of a safety rule the moment it starts, for rules that notify in-app, and a forklift
 * working near people on foot. Breaches
 * already open when a facility is first seen are on the Alerts page, so they are not announced.
 */
@Injectable({ providedIn: 'root' })
export class AtBreachNotifier {
  private readonly store = inject(AssetStore);
  private readonly toast = inject(Toaster);
  /** Open breach ids per facility, as last seen. */
  private readonly seen = new Map<string, ReadonlySet<string>>();

  constructor() {
    effect(() => {
      const facilityId = this.store.facilityId();
      const breaches = this.store.openAlerts().filter((alert) => alert.ruleId || alert.kind === 'proximity');
      untracked(() => this.announce(facilityId, breaches));
    });
  }

  private announce(facilityId: string, breaches: readonly AtAlert[]): void {
    const known = this.seen.get(facilityId);
    this.seen.set(facilityId, new Set(breaches.map((alert) => alert.id)));
    if (!known) return;
    for (const alert of breaches) {
      if (known.has(alert.id)) continue;
      if (alert.kind === 'proximity') {
        this.toast.danger(alert.title, `${alert.detail}. Open Alerts & Events to act on it.`);
        continue;
      }
      const notify = this.store.safetyZones().find((rule) => rule.id === alert.ruleId)?.notify;
      if (!notify?.channels.includes('app')) continue;
      this.toast.danger(alert.title, `${alert.detail}. Notified ${notifyLabel(notify)}. Open Alerts & Events to act on it.`);
    }
  }
}
