import { IconName } from '../../../shared/ui/icons';
import { AssetStore } from '../workspace/at-store';
import { AuditEntry, Lifecycle } from '../workspace/at.model';
import { ALERT_KIND, CONNECTIVITY, DISPOSAL_METHOD, DISPOSAL_STATUS, LIFECYCLE, SEVERITY, TECH, WORK_KIND, WORK_STATUS, categoryMeta, shortDate } from '../workspace/at.format';
import { FLAG, PRIORITY, complianceFlags, maintenancePriority } from '../workspace/at-insights';

/** A cell shown as text; dates carry a number so they sort by time, not alphabetically. */
export type ReportCell = string | number | { readonly text: string; readonly sort: number };
export type ReportRow = Readonly<Record<string, ReportCell>>;

export interface ReportColumn {
  readonly key: string;
  readonly label: string;
  readonly numeric?: boolean;
}

export interface ReportTable {
  readonly columns: readonly ReportColumn[];
  readonly rows: readonly ReportRow[];
}

export interface ReportDef {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly icon: IconName;
  /** Built on demand; read inside a computed so it follows the store. */
  readonly build: (store: AssetStore) => ReportTable;
}

export function cellText(cell: ReportCell | undefined): string {
  if (cell === undefined) return '';
  return typeof cell === 'object' ? cell.text : String(cell);
}

export function cellSort(cell: ReportCell | undefined): string | number {
  if (cell === undefined) return '';
  return typeof cell === 'object' ? cell.sort : cell;
}

function date(store: AssetStore, at: number | null | undefined): ReportCell {
  return at ? { text: shortDate(at, store.facility().timeZone), sort: at } : '';
}

function assetName(store: AssetStore, assetId: string): string {
  return store.assetById().get(assetId)?.name ?? assetId;
}

function auditTable(store: AssetStore, entries: readonly AuditEntry[]): ReportTable {
  return {
    columns: [
      { key: 'at', label: 'Date' },
      { key: 'asset', label: 'Asset' },
      { key: 'action', label: 'Action' },
      { key: 'detail', label: 'Detail' },
      { key: 'by', label: 'By' },
    ],
    rows: entries.map((entry) => ({ at: date(store, entry.at), asset: assetName(store, entry.assetId), action: entry.action, detail: entry.detail, by: entry.actor })),
  };
}

const UTILISATION: readonly Lifecycle[] = ['in_use', 'available', 'maintenance'];

