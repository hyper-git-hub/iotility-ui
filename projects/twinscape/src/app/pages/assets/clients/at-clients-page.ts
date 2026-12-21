import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { AssetDrawer } from '../workspace/asset-drawer';
import { Asset, Client } from '../workspace/at.model';
import { DAY, ago, daysUntil, grouped, shortDate } from '../workspace/at.format';

/**
 * Clients (warehouses): who leases which storage, their contracts, how much of their stock is here,
 * and any of it sitting in someone else's area. WMS conflicts are reconciled from here.
 */
@Component({
  selector: 'app-at-clients-page',
  imports: [TsIcon, AtPageHeader, AssetDrawer],
  templateUrl: './at-clients-page.html',
  styleUrls: ['../workspace/at-shared.css', './at-clients-page.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtClientsPage {
  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);
  private readonly toast = inject(Toaster);
  protected readonly ago = ago;
  protected readonly grouped = grouped;

  protected readonly openId = signal<string | null>(null);

  protected readonly cards = computed(() =>
    this.store.clients().map((client) => {
      const stock = this.store.activeAssets().filter((asset) => asset.clientId === client.id);
      const misplaced = stock.filter((asset) => {
        const zone = this.store.zoneById().get(asset.zoneId);
        return !!zone?.clientId && zone.clientId !== client.id;
      });
      return { client, stock: stock.length, misplaced, days: daysUntil(client.contractEnd, this.store.now()) };
    }),
  );

  protected readonly conflicts = computed(() => this.store.activeAssets().filter((asset) => asset.wms && asset.wms.zoneId !== asset.zoneId));

  protected date(at: number): string {
    return shortDate(at, this.store.facility().timeZone);
  }

  protected zones(client: Client): string {
    return client.zoneIds.map((id) => this.store.zoneName(id)).join(', ');
  }

  protected contractTone(days: number): string {
    return days < 0 ? 'danger' : days <= this.store.thresholds().contractDays ? 'warning' : 'success';
  }

  protected contractLabel(days: number): string {
    if (days < 0) return 'Contract ended';
    return days <= this.store.thresholds().contractDays ? `Ends in ${days} days` : 'Active';
  }

  protected term(client: Client): string {
    return `${Math.round((client.contractEnd - client.contractStart) / (30 * DAY))} months`;
  }

  protected returnHome(asset: Asset): void {
    this.store.markReturnedHome(asset.id);
    this.toast.success('Returned home', `${asset.name} is back in ${this.store.zoneName(asset.homeZoneId)}`);
  }

  protected reconcile(asset: Asset, keep: 'tracked' | 'wms'): void {
    const code = asset.wms?.code ?? '';
    this.store.reconcileWms(asset.id, keep);
    this.toast.success(keep === 'tracked' ? 'WMS updated' : 'Moved back', keep === 'tracked' ? `${code} now at ${this.store.zoneName(asset.zoneId)}` : `${asset.name} returned to ${code}`);
  }
}
