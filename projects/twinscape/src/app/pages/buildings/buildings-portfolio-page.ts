import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Dropdown, DropdownOption } from '@iotility/shared-ui';
import { Building, BuildingVendor, allBuildings, registerBuilding } from './buildings.data';
import { BuildingEditor } from './building-editor/building-editor';
import { BuildingPhoto } from './components/building-photo/building-photo';
import { TsIcon } from '../../shared/ui/icon';
import { TsSegmented } from '../../shared/ui/segmented/segmented';
import { Toaster } from '../../shared/ui/toast/toaster';
import { SmartBuildingStore } from './workspace/sb-store';
import { WorkspaceLinks, WorkspacePage } from './workspace/sb-links';
import { clock, count, grouped } from './workspace/sb.format';

type View = 'sheets' | 'table';
type Sort = 'attention' | 'name' | 'people' | 'occupancy';

const SORTS: DropdownOption[] = [
  { id: 'attention', label: 'Needs attention', description: 'Most open alerts first' },
  { id: 'name', label: 'Name' },
  { id: 'people', label: 'People inside' },
  { id: 'occupancy', label: 'Units occupied' },
];
const TYPE_LABEL: Record<string, string> = { mixed: 'Mixed use', commercial: 'Commercial', residential: 'Residential' };
const VENDOR_STATE: Record<BuildingVendor['tone'], string> = { green: 'Connected', amber: 'Degraded', gray: 'Not connected' };

/**
 * The Buildings Portfolio: what is happening across every building right now (people, units,
 * power, device health, open alerts), then each building as a sheet with its elevation shaded by
 * live occupancy, or as a table when the portfolio grows. Property facts come from the portfolio
 * record; live figures come from the workspace, so both always agree with the pages behind them.
 */
