import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { BlockingLoader, DataTable, DataTableExpandedRow, DataTableSkeleton, Dropdown, DropdownOption, TableAction, TableColumn, TableRow } from '@iotility/shared-ui';
import { Subscription, finalize } from 'rxjs';
import { FeedbackDialogBridgeService } from '../../../shared/services/feedback-dialog-bridge.service';
import { ROUTE_OK, RouteApiRecord, RoutesApiService, routeErrorText } from '../../../shared/services/routes-api.service';
import { RouteForm } from '../route-form/route-form';
import { routeCode, toRouteRecord } from '../routes.data';

const TYPE_OPTIONS: DropdownOption[] = [{ id: 'all', label: 'All routes' }, { id: 'template', label: 'Templates' }, { id: 'route', label: 'Non-templates' }];

@Component({ selector:'app-route-library', imports:[BlockingLoader,DataTable,DataTableExpandedRow,DataTableSkeleton,Dropdown,RouteForm], templateUrl:'./route-library.html', styleUrl:'./route-library.css' })
export class RouteLibrary {
  private readonly router=inject(Router);
  private readonly api=inject(RoutesApiService);
  private readonly feedback=inject(FeedbackDialogBridgeService);
  private readonly destroyRef=inject(DestroyRef);
  private searchTimer?:ReturnType<typeof setTimeout>;
  private request?:Subscription;
  protected readonly limit=10;
  protected readonly offset=signal(0);
  protected readonly total=signal(0);
  protected readonly loading=signal(true);
  protected readonly loaded=signal(false);
  /** A page change swaps the rows for a skeleton; searches and filters keep the table so its toolbar keeps focus. */
  protected readonly paging=signal(false);
  protected readonly busy=signal(false);
  private readonly records=signal<RouteApiRecord[]>([]);
  /** The route open in the edit form, fetched by id. */
  protected readonly editing=signal<RouteApiRecord|null>(null);
  private readonly fleets=toSignal(this.api.fleets(),{initialValue:[]});
  protected readonly search=signal(''); protected readonly fleet=signal('all'); protected readonly type=signal('all');
  protected readonly typeOptions=TYPE_OPTIONS;
  protected readonly fleetOptions=computed<DropdownOption[]>(()=>[{id:'all',label:'All fleets'},...this.fleets().map(f=>({id:String(f.id),label:f.name}))]);
  protected readonly columns:TableColumn[]=[{key:'route',label:'Route',type:'user',secondaryKey:'id'},{key:'journey',label:'Start → End'},{key:'stops',label:'Stops'},{key:'distance',label:'Distance'},{key:'fleet',label:'Assigned To'},{key:'template',label:'Template'},{key:'compliance',label:'Avg Compliance'},{key:'runs',label:'Total Runs'},{key:'actions',label:'Actions',type:'actions'}];
  protected readonly columnLabels=this.columns.map(c=>c.label);
  protected readonly actions:TableAction[]=['dispatch','view','edit','delete'];
  private readonly routes=computed(()=>this.records().map(toRouteRecord));
  protected readonly rows=computed<TableRow[]>(()=>this.routes().map(r=>({id:r.id,route:r.name,journey:`${r.start} → ${r.end}`,stops:`${r.stops} stops`,distance:`${r.distance} · ${r.duration}`,fleet:r.fleet,template:r.template,compliance:r.compliance,runs:r.runs,actions:''})));

  constructor(){
    // Reload after any write (a route created from the page header included).
    effect(()=>{this.api.changes();untracked(()=>this.load());});
  }

  protected searchChanged(value:string):void{this.search.set(value);clearTimeout(this.searchTimer);this.searchTimer=setTimeout(()=>this.reload(),400);}
  protected selectFleet(option:DropdownOption):void{this.fleet.set(option.id);this.reload();}
  protected selectType(option:DropdownOption):void{this.type.set(option.id);this.reload();}
  protected fleetLabel():string{return this.fleetOptions().find(o=>o.id===this.fleet())?.label??'All fleets';}
  protected typeLabel():string{return TYPE_OPTIONS.find(o=>o.id===this.type())?.label??'All routes';}
  protected goToPage(page:number):void{this.offset.set((page-1)*this.limit);this.load(true);}
  protected routeStops(row:TableRow){return this.routes().find(r=>r.id===row['id'])?.stopList??[];}
  protected handleAction(event:{action:TableAction;row:TableRow}):void{
    const route=this.records().find(r=>routeCode(r.id)===event.row['id']);if(!route)return;
    if(event.action==='dispatch')void this.router.navigate(['/fleetpoint/routes/dispatch'],{queryParams:{route:event.row['id']}});
    // A route's runs are listed on the Active Runs tab.
    else if(event.action==='view')void this.router.navigate(['/fleetpoint/routes/active-runs'],{queryParams:{route:route.id}});
    else if(event.action==='edit')this.edit(route.id);
    else if(event.action==='delete')void this.remove(route);
  }
  protected closeForm():void{this.editing.set(null);}
  protected saved():void{this.editing.set(null);this.api.notifyChanged();}

  private reload():void{this.offset.set(0);this.load();}
  private load(paging=false):void{
    // Unsubscribing runs the old request's finalize, so the flags are set after it.
    this.request?.unsubscribe();
    this.loading.set(true);this.paging.set(paging);
    const fleet=this.fleet(),type=this.type();
    this.request=this.api.listRoutes({limit:this.limit,offset:this.offset(),search:this.search().trim(),fleetId:fleet==='all'?undefined:fleet,template:type==='all'?undefined:type==='template'})
      .pipe(finalize(()=>{this.loading.set(false);this.loaded.set(true);this.paging.set(false);}),takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next:({count,records})=>{this.records.set(records);this.total.set(count);},
        error:(error:unknown)=>{this.records.set([]);this.total.set(0);void this.feedback.open({type:'error',title:'Unable to load routes',message:routeErrorText(error)??'Routes could not be loaded.',showCancel:false});},
      });
  }
  private edit(id:number):void{
    this.busy.set(true);
    this.api.getRoute(id).pipe(finalize(()=>this.busy.set(false)),takeUntilDestroyed(this.destroyRef)).subscribe({
      next:route=>this.editing.set(route),
      error:(error:unknown)=>void this.feedback.open({type:'error',title:'Unable to open route',message:routeErrorText(error)??'The route could not be loaded.',showCancel:false}),
    });
  }
  private async remove(route:RouteApiRecord):Promise<void>{
    const name=route.name??'This route';
    if(!(await this.feedback.open({type:'warning',title:'Delete route?',message:`${name} will be deleted. Routes with scheduled or running runs can't be deleted.`,confirmText:'Delete route',cancelText:'Keep route',showCancel:true})))return;
    this.busy.set(true);
    this.api.deleteRoute(route.id).pipe(finalize(()=>this.busy.set(false)),takeUntilDestroyed(this.destroyRef)).subscribe({
      next:response=>{
        if(response.status!==ROUTE_OK){void this.feedback.open({type:'error',title:'Unable to delete route',message:response.message||'The route could not be deleted.',showCancel:false});return;}
        void this.feedback.open({type:'success',title:'Route deleted',message:`${name} was deleted successfully.`,showCancel:false});
        // The last row of a page gone: step back a page.
        if(this.records().length===1&&this.offset()>0)this.offset.update(offset=>offset-this.limit);
        this.api.notifyChanged();
      },
      error:(error:unknown)=>void this.feedback.open({type:'error',title:'Unable to delete route',message:routeErrorText(error)??'The route could not be deleted.',showCancel:false}),
    });
  }
}
