import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { DateTimePicker, Dropdown, DropdownOption, Skeleton } from '@iotility/shared-ui';
import { Subscription, catchError, map, of } from 'rxjs';
import { FeedbackDialogBridgeService } from '../../../shared/services/feedback-dialog-bridge.service';
import { JobsApiService } from '../../../shared/services/jobs-api.service';
import { DispatchAvailability, DispatchMode, DispatchPayload, DispatchSuggestion, ROUTE_OK, RouteApiRecord, RoutesApiService, routeErrorText } from '../../../shared/services/routes-api.service';
import { NOT_AVAILABLE, routeCode, toPickerValue, toUtcDateTime } from '../routes.data';

/** A row of the right-hand panel: an available vehicle, or a suggested vehicle and driver pair. */
interface PanelItem { key: string; vehicleId: number; driverId: number | null; initials: string; name: string; detail: string; badge: string; busy: boolean; hint: string; }

/** Dispatching a route = creating runs of it for a vehicle and driver (POST /api/route/allocation). */
@Component({selector:'app-route-dispatch',imports:[DateTimePicker,Dropdown,Skeleton],templateUrl:'./route-dispatch.html',styleUrl:'./route-dispatch.css'})
export class RouteDispatch {
  private readonly activatedRoute=inject(ActivatedRoute);
  private readonly api=inject(RoutesApiService);
  private readonly feedback=inject(FeedbackDialogBridgeService);
  private readonly destroyRef=inject(DestroyRef);
  private availabilityRequest?:Subscription;
  private suggestionsRequest?:Subscription;
  protected readonly mode=signal<DispatchMode>('manual');protected readonly route=signal(this.activatedRoute.snapshot.queryParamMap.get('route')??'');protected readonly driver=signal('');protected readonly vehicle=signal('');protected readonly job=signal('');protected readonly start=signal('');protected readonly end=signal('');
  protected readonly saving=signal(false);
  /** The dropdown searches on the client, so it needs every route. */
  private readonly routes=toSignal(this.api.listRoutes({limit:1000,offset:0}).pipe(map(page=>page.records),catchError(()=>of([] as RouteApiRecord[]))),{initialValue:[] as RouteApiRecord[]});
  protected readonly routeOptions=computed<DropdownOption[]>(()=>this.routes().map(r=>({id:routeCode(r.id),label:r.name??routeCode(r.id),description:r.is_template?'Template':undefined})));
  private readonly selectedRoute=computed(()=>this.routes().find(r=>routeCode(r.id)===this.route())??null);
  /** Who is free in the chosen window (now, until a start is picked). */
  protected readonly availability=signal<DispatchAvailability|null>(null);
  /** Null while loading; empty until a route and start are chosen. */
  protected readonly suggestions=signal<DispatchSuggestion[]|null>([]);
  protected readonly driverOptions=computed<DropdownOption[]>(()=>(this.availability()?.drivers??[]).map(d=>({id:String(d.driver_id),label:d.driver_name??`Driver ${d.driver_id}`,description:d.is_busy?busyUntil(d.busy_until):`Free${d.vehicle_name?` · ${d.vehicle_name}`:''}`,disabled:d.is_busy})));
  protected readonly vehicleOptions=computed<DropdownOption[]>(()=>(this.availability()?.vehicles??[]).map(v=>({id:String(v.vehicle_id),label:v.vehicle_name??`Vehicle ${v.vehicle_id}`,description:v.is_busy?busyUntil(v.busy_until):`Free${v.fleet_name?` · ${v.fleet_name}`:''}`,disabled:v.is_busy})));
  protected readonly jobOptions=toSignal(inject(JobsApiService).list({limit:1000,offset:0}).pipe(map(({records:jobs})=>[{id:'',label:'No job linked'},...jobs.map(j=>({id:String(j.id),label:`JOB${String(j.id).padStart(3,'0')} · ${j.job_name??NOT_AVAILABLE}`}))]),catchError(()=>of([{id:'',label:'No job linked'}]))),{initialValue:[{id:'',label:'No job linked'}] as DropdownOption[]});
  protected readonly availabilitySummary=computed(()=>{const summary=this.availability()?.summary;return summary?`${summary.vehicles_free}/${summary.vehicles_total} vehicles free · ${summary.drivers_free}/${summary.drivers_total} drivers free`:'';});
  /** Suggested mode lists the ranked pairs; the other modes list every vehicle, free or busy. */
  protected readonly panelItems=computed<PanelItem[]|null>(()=>{
    if(this.mode()==='suggested'){
      const suggestions=this.suggestions();
      return suggestions&&suggestions.map(s=>({key:`${s.vehicle_id}-${s.driver_id}`,vehicleId:s.vehicle_id,driverId:s.driver_id,initials:initials(s.vehicle_name),name:`#${s.rank} ${s.vehicle_name??NOT_AVAILABLE}`,detail:`${s.driver_name??NOT_AVAILABLE} · Score ${driverScore(s.driver_score)}`,badge:s.distance_to_origin_km!=null?`${s.distance_to_origin_km.toLocaleString(undefined,{maximumFractionDigits:1})} km`:'Suggested',busy:false,hint:s.reason??''}));
    }
    const availability=this.availability();
    return availability&&availability.vehicles.map(v=>({key:String(v.vehicle_id),vehicleId:v.vehicle_id,driverId:v.driver_id,initials:initials(v.vehicle_name),name:v.vehicle_name??NOT_AVAILABLE,detail:`${v.driver_name??'No driver'} · ${v.fleet_name??NOT_AVAILABLE} · Score ${driverScore(v.driver_score)}`,badge:v.is_busy?'Busy':'Available',busy:v.is_busy,hint:v.is_busy?[v.busy_reason,busyUntil(v.busy_until)].filter(Boolean).join(' · '):''}));
  });
  protected readonly needsSuggestionInputs=computed(()=>this.mode()==='suggested'&&(!this.selectedRoute()||!this.start()));
  protected readonly skeletonRows=[0,1,2,3,4,5];

