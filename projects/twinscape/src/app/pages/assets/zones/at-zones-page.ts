import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Modal, Switch, Toaster } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { SafetyZone } from '../workspace/at.model';
import { grouped } from '../workspace/at.format';
import { SafetyZoneEditor } from './safety-zone-editor';

/**
 * Safety zones: the keep-in and keep-out rules over the facility's zones, with how many tags break
 * each one right now, and every physical zone with its reader coverage and occupancy.
 */
@Component({
  selector: 'app-at-zones-page',
  imports: [Modal, Switch, TsIcon, AtPageHeader, SafetyZoneEditor],
  templateUrl: './at-zones-page.html',
  styleUrls: ['../workspace/at-shared.css', '../workspace/asset-dialog.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtZonesPage {
  protected readonly store = inject(AssetStore);
  protected readonly links = inject(AssetLinks);
  private readonly toast = inject(Toaster);
  protected readonly grouped = grouped;

  /** undefined: editor closed; null: new rule. */
  protected readonly editing = signal<SafetyZone | null | undefined>(undefined);
  protected readonly removing = signal<SafetyZone | null>(null);

  /** Open breaches per rule, read from the alert ids the rule engine gives them. */
  protected readonly breaches = computed(() => {
    const counts = new Map<string, number>();
    for (const alert of this.store.alerts()) {
      if (alert.kind !== 'geofence' || alert.status === 'resolved') continue;
      const rule = alert.id.split(':')[1];
      counts.set(rule, (counts.get(rule) ?? 0) + 1);
    }
    return counts;
  });

  protected readonly zones = computed(() => {
    const floors = new Map(this.store.floors().map((floor) => [floor.id, floor.label]));
    return this.store.zones().map((zone) => {
      const readers = this.store.readers().filter((reader) => reader.zoneId === zone.id);
      return {
        zone,
        floor: floors.get(zone.floorId) ?? '',
        assets: this.store.activeAssets().filter((asset) => asset.zoneId === zone.id).length,
        readers: readers.length,
        offline: readers.filter((reader) => !reader.online).length,
        rules: this.store.safetyZones().filter((rule) => rule.zoneIds.includes(zone.id)).length,
        client: zone.clientId ? this.store.clientById().get(zone.clientId) : undefined,
      };
    });
  });

  protected zoneNames(rule: SafetyZone): string {
    return rule.zoneIds.map((id) => this.store.zoneName(id)).join(', ');
  }

  protected scope(rule: SafetyZone): string {
    if (rule.appliesTo === 'people') return 'Patients';
    if (!rule.categories.length) return 'All assets';
    const categories = this.store.categories();
    return rule.categories.map((id) => categories[id]?.label ?? id).join(', ');
  }

  protected toggle(rule: SafetyZone): void {
    this.store.toggleSafetyZone(rule.id);
    this.toast.info(rule.active ? 'Rule paused' : 'Rule active', rule.name);
  }

  protected remove(): void {
    const rule = this.removing();
    if (!rule) return;
    this.store.removeSafetyZone(rule.id);
    this.toast.info('Rule deleted', rule.name);
    this.removing.set(null);
  }
}
