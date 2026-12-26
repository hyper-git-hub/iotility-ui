import { AssetStore } from './at-store';
import { Asset } from './at.model';
import { ChipTone, DAY } from './at.format';

export type Priority = 'urgent' | 'overdue' | 'in-maintenance' | 'due-soon';

/** One asset that needs work, and why. */
export interface PriorityRow {
  readonly asset: Asset;
  readonly priority: Priority;
  readonly reason: string;
  readonly date?: number;
  /** A work order is already open for it. */
  readonly booked: boolean;
}

export const PRIORITY: Readonly<Record<Priority, { label: string; tone: ChipTone; rank: number }>> = {
  urgent: { label: 'Urgent', tone: 'danger', rank: 0 },
  overdue: { label: 'Overdue', tone: 'danger', rank: 1 },
  'in-maintenance': { label: 'In maintenance', tone: 'warning', rank: 2 },
  'due-soon': { label: 'Due soon', tone: 'info', rank: 3 },
};

/**
 * Assets that need work, most pressing first: in use but alarming (offline, flat tag or breaking a
 * safety rule), service overdue, already in maintenance, then service due inside the warning window.
 * Read inside a computed so it follows the store.
 */
export function maintenancePriority(store: AssetStore): PriorityRow[] {
  const now = store.now();
  const window = store.thresholds().serviceDueDays * DAY;
  const lowBattery = store.thresholds().batteryLowPct;
  const openOrders = new Map(store.workOrders().filter((order) => order.status === 'scheduled' || order.status === 'in-progress').map((order) => [order.assetId, order]));
  const rows: PriorityRow[] = [];
  for (const asset of store.activeAssets()) {
    const order = openOrders.get(asset.id);
    const booked = !!order;
    const next = store.nextServiceAt(asset);
    if (asset.lifecycle === 'in_use') {
      const reason =
        store.connectivity(asset) === 'missing'
          ? 'Offline while in active use'
          : asset.battery !== null && asset.battery < lowBattery
            ? `Tag battery ${asset.battery}% while in active use`
            : store.breaches(asset).length
              ? 'Breaking a safety zone while in active use'
              : '';
      if (reason) {
        rows.push({ asset, priority: 'urgent', reason, booked });
        continue;
      }
    }
    if (asset.lifecycle === 'maintenance') rows.push({ asset, priority: 'in-maintenance', reason: order?.title ?? 'Awaiting service', date: order?.dueAt, booked });
    else if (next !== null && next < now) rows.push({ asset, priority: 'overdue', reason: `Service every ${asset.serviceEveryDays} days`, date: next, booked });
    else if (next !== null && next - now <= window) rows.push({ asset, priority: 'due-soon', reason: `Service every ${asset.serviceEveryDays} days`, date: next, booked });
  }
  return rows.sort((a, b) => PRIORITY[a.priority].rank - PRIORITY[b.priority].rank || (a.date ?? 0) - (b.date ?? 0));
}

export type FlagType = 'violation' | 'wms';

/** One asset out of place: breaking a safety zone, or not where the WMS says it is. */
export interface ComplianceFlag {
  readonly type: FlagType;
  readonly asset: Asset;
  readonly detail: string;
}

export const FLAG: Readonly<Record<FlagType, { label: string; tone: ChipTone }>> = {
  violation: { label: 'Zone violation', tone: 'danger' },
  wms: { label: 'WMS conflict', tone: 'warning' },
};

/** Every zone violation and WMS conflict in the open facility. Read inside a computed. */
export function complianceFlags(store: AssetStore): ComplianceFlag[] {
  return store.assets().flatMap((asset) => {
    const out: ComplianceFlag[] = store.breaches(asset).map((rule) => ({ type: 'violation' as const, asset, detail: `${rule.name} (${rule.rule === 'keep-in' ? 'must stay inside' : 'not allowed in'})` }));
    if (asset.wms && store.wmsConflict(asset)) out.push({ type: 'wms', asset, detail: `WMS recorded ${asset.wms.code} in ${store.zoneName(asset.wms.zoneId)}, seen in ${store.zoneName(asset.zoneId)}` });
    return out;
  });
}
