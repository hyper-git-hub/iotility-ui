import { Component, DestroyRef, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { Breadcrumb, DropdownOption } from '@iotility/shared-ui';
import { AssetStore } from './at-store';
import { AtBreachNotifier } from './at-breach-notifier';
import { AtFocus } from './at-focus';
import { AtPrivacy } from './at-privacy';
import { FindItem, FindService } from '../../../shared/find/find';
import { AssetLinks } from './at-links';
import { AtRole } from './at.model';
import { CONNECTIVITY, ROLE, ago, categoryMeta } from './at.format';
import { clock } from '../../buildings/workspace/sb.format';
import { HeaderPicker, TsWorkspaceHeader } from '../../../shared/ui/page-header/workspace-header';

const ROLE_OPTIONS: DropdownOption[] = (Object.keys(ROLE) as AtRole[]).map((role) => ({ id: role, label: ROLE[role].label, description: ROLE[role].description }));

/**
 * The Indoor Asset Tracker's page header: the shared workspace header fed from the asset store. The
 * facility is picked on the portfolio (and kept in the URL), so only the floor is picked here.
 */
@Component({
  selector: 'at-page-header',
  imports: [TsWorkspaceHeader],
  template: `
    <ts-workspace-header
      [title]="title()"
      [subtitle]="subtitle()"
      [crumbs]="crumbs()"
      [floor]="floorPicker()"
      [localTime]="localTime()"
      [zoneLabel]="store.facility().zoneLabel"
      [roles]="rolePicker()"
      (floorChange)="store.setFloor($event)"
      (roleChange)="store.setRole($any($event))"
    >
      <ng-content select="[header-actions]" ngProjectAs="[header-actions]" />
      <ng-content select="[header-context]" ngProjectAs="[header-context]" />
    </ts-workspace-header>
  `,
})
export class AtPageHeader {
  readonly title = input.required<string>();
  readonly subtitle = input('');
  readonly showFloor = input(false);

  protected readonly store = inject(AssetStore);
  private readonly links = inject(AssetLinks);

  private readonly router = inject(Router);
  private readonly focus = inject(AtFocus);
  private readonly privacy = inject(AtPrivacy);

  constructor() {
    // Every Indoor page has this header, so breach pop-ups start with the first page opened.
    inject(AtBreachNotifier);
    // …and Find in the app header can look up this facility's assets, zones and people.
    const unregister = inject(FindService).register({
      placeholder: 'Find an asset, tag or zone',
      recentKey: 'at-find-recent',
      items: () => this.findItems(),
      choose: (item) => this.found(item),
    });
    inject(DestroyRef).onDestroy(unregister);
  }

  /** Everything Find can jump to on this facility: assets first, then zones, then people. */
  private readonly findItems = computed<FindItem[]>(() => {
    const store = this.store;
    const now = store.now();
    const urgent = new Set(store.openAlerts().filter((alert) => alert.severity === 'critical' || alert.severity === 'high').map((alert) => alert.assetId));
    const floors = new Map(store.floors().map((floor) => [floor.id, floor.label]));
    const many = store.floors().length > 1;
    const assets = store.assets()
      .filter((asset) => asset.lifecycle !== 'retired')
      .map((asset): FindItem => {
        const seen = store.connectivity(asset);
        const meta = categoryMeta(store.kind(), asset.category);
        return {
          id: `asset:${asset.id}`,
          group: 'Asset',
          label: asset.name,
          detail: `${asset.tagId} · ${store.locationLabel(asset)} · ${seen === 'online' ? 'online' : `offline, last seen ${ago(asset.lastSeenAt, now)}`}`,
          icon: meta.icon,
          keywords: `${asset.tagId} ${asset.serial} ${meta.label} ${asset.model} ${asset.owner} ${CONNECTIVITY[seen].label}`,
          tone: urgent.has(asset.id) ? 'danger' : seen === 'offline' ? 'muted' : undefined,
        };
      });
    const zones = store.zones().map((zone): FindItem => ({
      id: `zone:${zone.id}`,
      group: 'Zone',
      label: zone.name,
      detail: `${store.assets().filter((asset) => asset.zoneId === zone.id && asset.lifecycle !== 'retired').length} assets${many ? ` · ${floors.get(zone.floorId) ?? ''}` : ''}`,
      icon: 'floorPlan',
      keywords: zone.kind,
    }));
    const people = store.people().map((person): FindItem => ({
      id: `person:${person.id}`,
      group: 'Person',
      label: this.privacy.personLabel(person),
      detail: `${store.zoneName(person.zoneId)} · ${person.detail}`,
      icon: 'user',
      // Searchable by badge always, by name only while names are shown.
      keywords: `${person.tagId}${this.privacy.showNames() ? ` ${person.name}` : ''}`,
    }));
    return [...assets, ...zones, ...people];
  });

  /** An asset or zone flies the Command Center's map to it; a person opens on the People page. */
  private found(item: FindItem): void {
    const [kind, id] = [item.id.slice(0, item.id.indexOf(':')), item.id.slice(item.id.indexOf(':') + 1)];
    const home = this.links.to('');
    // Everything found is shown on the Command Center map, isolated there. Already on it: ask it
    // directly, so choosing the same thing again still flies to it.
    if (this.router.url.split('?')[0] === home) {
      if (kind === 'asset') this.focus.asset(id);
      else if (kind === 'person') this.focus.person(id);
      else this.focus.zone(id);
      return;
    }
    void this.router.navigate([home], { queryParams: kind === 'asset' ? { asset: id } : kind === 'person' ? { person: id } : { zone: id } });
  }

  protected readonly floorPicker = computed<HeaderPicker | null>(() =>
    this.showFloor() && this.store.floors().length > 1
      ? {
          options: this.store.floors().slice().reverse().map((floor) => ({ id: floor.id, label: floor.label })),
          selected: this.store.floorId(),
          label: this.store.floor().label,
        }
      : null,
  );
  protected readonly rolePicker = computed<HeaderPicker>(() => ({ options: ROLE_OPTIONS, selected: this.store.role(), label: ROLE[this.store.role()].label }));
  /** Back up the trail: the facilities portfolio, then the facility's summary. */
  protected readonly crumbs = computed<Breadcrumb[]>(() => [
    { label: 'Indoor Assets', link: this.links.portfolio() },
    { label: this.store.facility().short, link: this.links.to('') },
  ]);
  protected readonly localTime = computed(() => clock(this.store.now(), this.store.facility().timeZone));
}