  constructor(){
    effect(()=>{
      const route=this.selectedRoute(),start=this.start(),end=this.end();this.api.changes();
      untracked(()=>this.loadAvailability(route,start,end));
    });
    effect(()=>{
      const mode=this.mode(),route=this.selectedRoute(),start=this.start(),end=this.end();
      untracked(()=>this.loadSuggestions(mode,route,start,end));
    });
  }

  protected select(control:'route'|'driver'|'vehicle'|'job',option:DropdownOption){
    ({route:this.route,driver:this.driver,vehicle:this.vehicle,job:this.job})[control].set(option.id);
    // A vehicle and its allocated driver usually go together.
    const availability=this.availability();
    if(control==='vehicle'&&!this.driver()){const driverId=availability?.vehicles.find(v=>String(v.vehicle_id)===option.id)?.driver_id;if(driverId!=null)this.driver.set(String(driverId));}
    if(control==='driver'&&!this.vehicle()){const vehicleId=availability?.drivers.find(d=>String(d.driver_id)===option.id)?.vehicle_id;if(vehicleId!=null)this.vehicle.set(String(vehicleId));}
    if(control==='route')this.fillEnd();
  }
  protected selectStart(value:string){this.start.set(value);this.fillEnd();}
  protected pick(item:PanelItem){this.vehicle.set(String(item.vehicleId));if(item.driverId!=null)this.driver.set(String(item.driverId));}
  protected label(options:DropdownOption[],value:string,fallback:string){return options.find(o=>o.id===value)?.label??fallback;}
  protected submit():void{
    const route=this.selectedRoute(),auto=this.mode()==='auto';
    if(!route||!this.start()||(!auto&&(!this.vehicle()||!this.driver()))){void this.feedback.open({type:'warning',title:'Missing details',message:auto?'Select a route and a start date/time to dispatch.':'Select a route, a driver, a vehicle and a start date/time to dispatch.',showCancel:false});return;}
    if(this.end()&&this.end()<=this.start()){void this.feedback.open({type:'warning',title:'Check the dates',message:'The end date/time must be after the start.',showCancel:false});return;}
    if(this.saving())return;
    const failed=(message?:string)=>void this.feedback.open({type:'error',title:'Unable to dispatch',message:message||'The route could not be dispatched. Please try again.',showCancel:false});
    const payload:DispatchPayload={route_id:route.id,start_dates:[toUtcDateTime(this.start())],dispatch_mode:this.dispatchMode(),description:null};
    if(this.end())payload.end_dates=[toUtcDateTime(this.end())];
    if(!auto){payload.vehicle_id=Number(this.vehicle());payload.driver_id=Number(this.driver());}
    if(this.job())payload.job_id=Number(this.job());
    this.saving.set(true);
    this.api.dispatch(payload).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next:response=>{
        this.saving.set(false);
        if(response.status!==ROUTE_OK)return failed(response.message);
        const run=response.data?.resp_data?.[0];
        const assigned=auto&&run?` with ${run.vehicle_name??'a vehicle'}${run.driver_name?` and ${run.driver_name}`:''}`:'';
        void this.feedback.open({type:'success',title:'Route dispatched',message:`${route.name} is scheduled${assigned}.`,showCancel:false});
        this.route.set('');this.driver.set('');this.vehicle.set('');this.job.set('');this.start.set('');this.end.set('');this.api.notifyChanged();
      },
      error:(error:unknown)=>{this.saving.set(false);failed(routeErrorText(error));},
    });
  }

  /** "suggested" only when the chosen pair is one the server suggested. */
  private dispatchMode():DispatchMode{
    if(this.mode()!=='suggested')return this.mode();
    return (this.suggestions()??[]).some(s=>String(s.vehicle_id)===this.vehicle()&&String(s.driver_id)===this.driver())?'suggested':'manual';
  }
  /** An empty or earlier end becomes start plus the route's planned duration, as the API would default it. */
  private fillEnd(){
    const route=this.selectedRoute(),start=this.start();
    const minutes=route?.estimated_arrival??route?.travel_duration;
    if(!start||minutes==null||(this.end()&&this.end()>start))return;
    this.end.set(toPickerValue(new Date(new Date(start).getTime()+minutes*60000)));
  }
  private loadAvailability(route:RouteApiRecord|null,start:string,end:string){
    this.availabilityRequest?.unsubscribe();
    this.availability.set(null);
    this.availabilityRequest=this.api.availability({start:toUtcDateTime(start||new Date()),end:end?toUtcDateTime(end):undefined,routeId:route?.id})
      .pipe(catchError(()=>of({summary:null,vehicles:[],drivers:[]} as DispatchAvailability)),takeUntilDestroyed(this.destroyRef))
      .subscribe(availability=>this.availability.set(availability));
  }
  private loadSuggestions(mode:DispatchMode,route:RouteApiRecord|null,start:string,end:string){
    this.suggestionsRequest?.unsubscribe();
    if(mode!=='suggested'||!route||!start){this.suggestions.set([]);return;}
    this.suggestions.set(null);
    this.suggestionsRequest=this.api.suggestions({routeId:route.id,start:toUtcDateTime(start),end:end?toUtcDateTime(end):undefined})
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next:suggestions=>this.suggestions.set(suggestions),
        error:(error:unknown)=>{this.suggestions.set([]);void this.feedback.open({type:'error',title:'Unable to load suggestions',message:routeErrorText(error)??'Suggestions could not be loaded.',showCancel:false});},
      });
  }
}

/** The driver's total points, rounded: the API sends them with many decimals. */
function driverScore(score:number|null):string{return score!=null&&Number.isFinite(score)?Math.round(score).toLocaleString():NOT_AVAILABLE;}
function initials(name:string|null):string{return (name??'').replace(/[^A-Za-z0-9]/g,'').slice(0,2).toUpperCase()||'—';}
function busyUntil(value:string|null):string{
  const date=value?new Date(value):null;
  return date&&!Number.isNaN(date.getTime())?`Busy until ${date.toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}`:'Busy';
}
