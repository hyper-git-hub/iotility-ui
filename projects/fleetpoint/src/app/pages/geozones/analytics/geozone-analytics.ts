import { Component,computed,inject } from '@angular/core';
import { BarChart,ChartCard,ChartSeries,ChartTheme,DataTable,DataTableCellTemplate,DataTableSkeleton,TableColumn,TableRow } from '@iotility/shared-ui';
import { GeozoneChart } from '../../../shared/services/geozones-api.service';
import { NOT_AVAILABLE,ZONE_TYPE_LABELS } from '../geozones.data';
import { GeozonesStore } from '../geozones.store';
@Component({selector:'app-geozone-analytics',imports:[BarChart,ChartCard,DataTable,DataTableCellTemplate,DataTableSkeleton],templateUrl:'./geozone-analytics.html',styleUrl:'./geozone-analytics.css'})
export class GeozoneAnalytics{
  private readonly store=inject(GeozonesStore);
  private readonly palette=inject(ChartTheme).palette();
  protected readonly loaded=this.store.loaded;
  protected readonly statsLoaded=this.store.statsLoaded;
  protected readonly visits=computed(()=>this.chart(this.store.today()?.charts.visits_by_zone,'Visits',this.palette.brand));
  protected readonly violations=computed(()=>this.chart(this.store.today()?.charts.violations_by_zone,'Violations',this.palette.danger));
  protected readonly columns:TableColumn[]=[{key:'name',label:'Zone'},{key:'typeLabel',label:'Type',type:'status'},{key:'assigned',label:'Assigned To'},{key:'visitsToday',label:'Visits Today'},{key:'visitsWeek',label:'This Week'},{key:'avgDwell',label:'Avg Dwell'},{key:'inside',label:'Inside Now'},{key:'violationsLabel',label:'Violations',type:'status'},{key:'link',label:'Links',type:'status'}];
  protected readonly columnLabels=this.columns.map(column=>column.label);
  protected readonly rows=computed<TableRow[]>(()=>this.store.zones().map(z=>({
    id:z.id,name:z.name,typeLabel:ZONE_TYPE_LABELS[z.type],assigned:z.assigned,
    visitsToday:z.visitsToday??NOT_AVAILABLE,visitsWeek:z.visitsWeek??NOT_AVAILABLE,avgDwell:z.avgDwell,inside:z.inside??NOT_AVAILABLE,
    violations:z.violations??'',violationsLabel:z.violations===null?NOT_AVAILABLE:z.violations?`${z.violations} violations`:'None',link:z.link,
  })));
  /** A chart with no non-zero value shows the card's empty state. */
  private chart(source:GeozoneChart|undefined,name:string,color:string):{categories:string[];series:ChartSeries[];empty:boolean}{
    const categories=source?.categories??[],values=source?.values??[];
    return{categories,series:[{name,data:values,color}],empty:!values.some(value=>value>0)};
  }
}