@Component({
  selector: 'app-buildings-portfolio-page',
  imports: [RouterLink, Dropdown, BuildingPhoto, TsIcon, TsSegmented, BuildingEditor],
  templateUrl: './buildings-portfolio-page.html',
  styleUrl: './buildings-portfolio-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BuildingsPortfolioPage {
  private readonly store = inject(SmartBuildingStore);
  private readonly links = inject(WorkspaceLinks);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(Toaster);
  protected readonly grouped = grouped;
  protected readonly typeLabel = (type: string) => TYPE_LABEL[type] ?? type;
  protected readonly vendorState = VENDOR_STATE;
  protected readonly sorts = SORTS;
  protected readonly viewOptions = [
    { id: 'sheets', label: 'Sheets', icon: 'M3 3h18v8H3zM3 13h18v8H3z' },
    { id: 'table', label: 'Table', icon: 'M3 5h18M3 12h18M3 19h18' },
  ];

  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly search = signal('');
  protected readonly view = signal<View>('sheets');
  protected readonly sort = signal<Sort>('attention');
  protected readonly editorOpen = signal(false);

  constructor() {
    effect(() => {
      const params = this.query();
      untracked(() => {
        const view = params.get('view');
        const sort = params.get('sort') as Sort | null;
        this.view.set(view === 'table' ? 'table' : 'sheets');
        if (sort && SORTS.some((option) => option.id === sort)) this.sort.set(sort);
      });
    });
  }

  /** Each building: its portfolio record joined with the live picture from the workspace. */
  protected readonly rows = computed(() => {
    const live = new Map(this.store.portfolio().map((entry) => [entry.site.slug, entry]));
    const now = this.store.now();
    return allBuildings().map((building) => {
      const entry = live.get(building.slug);
      const units = building.occupancy.occupied + building.occupancy.vacant;
      return {
        building,
        units,
        floors: (entry?.floors ?? []).map(({ floor, share, alerts }) => ({ label: floor.label, level: floor.level, share, alerts })),
        people: entry?.people ?? building.peopleInside,
        capacity: entry?.capacity ?? 0,
        alerts: entry?.alerts ?? building.alerts,
        urgent: entry?.urgent ?? 0,
        devices: entry?.devices ?? building.devicesOnline + building.devicesOffline,
        online: entry?.online ?? building.devicesOnline,
        cameras: entry?.cameras ?? 0,
        camerasLive: entry?.camerasLive ?? 0,
        localTime: entry ? `${clock(now, entry.site.timeZone)} ${entry.site.zoneLabel.split(' ')[0]}` : '',
      };
    });
  });
  /** Uploaded card pictures, keyed by slug; the mock keeps these in memory for the session. */
  protected readonly photo = signal<Record<string, string>>({});

  protected onPhotoUpload(slug: string, file: File): void {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === 'string') this.photo.update((photos) => ({ ...photos, [slug]: result }));
    };
    reader.readAsDataURL(file);
  }

  protected clearPhoto(slug: string): void {
    this.photo.update((photos) => {
      const next = { ...photos };
      delete next[slug];
      return next;
    });
  }

  protected readonly shown = computed(() => {
    const search = this.search().trim().toLowerCase();
    const sort = this.sort();
    const rows = this.rows().filter(
      ({ building }) => !search || `${building.name} ${building.address} ${building.location} ${building.type}`.toLowerCase().includes(search),
    );
    const byName = (a: Building, b: Building) => a.name.localeCompare(b.name);
    return rows.slice().sort((a, b) => {
      if (sort === 'attention') return b.urgent - a.urgent || b.alerts - a.alerts || byName(a.building, b.building);
      if (sort === 'people') return b.people - a.people || byName(a.building, b.building);
      if (sort === 'occupancy') return b.building.occupancy.percent - a.building.occupancy.percent || byName(a.building, b.building);
      return byName(a.building, b.building);
    });
  });

  /** Portfolio-wide figures for the header. */
  protected readonly totals = computed(() => {
    const rows = this.rows();
    const sum = (pick: (row: (typeof rows)[number]) => number) => rows.reduce((total, row) => total + pick(row), 0);
    const units = sum((row) => row.units);
    const occupied = sum((row) => row.building.occupancy.occupied);
    const devices = sum((row) => row.devices);
    const online = sum((row) => row.online);
    const people = sum((row) => row.people);
    const capacity = sum((row) => row.capacity);
    return {
      people,
      peopleShare: capacity ? Math.round((people / capacity) * 100) : 0,
      units,
      occupied,
      occupiedShare: units ? Math.round((occupied / units) * 100) : 0,
      power: sum((row) => row.building.powerKw),
      devices,
      online,
      offline: devices - online,
      alerts: sum((row) => row.alerts),
      urgent: sum((row) => row.urgent),
    };
  });

  protected readonly lede = computed(() => {
    const rows = this.rows();
    const cities = [...new Set(rows.map((row) => row.building.location.split(',')[0].trim()))];
    const place = cities.length > 2 ? `${cities.length} cities` : cities.join(' and ');
    return `${count(rows.length, 'building')} in ${place}, monitored live.`;
  });

  protected readonly sortLabel = computed(() => SORTS.find((option) => option.id === this.sort())?.label ?? '');

  protected setView(view: string): void {
    this.view.set(view as View);
    this.syncUrl();
  }

  protected setSort(option: DropdownOption): void {
    this.sort.set(option.id as Sort);
    this.syncUrl();
  }

  protected searchFor(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
  }

  /** Opens a workspace page with this building selected. */
  protected openIn(building: Building, page: WorkspacePage, query?: Record<string, string>): void {
    this.store.setBuilding(building.slug);
    this.links.go(page, query);
  }

  protected openDetails(building: Building): void {
    void this.router.navigate([building.slug], { relativeTo: this.route });
  }

  /** Breadcrumb home: follows the live prefix (federated `/twinscape/home` vs `/home`). */
  protected goHome(): void {
    void this.router.navigateByUrl(this.router.url.startsWith('/twinscape') ? '/twinscape/home' : '/home');
  }

  protected addBuilding(): void {
    this.editorOpen.set(true);
  }

  /** The new building joins the portfolio at zeroed live figures until its integrations report. */
  protected onBuildingCreated(building: Building): void {
    registerBuilding(building);
    this.editorOpen.set(false);
    this.toast.success('Building added', `${building.name} is ready for its floor plan.`);
  }

  protected esgShare(building: Building): number {
    return Math.max(0, Math.min(100, building.esg.points));
  }

  private syncUrl(): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { view: this.view() === 'sheets' ? null : this.view(), sort: this.sort() === 'attention' ? null : this.sort() },
      replaceUrl: true,
    });
  }
}
