import { Asset } from './at.model';
import { AssetStore } from './at-store';
import { CONNECTIVITY, LIFECYCLE, TECH, bookValue, categoryMeta, downloadText, shortDate, toCsv } from './at.format';

/** Columns of the asset register export; the import template uses the same names so a round trip works. */
export const REGISTER_COLUMNS = ['name', 'category', 'tag', 'tech', 'serial', 'model', 'manufacturer', 'owner', 'zone', 'cost', 'purchased', 'warranty', 'service_days', 'critical'] as const;

/** One CSV of the register as it is now, with location, status and book value. Shared by Assets and Reports. */
export function exportRegister(store: AssetStore, assets: readonly Asset[], name: string): void {
  const now = store.now();
  const { timeZone } = store.facility();
  const iso = (at: number) => new Date(at).toISOString().slice(0, 10);
  const rows = assets.map((asset) => [
    asset.name,
    asset.category,
    asset.tagId,
    asset.tech,
    asset.serial,
    asset.model,
    asset.manufacturer,
    asset.owner,
    store.zoneName(asset.homeZoneId),
    asset.cost,
    iso(asset.purchasedAt),
    iso(asset.warrantyUntil),
    asset.serviceEveryDays ?? '',
    asset.critical ? 'yes' : 'no',
    categoryMeta(store.kind(), asset.category).label,
    store.locationLabel(asset),
    LIFECYCLE[asset.lifecycle].label,
    CONNECTIVITY[store.connectivity(asset)].label,
    TECH[asset.tech].label,
    shortDate(asset.lastSeenAt, timeZone),
    asset.custody?.holder ?? '',
    Math.round(bookValue(asset.cost, asset.purchasedAt, now)),
  ]);
  const head = [...REGISTER_COLUMNS, 'category_label', 'location', 'status', 'signal', 'tracking', 'last_seen', 'held_by', 'book_value'];
  downloadText(name, toCsv([head, ...rows]));
}
