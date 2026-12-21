import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BarChart, ChartCard, ChartSeries, StatCard } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { TsFloorMap } from '../../../shared/ui/floor-map/floor-map';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { AssetDrawer } from '../workspace/asset-drawer';
import { atFloorMap, atZoneOverlays } from '../workspace/at-floor-map';
import { ALERT_KIND, SEVERITY, ago, dueLabel, grouped, money } from '../workspace/at.format';

/**
 * Indoor Asset Tracker overview: live figures that open the page behind them, the floor with
 * assets per zone, what needs attention now, how each category is being used, and the service
 * work coming up.
 */
@Component({
  selector: 'app-at-overview-page',
  imports: [RouterLink, StatCard, ChartCard, BarChart, TsIcon, TsFloorMap, AtPageHeader, AssetDrawer],
  templateUrl: './at-overview-page.html',
  styleUrls: ['../workspace/at-shared.css', './at-overview-page.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtOverviewPage {
  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);
  protected readonly alertKind = ALERT_KIND;
  protected readonly severity = SEVERITY;
  protected readonly ago = ago;
  protected readonly grouped = grouped;
  protected readonly dueLabel = dueLabel;

  protected readonly openAsset = signal<string | null>(null);
  protected readonly summary = this.store.summary;
  protected readonly value = computed(() => money(this.summary().value, this.store.facility().currency));
  protected readonly plan = computed(() => atFloorMap(this.store, this.store.floor(), new Set(['assets'])));
  protected readonly overlays = computed(() => atZoneOverlays(this.store, this.store.floor()));
  protected readonly attention = computed(() => this.store.openAlerts().slice(0, 6));

  /** In use / available / maintenance per category: where the fleet is short or idle. */
  protected readonly usage = computed(() => {
    const categories = this.store.categories();
    const keys = Object.keys(categories);
    const count = (key: string, lifecycle: string) => this.store.activeAssets().filter((asset) => asset.category === key && asset.lifecycle === lifecycle).length;
    const series: ChartSeries[] = [
      { name: 'In use', data: keys.map((key) => count(key, 'in_use')), color: '#6366f1' },
      { name: 'Available', data: keys.map((key) => count(key, 'available')), color: '#22c55e' },
      { name: 'Maintenance', data: keys.map((key) => count(key, 'maintenance')), color: '#f59e0b' },
    ];
    return { categories: keys.map((key) => categories[key].label), series };
  });

  protected readonly upcoming = computed(() => {
    const now = this.store.now();
    return this.store
      .activeAssets()
      .flatMap((asset) => {
        const next = this.store.nextServiceAt(asset);
        return next !== null && next - now < 30 * 86_400_000 && asset.lifecycle !== 'maintenance' ? [{ asset, next }] : [];
      })
      .sort((a, b) => a.next - b.next)
      .slice(0, 6);
  });

  protected openAlert(assetId: string | undefined): void {
    if (assetId) this.openAsset.set(assetId);
    else this.links.go('alerts');
  }
}
