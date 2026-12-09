import { Component, OnInit, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { DateTimePicker, Dropdown, DropdownOption, SmoothHeight } from '@iotility/shared-ui';
import { tap } from 'rxjs';
import { Modal } from '../../../shared/modal/modal';
import { Stepper, StepperStep } from '../../../shared/stepper/stepper';
import {
  GEOZONE_STATUS, GeozoneApiRecord, GeozoneAssignment, GeozoneCategory, GeozoneLink, GeozonesApiService, SaveGeozonePayload,
} from '../../../shared/services/geozones-api.service';
import { FormFlowService } from '../../../shared/services/form-flow.service';
import { RoutesApiService } from '../../../shared/services/routes-api.service';
import { territory } from '../geozones.data';
import { GeozonesStore } from '../geozones.store';
import { GeozoneDrawingMap,GeozoneGeometry } from './geozone-drawing-map';

export interface GeozoneFormValue {
  type:GeozoneCategory; name:string; description:string; shape:string; radius:number; geometry:string;
  alertOnEntry:boolean; alertOnExit:boolean; speedLimit:number|null; maxDwell:number|null;
  curfewStart:string; curfewEnd:string; assignment:GeozoneAssignment; assignedTarget:string; poi:string; route:string;
  /** Vehicle ids for a "vehicle" assignment; undefined keeps the zone's current vehicles. */
  vehicles?:number[];
}

/** The picker's "HH:MM" → the API's "HH:MM:SS"; anything that isn't a full time is left out (null). */
function apiTime(value:string):string|null{
  const match=/^(\d{1,2}):(\d{2})$/.exec(value?.trim()??'');
  return match?`${match[1].padStart(2,'0')}:${match[2]}:00`:null;
}
function linkId(value:string):number|null{return value?Number(value):null;}

/** access_type is never sent: the server derives it from zone_category. */
export function toGeozonePayload(value:GeozoneFormValue,editing:boolean):SaveGeozonePayload{
  const geometry:GeozoneGeometry=JSON.parse(value.geometry);
  const center=geometry.shape==='circle'?geometry.center:undefined;
  // fms-fleet takes a circle's radius in kilometres.
  const radius=center?(geometry.radius??value.radius)/1000:null;
  const payload:SaveGeozonePayload={
    name:value.name.trim(),
    description:value.description.trim(),
    zone_type:center?1:2,
    territory:center&&radius!==null
      ?{lat:center.latitude,lng:center.longitude,radius}
      :(geometry.points??[]).map(point=>({lat:point.latitude,lng:point.longitude})),
    radius,
    zone_category:value.type,
    alert_on_entry:value.alertOnEntry,
    alert_on_exit:value.alertOnExit,
    speed_limit:value.type==='speed'?value.speedLimit:null,
    max_dwell:value.maxDwell,
    // Curfew hours only mean something on a curfew zone, like the speed limit on a speed zone.
    curfew_start:value.type==='curfew'?apiTime(value.curfewStart):null,
    curfew_end:value.type==='curfew'?apiTime(value.curfewEnd):null,
    assignment_type:value.assignment,
    fleet_id:value.assignment==='fleet'?linkId(value.assignedTarget):null,
  };
  if(value.vehicles)payload.vehicle=value.vehicles;
  // On PATCH a null link unlinks; a new zone only sends the links it has.
  if(editing)return{...payload,poi_id:linkId(value.poi),route_id:linkId(value.route)};
  return{...payload,status:1,...(value.poi?{poi_id:Number(value.poi)}:{}),...(value.route?{route_id:Number(value.route)}:{})};
}

/** A saved zone as the drawing map's geometry (radius in metres). */
function toGeometry(record:GeozoneApiRecord):GeozoneGeometry|null{
  const shape=territory(record.territory);
  if(!shape)return null;
  if(Array.isArray(shape))return{shape:'polygon',points:shape.map(({lat,lng})=>({latitude:Number(lat),longitude:Number(lng)}))};
  return{shape:'circle',center:{latitude:Number(shape.lat),longitude:Number(shape.lng)},radius:Math.round(Number(shape.radius)*1000)};
}

function linkOptions(links:GeozoneLink[],current:GeozoneLink|null,none:string):DropdownOption[]{
  const all=current&&!links.some(link=>link.id===current.id)?[current,...links]:links;
  return[{id:'',label:none},...all.map(link=>({id:String(link.id),label:link.name?.trim()||`#${link.id}`}))];
}

@Component({
  selector:'app-geozone-form',
  imports:[DateTimePicker,Dropdown,GeozoneDrawingMap,Modal,ReactiveFormsModule,SmoothHeight,Stepper],
  templateUrl:'./geozone-form.html',
  styleUrl:'./geozone-form.css',
})
export class GeozoneForm implements OnInit {
  readonly open=input(false);
  /** The zone to edit; null creates a new one. */
  readonly zone=input<GeozoneApiRecord|null>(null);
  readonly cancelled=output<void>();
  readonly saved=output<void>();
  private readonly modal=viewChild.required(Modal);
  private readonly flow=inject(FormFlowService);
  private readonly api=inject(GeozonesApiService);
  private readonly store=inject(GeozonesStore);
  protected readonly editing=computed(()=>!!this.zone());
  protected readonly saving=signal(false);
  protected readonly activeStep=signal(0);
  protected readonly submitted=signal(false);
  protected readonly steps:StepperStep[]=[
    {id:'type',label:'Zone Type',description:'Choose behaviour'},
    {id:'details',label:'Details',description:'Name and shape'},
    {id:'rules',label:'Rules',description:'Alerts and limits'},
    {id:'assignment',label:'Assignment',description:'Vehicles and links'},
  ];
  protected readonly zoneTypes:{id:GeozoneCategory;label:string;description:string;icon:string}[]=[
    {id:'allowed',label:'Allowed Zone',description:'Vehicles should remain inside',icon:'check'},
    {id:'restricted',label:'Restricted Zone',description:'Violation when a vehicle enters',icon:'shield'},
    {id:'speed',label:'Speed Zone',description:'Apply a local speed limit',icon:'bolt'},
    {id:'curfew',label:'Curfew Zone',description:'Rules active during set hours',icon:'clock'},
    {id:'poi',label:'POI Zone',description:'Track visits and dwell time',icon:'pin'},
    {id:'corridor',label:'Corridor',description:'Monitor route deviation',icon:'route'},
  ];
  protected readonly assignmentOptions:DropdownOption[]=[
    {id:'all',label:'All vehicles'},{id:'fleet',label:'Specific fleet'},
    {id:'vehicle',label:'Specific vehicle'},
  ];
  private readonly fleets=toSignal(inject(RoutesApiService).fleets(),{initialValue:[]});
  protected readonly fleetOptions=computed<DropdownOption[]>(()=>this.fleets().map(fleet=>({id:String(fleet.id),label:fleet.name})));
  protected readonly vehicleOptions=computed<DropdownOption[]>(()=>this.fleets().flatMap(fleet=>fleet.vehicles.map(vehicle=>({id:String(vehicle.id),label:vehicle.name}))));
  private readonly links=toSignal(this.api.linkOptions(),{initialValue:{pois:[],routes:[]}});
  protected readonly poiOptions=computed(()=>linkOptions(this.links().pois,this.zone()?.poi??null,'No POI link'));
  protected readonly routeOptions=computed(()=>linkOptions(this.links().routes,this.zone()?.route??null,'No route link'));
  protected readonly form;

  constructor(formBuilder:FormBuilder){
    this.form=formBuilder.nonNullable.group({
      type:formBuilder.control<GeozoneCategory>('allowed',{nonNullable:true,validators:[Validators.required]}),
      name:['',Validators.required],description:[''],
      shape:formBuilder.control<'circle'|'polygon'>('circle',{nonNullable:true,validators:[Validators.required]}),
      radius:[250,[Validators.required,Validators.min(10)]],geometry:['',Validators.required],
      alertOnEntry:[false],alertOnExit:[true],speedLimit:formBuilder.control<number|null>(null,Validators.min(1)),
      maxDwell:formBuilder.control<number|null>(null,Validators.min(1)),curfewStart:[''],curfewEnd:[''],
      assignment:formBuilder.control<GeozoneAssignment>('all',{nonNullable:true,validators:[Validators.required]}),
      assignedTarget:[''],poi:[''],route:[''],
    });
  }

  ngOnInit():void{
    const zone=this.zone();
    if(!zone)return;
    const geometry=toGeometry(zone);
    const vehicles=zone.vehicle??(zone.assigned_vehicles??[]).map(vehicle=>vehicle.id);
    this.form.setValue({
      type:zone.zone_category,name:zone.name??'',description:zone.description??'',
      shape:geometry?.shape??'circle',radius:geometry?.radius??250,geometry:geometry?JSON.stringify(geometry):'',
      alertOnEntry:zone.alert_on_entry,alertOnExit:zone.alert_on_exit,speedLimit:zone.speed_limit,maxDwell:zone.max_dwell,
      curfewStart:zone.curfew_start?.slice(0,5)??'',curfewEnd:zone.curfew_end?.slice(0,5)??'',
      assignment:zone.assignment_type,
      assignedTarget:zone.assignment_type==='fleet'?String(zone.fleet_id??''):zone.assignment_type==='vehicle'?vehicles.join(','):'',
      poi:zone.poi?String(zone.poi.id):'',route:zone.route?String(zone.route.id):'',
    });
  }
  protected chooseType(type:GeozoneCategory):void{this.form.controls.type.setValue(type);this.form.controls.type.markAsDirty();}
  protected chooseShape(shape:'circle'|'polygon'):void{this.form.controls.shape.setValue(shape);this.form.controls.geometry.setValue('');}
  /** The boundary drawn so far, so the map shows it again when this step is reopened. */
  protected currentGeometry():GeozoneGeometry|null{const value=this.form.controls.geometry.value;return value?JSON.parse(value):null;}
  protected setGeometry(geometry:GeozoneGeometry):void{
    this.form.controls.geometry.setValue(JSON.stringify(geometry));
    if(geometry.radius)this.form.controls.radius.setValue(geometry.radius);
    this.form.controls.geometry.markAsTouched();this.form.controls.geometry.markAsDirty();
  }
  protected clearGeometry():void{this.form.controls.geometry.setValue('');}
  protected select(control:'assignment'|'assignedTarget'|'poi'|'route',option:DropdownOption):void{
    if(control==='assignment')this.form.controls.assignment.setValue(option.id as GeozoneAssignment);
    else this.form.controls[control].setValue(option.id);
    this.form.controls[control].markAsDirty();
    if(control==='assignment')this.form.controls.assignedTarget.setValue('');
  }
  protected label(options:DropdownOption[],value:string,fallback:string):string{return options.find(option=>option.id===value)?.label??fallback;}
  protected assignmentTargets():DropdownOption[]{return this.form.controls.assignment.value==='fleet'?this.fleetOptions():this.vehicleOptions();}
  /** An edited zone can hold several vehicles; their names are listed until a new one is picked. */
  protected targetLabel():string{
    const value=this.form.controls.assignedTarget.value,options=this.assignmentTargets();
    const known=new Map((this.zone()?.assigned_vehicles??[]).map(vehicle=>[String(vehicle.id),vehicle.name]));
    const names=value.split(',').map(id=>options.find(option=>option.id===id)?.label??known.get(id)).filter((name):name is string=>!!name);
    return names.length?names.join(', '):'Select an option...';
  }
  protected goToStep(index:number):void{this.activeStep.set(index);}
  protected next():void{this.submitted.set(true);if(!this.stepValid())return;this.submitted.set(false);this.activeStep.update(step=>Math.min(3,step+1));}
  protected back():void{if(this.activeStep()===0){this.cancel();return;}this.submitted.set(false);this.activeStep.update(step=>step-1);}
  protected submit():void{
    this.submitted.set(true);if(this.saving()||this.form.invalid||!this.assignmentValid())return;
    const zone=this.zone();
    const value:GeozoneFormValue={...this.form.getRawValue(),vehicles:this.assignedVehicles()};
    const payload=toGeozonePayload(value,!!zone);
    const request=(zone?this.api.update(zone.id,payload):this.api.create(payload)).pipe(
      // The zone was deleted elsewhere: reload so it disappears from the page.
      tap(response=>{if(response.status===GEOZONE_STATUS.notFound)this.store.refresh();}),
    );
    const name=value.name.trim();
    this.saving.set(true);
    void this.flow.submit(this.modal(),request,{
      loading:zone?'Saving zone...':'Creating zone...',
      success:zone?{title:'Zone updated',message:`${name} was updated successfully.`}:{title:'Zone created',message:`${name} was created successfully.`},
      failure:zone?{title:'Unable to update zone',message:'The geozone could not be saved. Please try again.'}:{title:'Unable to create zone',message:'The geozone could not be saved. Please try again.'},
      ok:response=>response.status===(zone?GEOZONE_STATUS.updated:GEOZONE_STATUS.created),
    }).then(response=>{this.saving.set(false);if(!response)return;this.reset();this.saved.emit();});
  }
  protected async cancel():Promise<void>{if(this.saving())return;if(!(await this.flow.close(this.modal(),this.form.dirty)))return;this.reset();this.cancelled.emit();}
  protected invalid(control:'name'|'radius'|'speedLimit'|'maxDwell'):boolean{return this.submitted()&&this.form.controls[control].invalid;}
  private stepValid():boolean{
    const controls=this.form.controls;
    if(this.activeStep()===1){controls.name.markAsTouched();controls.radius.markAsTouched();controls.geometry.markAsTouched();return !controls.name.invalid&&!controls.radius.invalid&&!controls.geometry.invalid;}
    if(this.activeStep()===2)return !controls.speedLimit.invalid&&!controls.maxDwell.invalid;
    return this.activeStep()!==3||this.assignmentValid();
  }
  protected targetMissing():boolean{return this.submitted()&&!this.assignmentValid();}
  private assignmentValid():boolean{return this.form.controls.assignment.value==='all'||!!this.form.controls.assignedTarget.value||this.keepsVehicles();}
  /** An edit that leaves the assignment alone keeps the zone's vehicles (a zone may have none). */
  private keepsVehicles():boolean{return !!this.zone()&&!this.form.controls.assignment.dirty&&!this.form.controls.assignedTarget.dirty;}
  /** "all" and "fleet" are resolved by the server. */
  private assignedVehicles():number[]|undefined{
    const {assignment,assignedTarget}=this.form.controls;
    if(assignment.value!=='vehicle'||this.keepsVehicles())return undefined;
    return assignedTarget.value.split(',').map(Number);
  }
  private reset():void{
    this.form.reset({type:'allowed',name:'',description:'',shape:'circle',radius:250,geometry:'',alertOnEntry:false,alertOnExit:true,speedLimit:null,maxDwell:null,curfewStart:'',curfewEnd:'',assignment:'all',assignedTarget:'',poi:'',route:''});
    this.activeStep.set(0);this.submitted.set(false);
  }
}
