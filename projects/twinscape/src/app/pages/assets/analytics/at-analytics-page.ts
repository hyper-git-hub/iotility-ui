import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { Segmented, SegmentOption } from '@iotility/shared-ui';
import { AtPageHeader } from '../workspace/at-page-header';
import { AtAnalyticsOverview } from './at-analytics-overview';
import { AtAnalyticsReports } from './at-analytics-reports';
import { AnalyticsTab } from './to-analytics';

const SUBTITLE: Readonly<Record<AnalyticsTab, string>> = {
  overview: 'Connectivity, readers, safety events and tracking activity over time, for this site.',
  reports: 'Tables to search, sort and share: inventory, connectivity, readers, movement, alerts and more.',
};

/** Analytics: how the estate is doing (Overview) and the tables behind it (Reports), on one page. */
@Component({
  selector: 'at-analytics-page',
  imports: [AtPageHeader, Segmented, AtAnalyticsOverview, AtAnalyticsReports],
  template: `
    <at-page-header title="Analytics" [subtitle]="subtitle()">
      <ui-segmented header-actions label="Analytics view" [options]="tabs" [value]="tab()" (valueChange)="setTab($event)" />
    </at-page-header>
    <div class="ui-page">
      @if (tab() === 'reports') {
        <at-analytics-reports />
      } @else {
        <at-analytics-overview />
      }
    </div>
  `,
  host: { class: 'block min-h-full bg-canvas dark:bg-dark-canvas' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AtAnalyticsPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });

  protected readonly tabs: readonly SegmentOption<AnalyticsTab>[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'reports', label: 'Reports' },
  ];
  protected readonly tab = computed<AnalyticsTab>(() => (this.query().get('tab') === 'reports' ? 'reports' : 'overview'));
  protected readonly subtitle = computed(() => SUBTITLE[this.tab()]);

  /** The tab lives in the URL, so a link opens it; switching replaces the entry and closes any open report. */
  protected setTab(tab: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: tab === 'reports' ? 'reports' : null, report: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
