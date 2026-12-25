import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Modal, Toaster } from '@iotility/shared-ui';
import { Building, BuildingVendor, allBuildings, buildingBySlug, registerBuilding, removeBuilding } from './buildings.data';
import { BuildingEditor } from './building-editor/building-editor';
import { SmartBuildingStore } from './workspace/sb-store';
import { WorkspaceLinks, WorkspacePage } from './workspace/sb-links';
import { campusGroups } from './workspace/sb.campus';
import { clock, count, grouped } from './workspace/sb.format';
import { TsPortfolio } from '../../shared/ui/portfolio/portfolio';
import { PortfolioActionEvent, PortfolioCard, PortfolioColumn, PortfolioFigure, PortfolioSort, PortfolioTag } from '../../shared/ui/portfolio/portfolio.model';

const SORTS: readonly PortfolioSort[] = [
  { id: 'attention', label: 'Needs attention', description: 'Most open alerts first', direction: 'desc' },
  { id: 'name', label: 'Name', direction: 'asc' },
  { id: 'people', label: 'People inside', direction: 'desc' },
  { id: 'occupancy', label: 'Units occupied', direction: 'desc' },
];
const COLUMNS: readonly PortfolioColumn[] = [
  { id: 'type', label: 'Type', from: '3xl' },
  { id: 'people', label: 'People', numeric: true },
  { id: 'occupancy', label: 'Units occupied', numeric: true, from: 'lg' },
  { id: 'power', label: 'Power', numeric: true, from: '4xl' },
  { id: 'devices', label: 'Devices online', numeric: true, from: '2xl' },
  { id: 'esg', label: 'ESG', numeric: true, from: '4xl' },
];
const TYPE_LABEL: Record<string, string> = { mixed: 'Mixed use', commercial: 'Commercial', residential: 'Residential', education: 'Education' };
const VENDOR_STATE: Record<BuildingVendor['tone'], string> = { green: 'Connected', amber: 'Degraded', gray: 'Not connected' };
const VENDOR_RANK: Record<BuildingVendor['tone'], number> = { green: 0, amber: 1, gray: 2 };

/** One building's live picture joined with its portfolio record. */
interface BuildingRow {
  readonly building: Building;
  readonly people: number;
  readonly capacity: number;
  readonly alerts: number;
  readonly urgent: number;
  readonly devices: number;
  readonly online: number;
  readonly cameras: number;
  readonly camerasLive: number;
  readonly units: number;
}

const kilos = (text: string) => Number.parseFloat(text.replace(/,/g, '')) || 0;

/**
 * The Buildings Portfolio: what is happening across every building right now, then each building (a
 * campus as one card, its blocks rolled up) on the shared portfolio. Opening one goes into its
 * workspace, on its summary; the building then stays in the URL.
 */
