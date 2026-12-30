import { IconName } from '../../../shared/ui/icons';
import { AssetStore } from '../workspace/at-store';
import { AuditEntry } from '../workspace/at.model';
import { ALERT_KIND, CONNECTIVITY, DISPOSAL_METHOD, DISPOSAL_STATUS, LIFECYCLE, SEVERITY, TECH, ago, categoryMeta, shortDate, stamp } from '../workspace/at.format';
import { FLAG, complianceFlags } from '../workspace/at-insights';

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
  /** Column keys offered as filters in the preview; each lists the values found in that column. */
  readonly filters: readonly string[];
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

/** A date and time, for "last seen" columns, sortable by time. */
function moment(store: AssetStore, at: number): ReportCell {
  return { text: stamp(at, store.facility().timeZone), sort: at };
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

/** The reports the tracker offers: snapshots of what is tracked, then the logs behind them. */
export const REPORTS: readonly ReportDef[] = [
  {
    id: 'inventory',
    title: 'Asset Inventory',
    description: 'Full fleet snapshot — every asset, every field',
    icon: 'list',
    filters: ['category', 'tech', 'zone', 'status', 'lifecycle'],
    build: (store) => ({
      columns: [
        { key: 'name', label: 'Asset' },
        { key: 'category', label: 'Category' },
        { key: 'tag', label: 'Tag ID' },
        { key: 'tech', label: 'Tech' },
        { key: 'zone', label: 'Zone' },
        { key: 'status', label: 'Status' },
        { key: 'lifecycle', label: 'Lifecycle' },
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
        status: CONNECTIVITY[store.connectivity(asset)].label,
        lifecycle: LIFECYCLE[asset.lifecycle].label,
        serial: asset.serial,
        owner: asset.owner,
        seen: moment(store, asset.lastSeenAt),
      })),
    }),
  },
  {
    id: 'compliance',
    title: 'Rule Breaches',
    description: 'Assets breaking a safety rule right now',
    icon: 'warning',
    filters: ['type', 'location'],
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
    id: 'connectivity',
    title: 'Connectivity by Zone',
    description: 'Online and offline assets per zone, with reader coverage',
    icon: 'sensor',
    filters: ['zone'],
    build: (store) => ({
      columns: [
        { key: 'zone', label: 'Zone' },
        { key: 'online', label: 'Online', numeric: true },
        { key: 'offline', label: 'Offline', numeric: true },
        { key: 'total', label: 'Total', numeric: true },
        { key: 'pct', label: 'Online %', numeric: true },
        { key: 'readers', label: 'Readers' },
      ],
      rows: store
        .zones()
        .map((zone) => {
          const items = store.activeAssets().filter((asset) => asset.zoneId === zone.id);
          const offline = items.filter((asset) => store.connectivity(asset) === 'offline').length;
          const readers = store.readers().filter((reader) => reader.zoneId === zone.id);
          const down = readers.filter((reader) => store.readerStatus(reader) === 'offline').length;
          return {
            zone: zone.name,
            online: items.length - offline,
            offline,
            total: items.length,
            pct: items.length ? Math.round(((items.length - offline) / items.length) * 100) : 0,
            readers: readers.length ? (down ? `${down} of ${readers.length} offline` : `${readers.length} online`) : 'None',
          };
        })
        .filter((row) => row.total > 0),
    }),
  },
  {
    id: 'offline',
    title: 'Offline Assets',
    description: 'Assets not reporting, with where and when they were last seen',
    icon: 'wifiOff',
    filters: ['tech', 'zone'],
    build: (store) => ({
      columns: [
        { key: 'name', label: 'Asset' },
        { key: 'tag', label: 'Tag ID' },
        { key: 'tech', label: 'Tech' },
        { key: 'zone', label: 'Last seen in' },
        { key: 'seen', label: 'Last seen' },
        { key: 'silent', label: 'Silent for' },
      ],
      rows: store
        .activeAssets()
        .filter((asset) => store.connectivity(asset) === 'offline')
        .sort((a, b) => a.lastSeenAt - b.lastSeenAt)
        .map((asset) => ({
          name: asset.name,
          tag: asset.tagId,
          tech: TECH[asset.tech].label,
          zone: store.locationLabel(asset),
          seen: moment(store, asset.lastSeenAt),
          silent: { text: ago(asset.lastSeenAt, store.now()).replace(/ ago$/, ''), sort: asset.lastSeenAt },
        })),
    }),
  },
  {
    id: 'readers',
    title: 'Reader Status',
    description: 'Every BLE gateway and RFID gate, online or offline',
    icon: 'chip',
    filters: ['tech', 'zone', 'status'],
    build: (store) => ({
      columns: [
        { key: 'name', label: 'Reader' },
        { key: 'tech', label: 'Tech' },
        { key: 'zone', label: 'Zone' },
        { key: 'status', label: 'Status' },
        { key: 'heartbeat', label: 'Last heartbeat' },
      ],
      rows: store.readers().map((reader) => ({
        name: reader.name,
        tech: TECH[reader.tech].label,
        zone: store.zoneName(reader.zoneId),
        status: CONNECTIVITY[store.readerStatus(reader)].label,
        heartbeat: moment(store, reader.lastHeartbeatAt),
      })),
    }),
  },
  {
    id: 'disposals',
    title: 'Disposal & Write-off',
    description: 'Retired assets, method and decision',
    icon: 'trash',
    filters: ['status', 'method', 'reason'],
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
    filters: ['asset', 'from', 'to'],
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
    filters: ['type', 'severity', 'status', 'zone'],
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
    id: 'audit',
    title: 'Audit Trail',
    description: 'Every change made to any asset, with the user who made it',
    icon: 'history',
    filters: ['action', 'by'],
    build: (store) => auditTable(store, store.auditLog()),
  },
];
