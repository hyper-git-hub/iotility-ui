import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Segmented } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetDrawer } from '../workspace/asset-drawer';
import { Asset, Zone } from '../workspace/at.model';
import { categoryMeta, grouped } from '../workspace/at.format';
import { FLAG, FlagType, complianceFlags } from '../workspace/at-insights';

type FlagFilter = 'all' | FlagType;

interface ZoneHealth {
  readonly zone: Zone;
  readonly total: number;
  readonly flagged: number;
}

/**
 * Zone compliance: which zones hold assets that shouldn't be there, and every asset breaking a safety
 * zone or out of step with the WMS, so a supervisor can clear them one by one.
 */
@Component({
  selector: 'app-at-compliance-page',
  imports: [Segmented, TsIcon, AtPageHeader, AssetDrawer],
  templateUrl: './at-compliance-page.html',
  styleUrls: ['../workspace/at-shared.css', './at-compliance-page.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtCompliancePage {
  protected readonly store = inject(AssetStore);
  protected readonly flagMeta = FLAG;
  protected readonly grouped = grouped;

  protected readonly show = signal<FlagFilter>('all');
  protected readonly openId = signal<string | null>(null);

  protected readonly flags = computed(() => complianceFlags(this.store));

  protected readonly rows = computed(() => (this.show() === 'all' ? this.flags() : this.flags().filter((flag) => flag.type === this.show())));

  protected readonly figures = computed(() => {
    const flags = this.flags();
    return { violations: flags.filter((flag) => flag.type === 'violation').length, wms: flags.filter((flag) => flag.type === 'wms').length, total: new Set(flags.map((flag) => flag.asset.id)).size };
  });

  protected readonly filterOptions = computed(() => [
    { id: 'all', label: `All (${this.flags().length})` },
    { id: 'violation', label: `Zone Violations (${this.figures().violations})` },
    { id: 'wms', label: `WMS Conflicts (${this.figures().wms})` },
  ]);

  /** Every zone that holds assets, with how many of those are flagged. */
  protected readonly zones = computed<ZoneHealth[]>(() => {
    const flagged = new Set(this.flags().map((flag) => flag.asset.id));
    return this.store
      .zones()
      .map((zone) => {
        const here = this.store.assets().filter((asset) => asset.zoneId === zone.id);
        return { zone, total: here.length, flagged: here.filter((asset) => flagged.has(asset.id)).length };
      })
      .filter((health) => health.total > 0);
  });

  protected setShow(value: string): void {
    this.show.set(value === 'violation' || value === 'wms' ? value : 'all');
  }

  protected iconFor(asset: Asset) {
    return categoryMeta(this.store.kind(), asset.category).icon;
  }
}