@Component({
  selector: 'app-buildings-portfolio-page',
  imports: [TsPortfolio, BuildingEditor, Modal],
  template: `
    <ts-portfolio
      vertical="Buildings"
      noun="building"
      [lede]="lede()"
      [figures]="figures()"
      [cards]="cards()"
      [sorts]="sorts"
      [columns]="columns"
      addLabel="Add building"
      (action)="run($event)"
      (add)="openEditor(null)"
    />
    <app-building-editor [open]="editorOpen()" [building]="editing()" (closed)="editorOpen.set(false)" (created)="onBuildingCreated($event)" (saved)="onBuildingSaved()" />
    <ui-modal [open]="!!removing()" labelledBy="remove-building" (closed)="removing.set(null)">
      <div modal-header><h2 id="remove-building" class="text-lg font-bold text-ink dark:text-white">Delete {{ removing()?.name }}?</h2></div>
      <p class="text-sm text-muted">It leaves the portfolio, with its floor plans, devices and history. This can't be undone.</p>
      <div modal-footer class="flex w-full justify-end gap-2">
        <button type="button" class="ui-btn ui-btn-secondary" (click)="removing.set(null)">Cancel</button>
        <button type="button" class="ui-btn ui-btn-danger" (click)="confirmRemove()">Delete building</button>
      </div>
    </ui-modal>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BuildingsPortfolioPage {
  private readonly store = inject(SmartBuildingStore);
  private readonly links = inject(WorkspaceLinks);
  private readonly router = inject(Router);
  private readonly toast = inject(Toaster);
  protected readonly sorts = SORTS;
  protected readonly columns = COLUMNS;
  protected readonly editorOpen = signal(false);
  protected readonly editing = signal<Building | null>(null);
  protected readonly removing = signal<Building | null>(null);

  private readonly rows = computed(() => {
    const live = new Map(this.store.portfolio().map((entry) => [entry.site.slug, entry]));
    return new Map(
      allBuildings().map((building): [string, BuildingRow] => {
        const entry = live.get(building.slug);
        return [
          building.slug,
          {
            building,
            people: entry?.people ?? building.peopleInside,
            capacity: entry?.capacity ?? 0,
            alerts: entry?.alerts ?? building.alerts,
            urgent: entry?.urgent ?? 0,
            devices: entry?.devices ?? building.devicesOnline + building.devicesOffline,
            online: entry?.online ?? building.devicesOnline,
            cameras: entry?.cameras ?? 0,
            camerasLive: entry?.camerasLive ?? 0,
            units: building.occupancy.occupied + building.occupancy.vacant,
          },
        ];
      }),
    );
  });

  /** One card per building, and one per campus with its buildings added up. */
  protected readonly cards = computed<PortfolioCard[]>(() => {
    const rows = this.rows();
    const now = this.store.now();
    return campusGroups(this.store.sites()).flatMap((group) => {
      const members = group.members.flatMap((slug) => {
        const row = rows.get(slug);
        return row ? [row] : [];
      });
      if (!members.length) return [];
      const site = this.store.sites().find((entry) => entry.slug === members[0].building.slug);
      const time = site ? `${clock(now, site.timeZone)} ${site.zoneLabel.split(' ')[0]}` : '';
      return [this.card(group.id, group.parent ? group.name : members[0].building.name, members, !!group.parent, time)];
    });
  });

  protected readonly figures = computed<PortfolioFigure[]>(() => {
    const rows = [...this.rows().values()];
    const sum = (pick: (row: BuildingRow) => number) => rows.reduce((total, row) => total + pick(row), 0);
    const people = sum((row) => row.people);
    const capacity = sum((row) => row.capacity);
    const units = sum((row) => row.units);
    const occupied = sum((row) => row.building.occupancy.occupied);
    const devices = sum((row) => row.devices);
    const online = sum((row) => row.online);
    const alerts = sum((row) => row.alerts);
    const urgent = sum((row) => row.urgent);
    return [
      { label: 'People inside', icon: 'occupancy', accent: 'blue', value: grouped(people), note: `${capacity ? Math.round((people / capacity) * 100) : 0}% of counted capacity`, live: true },
      { label: 'Units occupied', icon: 'building', accent: 'brand', value: grouped(occupied), unit: `/ ${grouped(units)}`, note: `${units ? Math.round((occupied / units) * 100) : 0}% let` },
      { label: 'Power draw', icon: 'bolt', accent: 'amber', value: grouped(sum((row) => row.building.powerKw)), unit: 'kW', note: 'All buildings combined' },
      { label: 'Devices online', icon: 'chip', accent: 'emerald', value: grouped(online), unit: `/ ${grouped(devices)}`, note: devices - online ? `${grouped(devices - online)} offline` : 'All reporting', tone: devices - online ? 'warn' : undefined },
      { label: 'Open alerts', icon: 'bell', accent: 'red', value: grouped(alerts), note: urgent ? `${urgent} high or critical` : alerts ? 'None urgent' : 'All clear', tone: urgent ? 'danger' : undefined },
    ];
  });

  protected readonly lede = computed(() => {
    const cards = this.cards();
    const cities = [...new Set([...this.rows().values()].map((row) => row.building.location.split(',')[0].trim()))];
    const place = cities.length > 2 ? `${cities.length} cities` : cities.join(' and ');
    return `${count(cards.length, 'site')} (${count(this.rows().size, 'building')}) in ${place}, monitored live.`;
  });

  /** Opens a page of the card's building (a campus opens on its first building). */
  protected run({ card, action }: PortfolioActionEvent): void {
    if (action === 'edit' || action === 'delete') {
      const building = buildingBySlug(card.id) ?? null;
      if (action === 'edit') this.openEditor(building);
      else this.removing.set(building);
      return;
    }
    const slug = this.firstBuilding(card.id);
    if (!slug) return;
    const page: WorkspacePage = action === 'cameras' || action === 'alerts' ? action : '';
    void this.router.navigate([this.links.at(slug, page)], { queryParams: action === 'alerts' ? { status: 'open' } : {} });
  }

  protected openEditor(building: Building | null): void {
    this.editing.set(building);
    this.editorOpen.set(true);
  }

  protected onBuildingSaved(): void {
    this.toast.success('Building saved', this.editing()?.name);
    this.editorOpen.set(false);
  }

  protected confirmRemove(): void {
    const building = this.removing();
    if (!building) return;
    removeBuilding(building.slug);
    this.removing.set(null);
    this.toast.success('Building deleted', building.name);
  }

  /** A new building has floors but no plans, so the next step is drawing its ground floor. */
  protected onBuildingCreated(building: Building): void {
    registerBuilding(building);
    this.editorOpen.set(false);
    this.toast.success('Building added', `Now create the floor plan for ${building.name}.`);
    void this.router.navigateByUrl(this.links.at(building.slug, 'floor-plan'));
  }

  private firstBuilding(cardId: string): string | undefined {
    if (buildingBySlug(cardId)) return cardId;
    return campusGroups(this.store.sites()).find((group) => group.id === cardId)?.members[0];
  }

  private card(id: string, name: string, members: readonly BuildingRow[], campus: boolean, time: string): PortfolioCard {
    const first = members[0].building;
    const sum = (pick: (row: BuildingRow) => number) => members.reduce((total, row) => total + pick(row), 0);
    const people = sum((row) => row.people);
    const capacity = sum((row) => row.capacity);
    const units = sum((row) => row.units);
    const occupied = sum((row) => row.building.occupancy.occupied);
    const devices = sum((row) => row.devices);
    const online = sum((row) => row.online);
    const alerts = sum((row) => row.alerts);
    const urgent = sum((row) => row.urgent);
    const power = sum((row) => row.building.powerKw);
    const area = sum((row) => row.building.area);
    const floors = sum((row) => row.building.floors);
    const cameras = sum((row) => row.cameras);
    const camerasLive = sum((row) => row.camerasLive);
    const carbon = sum((row) => kilos(row.building.esg.carbon));
    // Energy intensity and the ESG score are averaged by floor area, as a campus-wide figure would be.
    const intensity = area ? Math.round(sum((row) => kilos(row.building.esg.energy) * row.building.area) / area) : 0;
    const points = area ? Math.round(sum((row) => row.building.esg.points * row.building.area) / area) : 0;
    const goal = Math.max(...members.map((row) => row.building.esg.goal));
    const percent = units ? Math.round((occupied / units) * 100) : 0;
    const types = [...new Set(members.map((row) => TYPE_LABEL[row.building.type] ?? row.building.type))];
    const offline = devices - online;
    return {
      id,
      name,
      subtitle: `${first.address}, ${first.location}`,
      meta: [
        campus ? 'Campus' : (types[0] ?? ''),
        ...(campus ? [count(members.length, 'building')] : []),
        first.certification,
        `${floors} floors`,
        `${grouped(area)} m²`,
        ...(time ? [time] : []),
      ],
      alerts,
      urgent: urgent > 0,
      figures: [
        { label: 'People inside', value: grouped(people), note: capacity ? `of ${grouped(capacity)} counted` : 'No live count' },
        { label: 'Units occupied', value: String(percent), unit: '%', note: `${grouped(occupied)} of ${grouped(units)}` },
        { label: 'Power now', value: grouped(power), unit: 'kW', note: campus ? 'All buildings' : 'Main meter' },
        { label: 'Devices online', value: grouped(online), note: offline ? `${grouped(offline)} offline` : 'All reporting', tone: offline ? 'warn' : undefined },
      ],
      readings: [
        { label: 'Carbon', value: `${grouped(carbon)} kg`, unit: 'CO₂ a day' },
        { label: 'Energy intensity', value: `${intensity} kWh`, unit: 'per m² a year' },
        { label: 'ESG score', value: String(points), unit: '/ 100', below: points < goal, meter: { value: Math.max(0, Math.min(100, points)), goal } },
      ],
      tags: { label: 'Integrations', items: this.vendors(members) },
      actions: [
        { id: 'open', label: campus ? 'Open campus' : 'Open building', kind: 'primary' },
        { id: 'cameras', label: `${camerasLive}`, hint: `/ ${cameras} cameras live`, icon: 'camera', kind: 'ghost' },
        // A campus is a group of buildings: its buildings are edited one by one, not the group.
        ...(campus ? [] : [
          { id: 'edit', label: 'Edit', icon: 'edit', kind: 'ghost' },
          { id: 'delete', label: 'Delete', icon: 'trash', kind: 'ghost' },
        ] as const),
      ],
      search: `${members.map((row) => `${row.building.name} ${row.building.address} ${row.building.location} ${row.building.type}`).join(' ')}`,
      sort: { attention: urgent * 1000 + alerts, name, people, occupancy: percent },
      cells: {
        type: `${campus ? 'Campus' : types[0]} · ${first.certification}`,
        people: grouped(people),
        occupancy: `${percent}%`,
        power: `${grouped(power)} kW`,
        devices: `${grouped(online)} / ${grouped(devices)}`,
        esg: String(points),
      },
    };
  }

  /** Every integration across the card's buildings, at its worst state. */
  private vendors(members: readonly BuildingRow[]): PortfolioTag[] {
    const worst = new Map<string, BuildingVendor['tone']>();
    for (const vendor of members.flatMap((row) => row.building.vendors)) {
      const seen = worst.get(vendor.name);
      if (!seen || VENDOR_RANK[vendor.tone] > VENDOR_RANK[seen]) worst.set(vendor.name, vendor.tone);
    }
    return [...worst].map(([name, state]) => ({ name, state, title: VENDOR_STATE[state] }));
  }
}
