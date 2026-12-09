import { Skeleton,lingerWhileClosing } from '@iotility/shared-ui';
import { Component,computed,inject,signal } from '@angular/core';
import { toObservable,toSignal } from '@angular/core/rxjs-interop';
import { of,startWith,switchMap } from 'rxjs';
import { FleetMap,MapZoneOverlay,TrackedVehicle,VehicleStatus } from '../../../shared/fleet-map/fleet-map';
import { GeozoneActivity,GeozoneRecord,GeozoneType,NOT_AVAILABLE,ZONE_TYPE_LABELS } from '../geozones.data';
import { GeozonesStore } from '../geozones.store';
@Component({selector:'app-zone-map',imports:[FleetMap,Skeleton],templateUrl:'./zone-map.html',styleUrl:'./zone-map.css'})
export class ZoneMap{
  private readonly store=inject(GeozonesStore);
  protected readonly loaded=this.store.loaded;
  protected readonly statsLoaded=this.store.statsLoaded;
  protected readonly notAvailable=NOT_AVAILABLE;
  protected readonly skeletonRows=[0,1,2,3,4];
  protected readonly activitySkeletons=[0,1,2];
  protected readonly metricLabels=['Today','This Week','Avg Dwell','Violations'];
  protected readonly search=signal('');protected readonly type=signal<'all'|GeozoneType>('all');protected readonly selected=signal<string|null>(null);
  protected readonly filters:ReadonlyArray<{id:'all'|GeozoneType;label:string}>=[
    {id:'all',label:'All'},
    {id:'allowed',label:'Allowed'},
    {id:'restricted',label:'Restricted'},
    {id:'speed',label:'Speed'},
    {id:'curfew',label:'Curfew'},
    {id:'poi',label:'POI'},
    {id:'corridor',label:'Corridor'},
  ];
  protected readonly filtered=computed(()=>{const q=this.search().toLowerCase();return this.store.zones().filter(z=>(this.type()==='all'||z.type===this.type())&&(!q||`${z.name} ${z.description}`.toLowerCase().includes(q)));});
  protected readonly selectedZone=computed(()=>this.store.zones().find(zone=>zone.id===this.selected())??null);
  protected readonly shownZone=lingerWhileClosing(this.selectedZone);
  /** The shown zone's latest entry/exit events (kept while the panel closes); null while loading. */
  protected readonly activity=toSignal(toObservable(computed(()=>this.shownZone()?.id??null)).pipe(
    switchMap(id=>id?this.store.recentActivity(id).pipe(startWith(null)):of<GeozoneActivity[]>([])),
  ),{initialValue:[]});
  protected readonly mappedZones=computed(()=>this.filtered().filter(zone=>zone.type!=='corridor'&&(zone.points?.length||zone.radius)));
  protected readonly markers=computed<TrackedVehicle[]>(()=>this.mappedZones().map(z=>({id:z.id,model:z.name,driver:this.label(z.type),status:this.status(z),speed:z.speed??0,fuel:0,location:z.description,updated:NOT_AVAILABLE,lat:z.lat,lng:z.lng})));
  protected readonly overlays=computed<MapZoneOverlay[]>(()=>this.mappedZones().map(zone=>{
    const color=this.zoneColor(zone.type);
    if(zone.points?.length)return{id:zone.id,label:zone.name,geometry:'polygon',color,points:zone.points};
    return{id:zone.id,label:zone.name,geometry:'circle',color,center:[zone.lat,zone.lng],radius:zone.radius};
  }));
  protected choose(type:'all'|GeozoneType):void{this.type.set(type);this.selected.set(null);}
  protected selectMarker(item:TrackedVehicle):void{this.selected.set(item.id);}
  protected toggle(zone:GeozoneRecord):void{this.selected.update(id=>id===zone.id?null:zone.id);}
  protected closeDetails():void{this.selected.set(null);}
  protected edit(zone:GeozoneRecord):void{this.store.edit(zone);}
  protected async remove(zone:GeozoneRecord):Promise<void>{if(await this.store.remove(zone))this.closeDetails();}
  protected label(type:GeozoneType):string{return ZONE_TYPE_LABELS[type];}
  private zoneColor(type:GeozoneType):string{return{allowed:'#22c55e',restricted:'#ef4444',speed:'#f59e0b',curfew:'#8b5cf6',poi:'#3b82f6',corridor:'#14b8a6'}[type];}
  private status(zone:GeozoneRecord):VehicleStatus{return zone.violations?'Alert':zone.type==='allowed'?'Moving':zone.type==='speed'?'Idling':'Offline';}
}
