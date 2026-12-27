import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { Drawer, Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { TsSelect } from '../../../shared/ui/select/select';
import { TsFloorMap } from '../../../shared/ui/floor-map/floor-map';
import { FloorMapFocus } from '../../../shared/ui/floor-map/floor-map.model';
import { atFloorDevices, atFloorPlan, atZoneOverlays } from '../workspace/at-floor-map';
import { AtPrivacy } from '../workspace/at-privacy';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { ALERT_KIND, SEVERITY, ago, notifyLabel, shortDate } from '../workspace/at.format';

/** Snooze lengths offered on an alert, in minutes. */
const SNOOZE = [15, 60, 240] as const;

/**
 * One alert: what fired, where (a live map of the spot), and what to do. Hand it to someone,
 * acknowledge (optionally for a while), resolve with a note, or act on the thing itself: open the
 * asset, return it home or go to the person.
 */
@Component({
  selector: 'at-alert-drawer',
  imports: [Drawer, TsIcon, TsSelect, TsFloorMap],
  templateUrl: './at-alert-drawer.html',
  styleUrls: ['../workspace/at-shared.css', '../workspace/asset-drawer.css', './at-alert-drawer.css'],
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

  private readonly privacy = inject(AtPrivacy);

  /** Where the alert is now: its asset or person if it has one, else its zone, on that zone's floor. */
  protected readonly where = computed(() => {
    const alert = this.alert();
    if (!alert) return null;
    const asset = this.asset();
    const person = this.person();
    const zone = this.store.zoneById().get(asset?.zoneId ?? person?.zoneId ?? alert.zoneId ?? '');
    const floor = zone ? this.store.floors().find((item) => item.id === zone.floorId) : undefined;
    if (!zone || !floor) return null;
    return { zone, floor, many: this.store.floors().length > 1 };
  });
  private readonly whereFloorId = computed(() => this.where()?.floor.id ?? null);
  private readonly whereFloor = computed(() => this.store.floors().find((floor) => floor.id === this.whereFloorId()));
  /** The floor laid out once; the alert's asset and the people around it move on it live. */
  protected readonly wherePlan = computed(() => {
    const floor = this.whereFloor();
    return floor ? atFloorPlan(this.store, floor) : null;
  });
  protected readonly whereDevices = computed(() => {
    const floor = this.whereFloor();
    return floor ? atFloorDevices(this.store, floor, new Set(['assets', 'people'] as const), { showNames: this.privacy.showNames() }) : [];
  });
  protected readonly whereOverlays = computed(() => {
    const floor = this.whereFloor();
    return floor ? atZoneOverlays(this.store, floor) : {};
  });
  protected readonly mapFocus = signal<FloorMapFocus | null>(null);
  private focusSeq = 0;

  /** "Assign to": nobody, you, or anyone on the facility's staff. */
  protected readonly assignOptions = computed(() => [{ id: '', label: 'Nobody yet', description: 'Unassigned' }, ...this.store.assignees()]);

  constructor() {
    effect(() => {
      const id = this.alertId();
      untracked(() => {
        this.note.set('');
        // Each alert opened flies its small map to the asset, person or zone it is about.
        const alert = id ? this.store.alerts().find((item) => item.id === id) : undefined;
        if (!alert) return;
        const target = alert.assetId ?? alert.personId;
        this.mapFocus.set(target ? { kind: 'device', id: target, seq: ++this.focusSeq } : alert.zoneId ? { kind: 'room', id: alert.zoneId, seq: ++this.focusSeq } : null);
      });
    });
  }

  protected assign(to: string): void {
    const alert = this.alert();
    if (!alert) return;
    this.store.assign(alert.id, to || null);
    if (to) this.toast.info(`Assigned to ${to}`, alert.title);
    else this.toast.info('Unassigned', alert.title);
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