/** The six reports the demo offers, then the logs Twinscape adds. */
export const REPORTS: readonly ReportDef[] = [
  {
    id: 'inventory',
    title: 'Asset Inventory',
    description: 'Full fleet snapshot — every asset, every field',
    icon: 'list',
    build: (store) => ({
      columns: [
        { key: 'name', label: 'Asset' },
        { key: 'category', label: 'Category' },
        { key: 'tag', label: 'Tag ID' },
        { key: 'tech', label: 'Tech' },
        { key: 'zone', label: 'Zone' },
        { key: 'status', label: 'Status' },
        { key: 'signal', label: 'Signal' },
        { key: 'battery', label: 'Battery', numeric: true },
        { key: 'wms', label: 'WMS Location' },
        { key: 'serial', label: 'Serial' },
        { key: 'owner', label: 'Owner' },
        { key: 'seen', label: 'Last Seen' },
      ],
      rows: store.assets().map((asset) => ({
        name: asset.name,
        category: categoryMeta(store.kind(), asset.category).label,
        tag: asset.tagId,
        tech: TECH[asset.tech].label,
        zone: store.locationLabel(asset),
        status: LIFECYCLE[asset.lifecycle].label,
        signal: CONNECTIVITY[store.connectivity(asset)].label,
        battery: asset.battery ?? '',
        wms: asset.wms?.code ?? '',
        serial: asset.serial,
        owner: asset.owner,
        seen: date(store, asset.lastSeenAt),
      })),
    }),
  },
  {
    id: 'maintenance',
    title: 'Maintenance & Compliance',
    description: 'Service history and overdue items',
    icon: 'sliders',
    build: (store) => ({
      columns: [
        { key: 'priority', label: 'Priority' },
        { key: 'asset', label: 'Asset' },
        { key: 'zone', label: 'Zone' },
        { key: 'reason', label: 'Reason' },
        { key: 'status', label: 'Status' },
        { key: 'assignee', label: 'Assignee' },
        { key: 'date', label: 'Date' },
      ],
      rows: [
        ...maintenancePriority(store).map((row) => ({
          priority: PRIORITY[row.priority].label,
          asset: row.asset.name,
          zone: store.zoneName(row.asset.zoneId),
          reason: row.reason,
          status: row.booked ? 'Order open' : 'Not booked',
          assignee: '',
          date: date(store, row.date),
        })),
        ...store
          .workOrders()
          .filter((order) => order.status === 'done')
          .map((order) => ({
            priority: 'Done',
            asset: assetName(store, order.assetId),
            zone: store.zoneName(store.assetById().get(order.assetId)?.zoneId),
            reason: `${WORK_KIND[order.kind]} · ${order.title}`,
            status: WORK_STATUS[order.status].label,
            assignee: order.assignee,
            date: date(store, order.completedAt ?? order.dueAt),
          })),
      ],
    }),
  },
  {
    id: 'compliance',
    title: 'Zone Compliance',
    description: 'Zone violations and WMS location conflicts',
    icon: 'warning',
    build: (store) => ({
      columns: [
        { key: 'type', label: 'Type' },
        { key: 'asset', label: 'Asset' },
        { key: 'home', label: 'Home zone' },
        { key: 'location', label: 'Current Location' },
        { key: 'detail', label: 'Detail' },
      ],
      rows: complianceFlags(store).map((flag) => ({
        type: FLAG[flag.type].label,
        asset: flag.asset.name,
        home: store.zoneName(flag.asset.homeZoneId),
        location: store.locationLabel(flag.asset),
        detail: flag.detail,
      })),
    }),
  },
  {
    id: 'utilisation',
    title: 'Asset Utilization',
    description: 'In-use vs. available vs. maintenance by zone',
    icon: 'meter',
    build: (store) => ({
      columns: [
        { key: 'zone', label: 'Zone' },
        { key: 'in_use', label: 'In use', numeric: true },
        { key: 'available', label: 'Available', numeric: true },
        { key: 'maintenance', label: 'Maintenance', numeric: true },
        { key: 'total', label: 'Total', numeric: true },
        { key: 'pct', label: 'Utilization %', numeric: true },
      ],
      rows: store
        .zones()
        .map((zone) => {
          const items = store.activeAssets().filter((asset) => asset.zoneId === zone.id);
          const count = (state: Lifecycle) => items.filter((asset) => asset.lifecycle === state).length;
          const [inUse, available, maintenance] = UTILISATION.map(count);
          return { zone: zone.name, in_use: inUse, available, maintenance, total: items.length, pct: items.length ? Math.round((inUse / items.length) * 100) : 0 };
        })
        .filter((row) => row.total > 0),
    }),
  },
  {
    id: 'disposals',
    title: 'Disposal & Write-off',
    description: 'Retired assets, method and decision',
    icon: 'trash',
    build: (store) => ({
      columns: [
        { key: 'status', label: 'Status' },
        { key: 'asset', label: 'Asset' },
        { key: 'reason', label: 'Reason' },
        { key: 'method', label: 'Method' },
        { key: 'requested', label: 'Requested by' },
        { key: 'decided', label: 'Decided by' },
        { key: 'date', label: 'Date' },
      ],
      rows: store.disposals().map((item) => ({
        status: DISPOSAL_STATUS[item.status].label,
        asset: assetName(store, item.assetId),
        reason: item.reason,
        method: DISPOSAL_METHOD[item.method],
        requested: item.requestedBy,
        decided: item.decidedBy ?? '',
        date: date(store, item.completedAt ?? item.decidedAt ?? item.requestedAt),
      })),
    }),
  },
  {
    id: 'movements',
    title: 'Asset Movement History',
    description: 'Location trail for a chosen asset',
    icon: 'arrow',
    build: (store) => ({
      columns: [
        { key: 'at', label: 'Date' },
        { key: 'asset', label: 'Asset' },
        { key: 'from', label: 'From' },
        { key: 'to', label: 'To' },
      ],
      rows: store
        .movements()
        .slice()
        .sort((a, b) => b.at - a.at)
        .map((move) => ({ at: date(store, move.at), asset: assetName(store, move.assetId), from: store.zoneName(move.fromZoneId), to: store.zoneName(move.toZoneId) })),
    }),
  },
  {
    id: 'alerts',
    title: 'Alert Log',
    description: 'Every alert raised, its severity and who handled it',
    icon: 'bell',
    build: (store) => ({
      columns: [
        { key: 'at', label: 'Raised' },
        { key: 'type', label: 'Type' },
        { key: 'severity', label: 'Severity' },
        { key: 'title', label: 'Alert' },
        { key: 'zone', label: 'Zone' },
        { key: 'status', label: 'Status' },
        { key: 'by', label: 'Handled by' },
      ],
      rows: store.alerts().map((alert) => ({
        at: date(store, alert.createdAt),
        type: ALERT_KIND[alert.kind].label,
        severity: SEVERITY[alert.severity],
        title: alert.title,
        zone: store.zoneName(alert.zoneId),
        status: alert.status,
        by: alert.handledBy ?? '',
      })),
    }),
  },
  {
    id: 'custody',
    title: 'Custody History',
    description: 'Issues and returns, by asset, holder and user',
    icon: 'user',
    build: (store) => auditTable(store, store.auditLog().filter((entry) => entry.action === 'checked-out' || entry.action === 'checked-in')),
  },
  {
    id: 'audit',
    title: 'Audit Trail',
    description: 'Every change made to any asset, with the user who made it',
    icon: 'history',
    build: (store) => auditTable(store, store.auditLog()),
  },
];
