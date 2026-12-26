import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Drawer, Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { ALERT_KIND, SEVERITY, ago, notifyLabel, shortDate } from '../workspace/at.format';

/** Snooze lengths offered on an alert, in minutes. */
const SNOOZE = [15, 60, 240] as const;

/**
 * One alert: what fired, where, and what to do. Acknowledge (optionally for a while), resolve with a
 * note, or act on the thing itself: open the asset, return it home or go to the person.
 */
@Component({
  selector: 'at-alert-drawer',
  imports: [Drawer, TsIcon],
  templateUrl: './at-alert-drawer.html',
  styleUrls: ['../workspace/at-shared.css', '../workspace/asset-drawer.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtAlertDrawer {
  readonly alertId = input<string | null>(null);
  readonly closed = output<void>();
  readonly openAsset = output<string>();

  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);
  private readonly toast = inject(Toaster);
  protected readonly kind = ALERT_KIND;
  protected readonly severity = SEVERITY;
  protected readonly snooze = SNOOZE;
  protected readonly ago = ago;

  protected readonly note = signal('');
  protected readonly alert = computed(() => this.store.alerts().find((item) => item.id === this.alertId()));
  protected readonly asset = computed(() => (this.alert()?.assetId ? this.store.assetById().get(this.alert()!.assetId!) : undefined));
  protected readonly person = computed(() => (this.alert()?.personId ? this.store.people().find((item) => item.id === this.alert()!.personId) : undefined));
  protected readonly rule = computed(() => (this.alert()?.ruleId ? this.store.safetyZones().find((item) => item.id === this.alert()!.ruleId) : undefined));
  protected readonly notified = notifyLabel;
  protected readonly canReturnHome = computed(() => {
    const alert = this.alert();
    const asset = this.asset();
    return !!asset && (alert?.kind === 'geofence' || alert?.kind === 'wms') && asset.zoneId !== asset.homeZoneId;
  });

  constructor() {
    effect(() => {
      this.alertId();
      untracked(() => this.note.set(''));
    });
  }

  protected date(at: number): string {
    return shortDate(at, this.store.facility().timeZone);
  }

  protected snoozeLabel(minutes: number): string {
    return minutes < 60 ? `${minutes} min` : `${minutes / 60} h`;
  }

  protected acknowledge(minutes?: number): void {
    const alert = this.alert();
    if (!alert) return;
    this.store.acknowledge(alert.id, this.note().trim() || undefined, minutes);
    this.toast.info(minutes ? `Snoozed for ${this.snoozeLabel(minutes)}` : 'Acknowledged', alert.title);
  }

  protected resolve(): void {
    const alert = this.alert();
    if (!alert) return;
    this.store.resolve(alert.id, this.note().trim() || undefined);
    this.toast.success('Resolved', alert.title);
    this.closed.emit();
  }

  protected returnHome(): void {
    const asset = this.asset();
    if (!asset) return;
    this.store.markReturnedHome(asset.id);
    this.toast.success('Returned to zone', `${asset.name} is back in ${this.store.zoneName(asset.homeZoneId)}`);
  }
}
