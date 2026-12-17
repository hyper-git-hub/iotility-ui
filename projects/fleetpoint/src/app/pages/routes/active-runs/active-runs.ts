import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { DataTable, DataTableSkeleton, DateTimePicker, Skeleton, TableAction, TableColumn, TableRow } from '@iotility/shared-ui';
import { Subscription, finalize } from 'rxjs';
import { FeedbackDialogBridgeService } from '../../../shared/services/feedback-dialog-bridge.service';
import { RouteAllocationRecord, RoutesApiService, RoutesSummary, routeErrorText } from '../../../shared/services/routes-api.service';
import { NOT_AVAILABLE, STATUS_OPTIONS, STATUS_QUERY, routeCode, toRunRecord } from '../routes.data';
import { RunDetail } from './run-detail';

@Component({selector:'app-active-runs',imports:[DataTable,DataTableSkeleton,DateTimePicker,RunDetail,Skeleton],templateUrl:'./active-runs.html',styleUrl:'./active-runs.css'})
export class ActiveRuns {
  private readonly api=inject(RoutesApiService);
  private readonly feedback=inject(FeedbackDialogBridgeService);
  private readonly router=inject(Router);
  private readonly activatedRoute=inject(ActivatedRoute);
  private readonly destroyRef=inject(DestroyRef);
  private searchTimer?:ReturnType<typeof setTimeout>;
  private request?:Subscription;
  private summaryRequest?:Subscription;
  protected readonly limit=10;
  protected readonly offset=signal(0);
  protected readonly total=signal(0);
  protected readonly loading=signal(true);
  protected readonly loaded=signal(false);
  /** A page change swaps the rows for a skeleton; searches keep the table so the search box keeps focus. */
  protected readonly paging=signal(false);
  private readonly records=signal<RouteAllocationRecord[]>([]);
  private readonly summary=signal<RoutesSummary|null>(null);
  protected readonly summaryLoading=signal(true);
  protected readonly search=signal('');protected readonly status=signal('all');protected readonly options=STATUS_OPTIONS;
  /** "YYYY-MM-DD": runs overlapping the range, in the viewer's day. */
  protected readonly from=signal('');protected readonly to=signal('');
  /** Set by the library's View action (?route=). */
  protected readonly routeId=signal<number|null>(null);
  protected readonly selectedRun=signal<number|null>(null);
  protected readonly routeLabel=computed(()=>this.records()[0]?.route_name||routeCode(this.routeId()));
  protected readonly columns:TableColumn[]=[{key:'route',label:'Route',type:'user',secondaryKey:'id'},{key:'driver',label:'Driver'},{key:'vehicle',label:'Vehicle',clickable:true},{key:'status',label:'Status',type:'status'},{key:'dispatch',label:'Dispatch'},{key:'scheduled',label:'Scheduled'},{key:'stops',label:'Stops'},{key:'compliance',label:'Compliance'},{key:'deviations',label:'Deviations'},{key:'actions',label:'Actions',type:'actions'}];
  protected readonly columnLabels=this.columns.map(c=>c.label);
  protected readonly actions:TableAction[]=['view','edit'];
  protected readonly rows=computed<TableRow[]>(()=>this.records().map(toRunRecord).map(r=>({id:r.id,recordId:r.recordId,route:r.route,driver:r.driver,vehicle:r.vehicle,status:r.status,dispatch:r.dispatch,scheduled:r.scheduled,stops:r.stops,compliance:r.compliance,deviations:r.deviations,actions:''})));

  constructor(){
    this.activatedRoute.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params=>{this.routeId.set(Number(params.get('route'))||null);this.offset.set(0);});
    // Reload after any write, and when the route filter changes.
    effect(()=>{this.api.changes();this.routeId();untracked(()=>{this.load();this.loadSummary();});});
  }

  /** Chip counts come from the summary, over the same dates as the list. */
  protected count(id:string):number|string{
    const summary=this.summary();if(!summary)return NOT_AVAILABLE;
    return ({all:summary.total_runs,Scheduled:summary.scheduled,'En Route':summary.en_route,Completed:summary.completed,Cancelled:summary.cancelled} as Record<string,number>)[id]??0;
  }
  protected selectStatus(id:string):void{this.status.set(id);this.reload();}
  protected searchChanged(value:string):void{this.search.set(value);clearTimeout(this.searchTimer);this.searchTimer=setTimeout(()=>this.reload(),400);}
  protected selectFrom(value:string):void{this.from.set(value);if(this.to()&&value&&this.to()<value)this.to.set(value);this.reload();this.loadSummary();}
  protected selectTo(value:string):void{this.to.set(value);this.reload();this.loadSummary();}
  protected clearRoute():void{void this.router.navigate([],{relativeTo:this.activatedRoute,queryParams:{}});}
  protected goToPage(page:number):void{this.offset.set((page-1)*this.limit);this.load(true);}
  protected open(event:{action:TableAction;row:TableRow}):void{this.selectedRun.set(Number(event.row['recordId']));}
  protected openRow(row:TableRow):void{this.selectedRun.set(Number(row['recordId']));}
  protected runChanged():void{this.selectedRun.set(null);this.api.notifyChanged();}

  private reload():void{this.offset.set(0);this.load();}
  private load(paging=false):void{
    // Unsubscribing runs the old request's finalize, so the flags are set after it.
    this.request?.unsubscribe();
    this.loading.set(true);this.paging.set(paging);
    const status=STATUS_QUERY[this.status()];
    this.request=this.api.listRuns({limit:this.limit,offset:this.offset(),status:status?[status]:undefined,search:this.search().trim(),routeId:this.routeId()??undefined,startDate:this.from()||undefined,endDate:this.to()||undefined})
      .pipe(finalize(()=>{this.loading.set(false);this.loaded.set(true);this.paging.set(false);}),takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next:({count,records})=>{this.records.set(records);this.total.set(count);},
        error:(error:unknown)=>{this.records.set([]);this.total.set(0);void this.feedback.open({type:'error',title:'Unable to load runs',message:routeErrorText(error)??'Route runs could not be loaded.',showCancel:false});},
      });
  }
  private loadSummary():void{
    this.summaryRequest?.unsubscribe();
    this.summaryLoading.set(true);
    this.summaryRequest=this.api.summary({startDate:this.from()||undefined,endDate:this.to()||undefined}).pipe(finalize(()=>this.summaryLoading.set(false)),takeUntilDestroyed(this.destroyRef)).subscribe(summary=>this.summary.set(summary));
  }
}
