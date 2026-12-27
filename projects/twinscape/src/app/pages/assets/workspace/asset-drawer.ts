import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Decode, Drawer, Segmented, Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { Asset } from './at.model';
import { AssetStore } from './at-store';
import { motionLabel } from './at-floor-map';
import { AssetLinks } from './at-links';
import { AssetAction, AssetDialog } from './asset-dialog';
import { AssetEditor } from './asset-editor';
import { printLabels } from './at-labels';
import { CONNECTIVITY, LIFECYCLE, MOTION, TECH, WORK_KIND, WORK_STATUS, ago, categoryMeta, dueLabel, shortDate, stamp } from './at.format';

type Tab = 'movement' | 'maintenance' | 'audit';

/**
 * Everything about one asset in a side drawer: where it is and how sure we are, who holds it, its
 * value, warranty and service, its movement and audit trail, and the lifecycle actions the current
 * role is allowed to take. Any page can open it.
 */
@Component({
  selector: 'at-asset-drawer',
  imports: [RouterLink, Decode, Drawer, Segmented, TsIcon, AssetDialog, AssetEditor],
  templateUrl: './asset-drawer.html',
  styleUrl: './asset-drawer.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AssetDrawer {
  readonly assetId = input<string | null>(null);
  /** Hide "Show on map" when the drawer is already open over the map. */
  readonly mapLink = input(true);
  readonly closed = output<void>();

  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);
  private readonly toast = inject(Toaster);
  protected readonly lifecycle = LIFECYCLE;
  protected readonly connectivityMeta = CONNECTIVITY;
  /** Moving, or stationary and for how long: with where it is, all indoor tracking reports. */
  protected readonly motionChip = computed(() => {
    const asset = this.asset();
    if (!asset || asset.lifecycle === 'retired') return null;
    return { tone: MOTION[this.store.motion(asset).state].tone, text: motionLabel(this.store, asset, this.store.now()) };
  });
  protected readonly workKind = WORK_KIND;
  protected readonly workStatus = WORK_STATUS;
  protected readonly ago = ago;
  protected readonly dueLabel = dueLabel;

  protected readonly tab = signal<Tab>('movement');
  protected readonly tabs = [
    { id: 'movement', label: 'Movement' },
    { id: 'maintenance', label: 'Maintenance' },
    { id: 'audit', label: 'Audit trail' },
  ];
  protected readonly action = signal<AssetAction | null>(null);
  protected readonly editing = signal<Asset | null | undefined>(undefined);

  protected readonly asset = computed(() => {
    const id = this.assetId();
    return id ? (this.store.assetById().get(id) ?? null) : null;
  });
  protected readonly meta = computed(() => {
    const asset = this.asset();
    return asset ? categoryMeta(this.store.kind(), asset.category) : null;
  });
  protected readonly state = computed(() => {
    const asset = this.asset();
    return asset ? this.store.connectivity(asset) : 'online';
  });
  protected readonly tech = computed(() => TECH[this.asset()?.tech ?? 'ble']);
  protected readonly movements = computed(() => (this.asset() ? this.store.movementsFor(this.asset()!.id).slice(0, 20) : []));
  protected readonly orders = computed(() => (this.asset() ? this.store.ordersFor(this.asset()!.id) : []));
  protected readonly audit = computed(() => (this.asset() ? this.store.auditFor(this.asset()!.id) : []));
  protected readonly openOrder = computed(() => this.orders().find((order) => order.status === 'scheduled' || order.status === 'in-progress'));
  protected readonly alerts = computed(() => this.store.openAlerts().filter((alert) => alert.assetId === this.asset()?.id));
  protected readonly awayFromHome = computed(() => {
    const asset = this.asset();
    return !!asset && asset.zoneId !== asset.homeZoneId && this.alerts().some((alert) => alert.kind === 'geofence');
  });
  protected readonly facts = computed(() => {
    const asset = this.asset();
    if (!asset) return null;
    const now = this.store.now();
    const facility = this.store.facility();
    const next = this.store.nextServiceAt(asset);
    return {
      purchased: shortDate(asset.purchasedAt, facility.timeZone),
      warranty: asset.warrantyUntil < now ? `Ended ${shortDate(asset.warrantyUntil, facility.timeZone)}` : `Until ${shortDate(asset.warrantyUntil, facility.timeZone)}`,
      warrantyEnded: asset.warrantyUntil < now,
      service: next === null ? 'No planned service' : `${dueLabel(next, now)} · every ${asset.serviceEveryDays} days`,
      serviceOverdue: next !== null && next < now,
    };
  });

  protected stampOf(at: number): string {
    return stamp(at, this.store.facility().timeZone);
  }

  protected run(kind: 'checkout' | 'checkin' | 'extend' | 'work' | 'dispose'): void {
    const asset = this.asset();
    if (asset) this.action.set({ kind, asset } as AssetAction);
  }

  protected complete(): void {
    const asset = this.asset();
    const order = this.openOrder();
    if (!asset || !order) return;
    if (order.status === 'scheduled') {
      this.store.startWorkOrder(order.id);
      this.toast.info('Work started', `${asset.name} is out of service`);
      return;
    }
    this.action.set({ kind: 'complete', asset, order });
  }

  protected returnHome(): void {
    const asset = this.asset();
    if (!asset) return;
    this.store.markReturnedHome(asset.id);
    this.toast.success('Marked as returned', `${asset.name} · ${this.store.zoneName(asset.homeZoneId)}`);
  }

  protected print(): void {
    const asset = this.asset();
    if (asset && !printLabels([asset], this.store.facility().name)) this.toast.danger('Label window blocked', 'Allow pop-ups for this site to print labels.');
  }
}
