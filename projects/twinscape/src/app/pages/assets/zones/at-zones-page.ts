import { AnimationCallbackEvent, ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Modal, Segmented, SegmentOption, Switch, Toaster, collapseLeave } from '@iotility/shared-ui';
import { TsIcon } from '../../../shared/ui/icon';
import { TsCheck } from '../../../shared/ui/check/ts-check';
import { StackPerson, TsAvatarStack } from '../../../shared/ui/avatar-stack/ts-avatar-stack';
import { AtPageHeader } from '../workspace/at-page-header';
import { AssetDrawer } from '../workspace/asset-drawer';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks } from '../workspace/at-links';
import { Asset, SafetyZone } from '../workspace/at.model';
import { NOTIFY_CHANNEL, categoryMeta, grouped } from '../workspace/at.format';
import { FLAG, FlagType, complianceFlags } from '../workspace/at-insights';
import { SafetyZoneEditor } from './safety-zone-editor';

type FlagFilter = 'all' | FlagType;

/**
 * Safety zones: the keep-in and keep-out rules over the facility's zones, every asset out of place
 * right now (breaking a rule, or not where the WMS says), and each zone with its reader coverage.
 * Zone Compliance lives here: the rules and what breaks them belong on one page.
 */
@Component({
  selector: 'app-at-zones-page',
  imports: [Modal, Segmented, Switch, TsIcon, TsCheck, TsAvatarStack, AtPageHeader, AssetDrawer, SafetyZoneEditor],
  templateUrl: './at-zones-page.html',
  styleUrls: ['../workspace/at-shared.css', '../workspace/asset-dialog.css', './at-zones-page.css'],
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

  protected readonly flagMeta = FLAG;
  /** The asset whose drawer is open, from the out-of-place list. */
  protected readonly openId = signal<string | null>(null);

  // ── Out of place now (was Zone Compliance) ───────────────────────────────────────────────────

  protected readonly flags = computed(() => complianceFlags(this.store));
  protected readonly show = signal<FlagFilter>('all');
  protected readonly flagRows = computed(() => (this.show() === 'all' ? this.flags() : this.flags().filter((flag) => flag.type === this.show())));
  protected readonly flagOptions = computed<SegmentOption[]>(() => {
    const flags = this.flags();
    const count = (type: FlagType) => flags.filter((flag) => flag.type === type).length;
    return [
      { id: 'all', label: `All (${flags.length})` },
      { id: 'violation', label: `Breaking a rule (${count('violation')})` },
      { id: 'wms', label: `Not where the WMS says (${count('wms')})` },
    ];
  });
  /** Out-of-place assets per zone they are in now. */
  private readonly flaggedByZone = computed(() => {
    const counts = new Map<string, Set<string>>();
    for (const flag of this.flags()) {
      const ids = counts.get(flag.asset.zoneId) ?? new Set<string>();
      ids.add(flag.asset.id);
      counts.set(flag.asset.zoneId, ids);
    }
    return counts;
  });

  protected setShow(value: string): void {
    this.show.set(value === 'violation' || value === 'wms' ? value : 'all');
  }

  protected iconFor(asset: Asset) {
    return categoryMeta(this.store.kind(), asset.category).icon;
  }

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
        flagged: this.flaggedByZone().get(zone.id)?.size ?? 0,
      };
    });
  });

  protected zoneNames(rule: SafetyZone): string {
    return rule.zoneIds.map((id) => this.store.zoneName(id)).join(', ');
  }

  /** Who a rule tells, as faces (roles, so initials: "SS" for Shift supervisor). */
  protected recipients(rule: SafetyZone): StackPerson[] {
    return (rule.notify?.recipients ?? []).map((name) => ({ id: name, label: name }));
  }

  protected channels(rule: SafetyZone): string {
    return (rule.notify?.channels ?? []).map((channel) => NOTIFY_CHANNEL[channel]).join(', ');
  }

  /** The rule being deleted: its row folds away; other rows that leave (a facility switch) just go. */
  private removedId: string | null = null;

  protected leaveRule(event: AnimationCallbackEvent, id: string): void {
    if (id === this.removedId) collapseLeave(event);
    else event.animationComplete();
  }

  protected scope(rule: SafetyZone): string {
    if (rule.appliesTo === 'people') return 'People';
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
    this.removedId = rule.id;
    this.store.removeSafetyZone(rule.id);
    this.toast.info('Rule deleted', rule.name);
    this.removing.set(null);
  }
}
