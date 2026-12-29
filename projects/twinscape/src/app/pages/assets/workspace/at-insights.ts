import { AssetStore } from './at-store';
import { Asset } from './at.model';
import { ChipTone } from './at.format';

export type FlagType = 'violation';

/** One asset breaking a safety rule where it stands. */
export interface ComplianceFlag {
  readonly type: FlagType;
  readonly asset: Asset;
  readonly detail: string;
}

export const FLAG: Readonly<Record<FlagType, { label: string; tone: ChipTone }>> = {
  violation: { label: 'Rule breach', tone: 'danger' },
};

/** Every asset breaking a safety rule in the open facility. Read inside a computed. */
export function complianceFlags(store: AssetStore): ComplianceFlag[] {
  return store.assets().flatMap((asset) =>
    store.breaches(asset).map((rule) => ({ type: 'violation' as const, asset, detail: `${rule.name} (${rule.rule === 'exit' ? 'left its zones' : 'entered a watched zone'})` })),
  );
}
