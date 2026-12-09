import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Dropdown, DropdownOption, Skeleton } from '@iotility/shared-ui';
import { Subscription, catchError, finalize, forkJoin, of } from 'rxjs';
import { FeedbackDialogBridgeService } from '../../../shared/services/feedback-dialog-bridge.service';
import { RouteAllocationRecord, RunAdherence, RoutesApiService, routeErrorText } from '../../../shared/services/routes-api.service';
import { NOT_AVAILABLE, RunRecord, decodePolyline, offRouteSegments, percent, toRunRecord } from '../routes.data';
import { AdherenceStop, RouteAdherenceMap } from './route-adherence-map';

const EMPTY_RUN: RunRecord = {recordId:0,id:NOT_AVAILABLE,routeRecordId:null,route:'No runs yet',driver:NOT_AVAILABLE,vehicle:NOT_AVAILABLE,status:'Scheduled',dispatch:NOT_AVAILABLE,scheduled:NOT_AVAILABLE,stops:NOT_AVAILABLE,compliance:NOT_AVAILABLE,deviations:NOT_AVAILABLE};
/** Runs that have something to measure: started or finished. */
const MEASURABLE = ['en-route','delayed','on time','completed'];
/** The latest runs to choose from; the list is newest first. */
const RUN_LIMIT = 50;

/** Planned route (the route's saved polyline) against the GPS path the vehicle drove (GET /api/route/allocation/adherence). */
@Component({selector:'app-route-adherence',imports:[Dropdown,RouteAdherenceMap,Skeleton],templateUrl:'./route-adherence.html',styleUrl:'./route-adherence.css'})
export class RouteAdherence {
  private readonly api=inject(RoutesApiService);
  private readonly feedback=inject(FeedbackDialogBridgeService);
  private readonly destroyRef=inject(DestroyRef);
  private request?:Subscription;
  private readonly records=signal<RouteAllocationRecord[]>([]);
  private readonly runs=computed(()=>this.records().map(toRunRecord));
  private readonly picked=signal<number|null>(null);
  protected readonly selectedId=computed(()=>this.picked()??this.runs()[0]?.recordId??null);
  protected readonly options=computed<DropdownOption[]>(()=>this.runs().map(r=>({id:String(r.recordId),label:`${r.id} · ${r.route}`})));
  protected readonly run=computed(()=>this.runs().find(r=>r.recordId===this.selectedId())??EMPTY_RUN);
  private readonly adherence=signal<RunAdherence|null>(null);
  protected readonly runsLoaded=signal(false);
  private readonly adherenceLoading=signal(false);
  /** The scores wait for the run list first, then for the run's adherence. */
  protected readonly scoresLoading=computed(()=>!this.runsLoaded()||this.adherenceLoading());
  protected readonly plannedPath=signal<[number,number][]>([]);
  protected readonly actualPath=computed(()=>{const encoded=this.adherence()?.actual_route;return encoded?decodePolyline(encoded):[];});
  protected readonly deviatedPaths=computed(()=>{const tolerance=this.adherence()?.tolerance;return tolerance!=null?offRouteSegments(this.actualPath(),this.plannedPath(),tolerance):[];});
  protected readonly stops=computed<AdherenceStop[]>(()=>(this.adherence()?.stops??[]).map((stop,index)=>({name:stop.name||`Stop ${index+1}`,latitude:stop.latitude,longitude:stop.longitude,reached:stop.reached})));
  protected readonly compliance=computed(()=>percent(this.adherence()?.compliance_score));
  protected readonly deviations=computed(()=>{const count=this.adherence()?.deviation_count;return count!=null?String(count):NOT_AVAILABLE;});
  protected readonly stopsCompleted=computed(()=>{const adherence=this.adherence();return adherence?.stops_completed!=null?`${adherence.stops_completed}/${adherence.stops_total??NOT_AVAILABLE}`:NOT_AVAILABLE;});
  protected readonly tolerance=computed(()=>this.adherence()?.tolerance??null);
  /** Why the scores may be empty, or that they are still moving. */
  protected readonly stateNote=computed(()=>{
    const adherence=this.adherence();
    if(!adherence)return '';
    if(!adherence.gps_points)return 'No GPS points were recorded for this run, so there is nothing to score.';
    return adherence.state==='running'?'The run is still going: these are live figures and are saved when it finishes.':'';
  });

  constructor(){
    effect(()=>{this.api.changes();untracked(()=>this.loadRuns());});
    effect(()=>{const id=this.selectedId();untracked(()=>this.loadAdherence(id));});
  }

  protected choose(id:string){this.picked.set(Number(id));}

  private loadRuns(){
    this.api.listRuns({limit:RUN_LIMIT,offset:0,status:MEASURABLE}).pipe(finalize(()=>this.runsLoaded.set(true)),takeUntilDestroyed(this.destroyRef)).subscribe({
      next:({records})=>this.records.set(records),
      error:(error:unknown)=>void this.feedback.open({type:'error',title:'Unable to load runs',message:routeErrorText(error)??'Route runs could not be loaded.',showCancel:false}),
    });
  }
  private loadAdherence(id:number|null){
    // Unsubscribing runs the old request's finalize, so the flag is set after it.
    this.request?.unsubscribe();
    this.adherenceLoading.set(id!=null);
    this.adherence.set(null);this.plannedPath.set([]);
    const routeId=this.records().find(r=>r.id===id)?.route;
    if(id==null)return;
    this.request=forkJoin({
      adherence:this.api.adherence(id),
      // A deleted route only loses the planned line.
      route:routeId!=null?this.api.getRoute(routeId).pipe(catchError(()=>of(null))):of(null),
    }).pipe(finalize(()=>this.adherenceLoading.set(false)),takeUntilDestroyed(this.destroyRef)).subscribe({
      next:({adherence,route})=>{this.adherence.set(adherence);this.plannedPath.set(route?.polyline?decodePolyline(route.polyline):[]);},
      error:(error:unknown)=>void this.feedback.open({type:'error',title:'Unable to load adherence',message:routeErrorText(error)??'The run adherence could not be loaded.',showCancel:false}),
    });
  }
}
