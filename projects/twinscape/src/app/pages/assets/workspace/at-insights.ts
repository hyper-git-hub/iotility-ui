import { AssetStore } from './at-store';
import { Asset } from './at.model';
import { ChipTone } from './at.format';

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
