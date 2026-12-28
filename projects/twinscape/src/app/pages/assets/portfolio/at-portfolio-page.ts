import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AssetStore } from '../workspace/at-store';
import { AssetLinks, AssetPage } from '../workspace/at-links';
import { clock, count, grouped } from '../../buildings/workspace/sb.format';
import { Toaster } from '@iotility/shared-ui';
import { TsPortfolio } from '../../../shared/ui/portfolio/portfolio';
import { FacilityEditor } from './facility-editor';
import { Facility } from '../workspace/at.model';
import { FACILITY_WORD } from '../workspace/at.seed';
import { PortfolioActionEvent, PortfolioCard, PortfolioColumn, PortfolioFigure, PortfolioSort } from '../../../shared/ui/portfolio/portfolio.model';

const SORTS: readonly PortfolioSort[] = [
  { id: 'attention', label: 'Needs attention', description: 'Most open alerts first', direction: 'desc' },
  { id: 'name', label: 'Name', direction: 'asc' },
  { id: 'assets', label: 'Assets tracked', direction: 'desc' },
  { id: 'use', label: 'In use', direction: 'desc' },
];
const COLUMNS: readonly PortfolioColumn[] = [
  { id: 'type', label: 'Type', from: '3xl' },
  { id: 'assets', label: 'Assets', numeric: true },
  { id: 'use', label: 'In use', numeric: true, from: 'lg' },
  { id: 'tags', label: 'Tags online', numeric: true, from: '2xl' },
  { id: 'readers', label: 'Readers online', numeric: true, from: '4xl' },
  { id: 'maintenance', label: 'In maintenance', numeric: true, from: '4xl' },
];
const KIND_LABEL = { hospital: 'Hospital', warehouse: 'Warehouse' } as const;

/**
 * The Indoor Assets Portfolio: every facility's stock, tag health and open alerts at a glance, on the
 * shared portfolio. Opening one goes into its workspace, on its summary; the facility then stays in the URL.
 */
