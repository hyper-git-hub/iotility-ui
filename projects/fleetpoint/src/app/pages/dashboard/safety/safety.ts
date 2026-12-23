import { Component, computed, inject } from '@angular/core';
import { DashboardGraphComponent } from '../../../shared/charts/dashboard-graph/dashboard-graph';
import {
  AGGRESSIVE_FLEETS_WIDGET,
  DashboardGraph,
  FleetDashboardApiService,
} from '../../../shared/services/fleet-dashboard-api.service';
import { emptyDashboardGraphs } from '../../../shared/services/dashboard-graphs';
import { DashboardWidgetsService } from '../../../shared/services/dashboard-widgets.service';

@Component({
  selector: 'app-dashboard-safety',
  imports: [DashboardGraphComponent],
  templateUrl: './safety.html',
  styleUrl: './safety.css',
})
export class Safety {
  private readonly widgets = inject(DashboardWidgetsService);
  private readonly dashcamEventsGraph: DashboardGraph = {
    code: 'DCE', name: 'DashCam Events', chart_type: null, data: null,
  };

  protected readonly safetyGraphs = computed(() => {
    const order = ['DSS', 'ADF', 'DVG', 'DCE'];
    const cached = this.api.graphs().filter((graph) => order.includes(graph.code));
    const graphs = cached.length
      ? cached
      : this.api.withFilters(emptyDashboardGraphs().filter((graph) => order.includes(graph.code)));
    // The empty DashCam Events card stands in only until the API sends a DCE graph.
    const dashcam = graphs.some((graph) => graph.code === 'DCE') ? [] : [this.dashcamEventsGraph];
    return [...graphs, ...dashcam]
      .filter((graph) => this.widgets.isVisible('safety', graph.code))
      .sort((first, second) => order.indexOf(first.code) - order.indexOf(second.code));
  });

  constructor(private readonly api: FleetDashboardApiService) {
    // Its filter shows Today on arrival, so drop any other period left from an earlier visit.
    this.api.applyGraphFilter(AGGRESSIVE_FLEETS_WIDGET, 'today');
  }
}
