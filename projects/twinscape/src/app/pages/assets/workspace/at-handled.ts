import { effect, inject, untracked } from '@angular/core';
import { AssetStore } from './at-store';

/**
 * Ids of alerts whose status changed a moment ago (acknowledged, resolved, reopened), from any path:
 * a swipe, the drawer, another tab of the same store. A list uses it to fold away a row that left
 * because it was handled, while rows that leave because a filter changed simply go. Call it while
 * constructing a component.
 */
export function handledAlerts(): ReadonlySet<string> {
  const store = inject(AssetStore);
  const handled = new Set<string>();
  const last = new Map<string, string>();
  effect(() => {
    const alerts = store.alerts();
    untracked(() => {
      const seen = new Set<string>();
      for (const alert of alerts) {
        seen.add(alert.id);
        const before = last.get(alert.id);
        if (before && before !== alert.status) mark(alert.id);
        last.set(alert.id, alert.status);
      }
      // An alert whose condition cleared (the tag came back) is gone from the store: handled too.
      for (const id of last.keys()) {
        if (!seen.has(id)) {
          mark(id);
          last.delete(id);
        }
      }
    });
  });
  function mark(id: string): void {
    handled.add(id);
    setTimeout(() => handled.delete(id), 1500);
  }
  return handled;
}