@Component({
  selector: 'at-portfolio-page',
  imports: [TsPortfolio, FacilityEditor],
  template: `
    <ts-portfolio [vertical]="title" [noun]="noun" [lede]="lede()" [figures]="figures()" [cards]="cards()" [sorts]="sorts" [columns]="columns" [addLabel]="'Add ' + noun" (add)="adding.set(true)" (action)="run($event)" />
    <at-facility-editor [open]="adding()" (closed)="adding.set(false)" (created)="onCreated($event)" />
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtPortfolioPage {
  private readonly store = inject(AssetStore);
  private readonly links = inject(AssetLinks);
  private readonly router = inject(Router);
  private readonly toast = inject(Toaster);
  protected readonly adding = signal(false);
  protected readonly sorts = SORTS;
  protected readonly columns = COLUMNS;

  protected readonly figures = computed<PortfolioFigure[]>(() => {
    const rows = this.store.portfolio();
    const sum = (pick: (row: (typeof rows)[number]) => number) => rows.reduce((total, row) => total + pick(row), 0);
    const assets = sum((row) => row.assets);
    const offline = sum((row) => row.offline);
    const readers = sum((row) => row.readers);
    const readersOnline = sum((row) => row.readersOnline);
    const alerts = sum((row) => row.alerts);
    const urgent = sum((row) => row.urgent);
    return [
      { label: 'Assets tracked', icon: 'cube', accent: 'brand', value: grouped(assets), note: `${grouped(sum((row) => row.critical))} critical`, live: true },
      { label: 'Tags online', icon: 'sensor', accent: 'emerald', value: grouped(assets - offline), unit: `/ ${grouped(assets)}`, note: offline ? `${grouped(offline)} offline` : 'All reporting', tone: offline ? 'warn' : undefined },
      { label: 'In use', icon: 'people', accent: 'blue', value: grouped(sum((row) => row.inUse)), note: `${grouped(sum((row) => row.maintenance))} in maintenance` },
      { label: 'Readers online', icon: 'chip', accent: 'amber', value: grouped(readersOnline), unit: `/ ${grouped(readers)}`, note: readers - readersOnline ? `${readers - readersOnline} offline` : 'Full coverage', tone: readers - readersOnline ? 'warn' : undefined },
      { label: 'Open alerts', icon: 'bell', accent: 'red', value: grouped(alerts), note: urgent ? `${urgent} high or critical` : alerts ? 'None urgent' : 'All clear', tone: urgent ? 'danger' : undefined },
    ];
  });

  protected readonly cards = computed<PortfolioCard[]>(() => {
    const now = this.store.now();
    return this.store.portfolio().map((row) => {
      const { facility } = row;
      const use = row.assets ? Math.round((row.inUse / row.assets) * 100) : 0;
      const online = row.assets - row.offline;
      return {
        id: facility.id,
        name: facility.name,
        subtitle: facility.address,
        meta: [KIND_LABEL[facility.kind], count(row.floors, 'floor'), count(row.zones, 'zone'), `${clock(now, facility.timeZone)} ${facility.zoneLabel.split(' ')[0]}`],
        alerts: row.alerts,
        urgent: row.urgent > 0,
        figures: [
          { label: 'Assets tracked', value: grouped(row.assets), note: `${row.critical} critical` },
          { label: 'In use', value: String(use), unit: '%', note: `${row.inUse} of ${row.assets}` },
          { label: 'Tags online', value: grouped(online), note: row.offline ? `${row.offline} offline` : 'All reporting', tone: row.offline ? 'warn' : undefined },
          { label: 'Readers online', value: `${row.readersOnline}`, note: `of ${row.readers}` },
        ],
        readings: [
          { label: 'In maintenance', value: String(row.maintenance), unit: row.maintenance === 1 ? 'asset' : 'assets' },
          { label: 'Service due', value: String(row.serviceDue), unit: `within ${this.store.thresholds().serviceDueDays} days`, below: row.serviceDue > 0 },
          facility.kind === 'hospital'
            ? { label: 'People tracked', value: String(row.people), unit: 'patients and staff' }
            : { label: 'Zones', value: String(row.zones), unit: 'mapped' },
        ],
        actions: [
          { id: 'open', label: `Open ${FACILITY_WORD.noun}`, kind: 'primary' },
          { id: 'map', label: 'Live map', icon: 'map', kind: 'ghost' },
        ],
        search: `${facility.short} ${facility.address} ${facility.kind}`,
        sort: { attention: row.urgent * 1000 + row.alerts, name: facility.name, assets: row.assets, use },
        cells: {
          type: KIND_LABEL[facility.kind],
          assets: grouped(row.assets),
          use: `${use}%`,
          tags: `${grouped(online)} / ${grouped(row.assets)}`,
          readers: `${row.readersOnline} / ${row.readers}`,
          maintenance: String(row.maintenance),
        },
      };
    });
  });

  protected readonly noun = FACILITY_WORD.noun;
  protected readonly title = FACILITY_WORD.plural;
  protected readonly lede = computed(() => {
    const rows = this.store.portfolio();
    const kinds = [...new Set(rows.map((row) => KIND_LABEL[row.facility.kind].toLowerCase()))];
    // With one industry on, its own word already says the kind.
    if (kinds.length === 1 && FACILITY_WORD.noun === kinds[0]) return `${count(rows.length, FACILITY_WORD.noun, `${FACILITY_WORD.noun}s`)}, tracked live.`;
    return `${count(rows.length, 'facility', 'facilities')} (${kinds.join(' and ')}), tracked live.`;
  });

  protected run({ card, action }: PortfolioActionEvent): void {
    const page: AssetPage = action === 'map' || action === 'alerts' ? action : '';
    void this.router.navigate([this.links.at(card.id, page)], { queryParams: action === 'alerts' ? { status: 'open' } : {} });
  }

  protected onCreated(facility: Facility): void {
    this.adding.set(false);
    this.toast.success(`${FACILITY_WORD.title} added`, facility.name);
    void this.router.navigateByUrl(this.links.at(facility.id, ''));
  }
}
