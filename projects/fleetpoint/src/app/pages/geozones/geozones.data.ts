import {
  GeozoneApiRecord, GeozoneCategory, GeozoneCircleTerritory, GeozoneEventRecord, GeozonePoint, GeozoneZoneStats,
} from '../../shared/services/geozones-api.service';
import { NOT_AVAILABLE, text } from '../maintenance/maintenance.data';

export { NOT_AVAILABLE };

export type GeozoneType = GeozoneCategory;
export interface GeozoneRecord {
  id:string;name:string;type:GeozoneType;shape:string;assigned:string;
  /** Null when the statistics endpoint has no figure for the zone. */
  visitsToday:number|null;visitsWeek:number|null;inside:number|null;violations:number|null;avgDwell:string;
  link:'POI'|'Route'|typeof NOT_AVAILABLE;linkName:string;lat:number;lng:number;
  /** Metres. */
  radius?:number;speed?:number;hours?:string;maxDwell:string;description:string;
  alertOnEntry:boolean;alertOnExit:boolean;
  active:boolean;
  /** Polygon boundary as [lat, lng] pairs. */
  points?:[number,number][];
}
export interface GeozoneActivity {id:number;event:'entry'|'exit';vehicle:string;detail:string;}
export const ZONE_TYPE_LABELS:Record<GeozoneType,string>={allowed:'Allowed Zone',restricted:'Restricted Zone',speed:'Speed Zone',curfew:'Curfew Zone',poi:'POI Zone',corridor:'Corridor'};

export function territory(value:GeozoneApiRecord['territory']):GeozonePoint[]|GeozoneCircleTerritory|null{
  if(typeof value!=='string')return value;
  try{return JSON.parse(value);}catch{return null;}
}

function dwell(minutes:number|null|undefined):string{
  if(minutes==null)return NOT_AVAILABLE;
  const total=Math.round(minutes);
  return total>=60?`${Math.floor(total/60)}h ${total%60}m`:`${total}m`;
}

/** "HH:MM:SS" → "HH:MM". */
function clock(value:string|null):string{return value?value.slice(0,5):NOT_AVAILABLE;}

function assignedTo(record:GeozoneApiRecord):string{
  if(record.assignment_type==='all')return 'All vehicles';
  const vehicles=record.assigned_vehicles??[];
  const fleet=record.assignment_type==='fleet'?vehicles.find(vehicle=>vehicle.fleet_name)?.fleet_name:null;
  if(fleet)return fleet;
  const names=vehicles.map(vehicle=>vehicle.name).filter((name):name is string=>!!name);
  return names.length?names.join(', '):NOT_AVAILABLE;
}

/** Maps a geo-zone and its today/week statistics onto the page's record. */
export function toGeozoneRecord(record:GeozoneApiRecord,today?:GeozoneZoneStats,week?:GeozoneZoneStats):GeozoneRecord{
  const shape=territory(record.territory);
  const points=Array.isArray(shape)?shape.map(({lat,lng}):[number,number]=>[Number(lat),Number(lng)]):undefined;
  const circle=shape&&!Array.isArray(shape)?shape:null;
  const center:[number,number]=circle?[Number(circle.lat),Number(circle.lng)]:points?.length
    ?[points.reduce((sum,[lat])=>sum+lat,0)/points.length,points.reduce((sum,[,lng])=>sum+lng,0)/points.length]:[0,0];
  const linked=record.poi??record.route;
  return{
    id:String(record.id),
    name:text(record.name),
    type:record.zone_category,
    shape:String(record.zone_type)==='1'||circle?'Circle':'Polygon',
    // fms-fleet stores a circle's radius in kilometres.
    radius:circle?.radius?Math.round(Number(circle.radius)*1000):undefined,
    assigned:assignedTo(record),
    visitsToday:today?.visits??null,visitsWeek:week?.visits??null,inside:today?.vehicles_inside??null,
    violations:today?.violations??null,avgDwell:dwell(today?.avg_dwell_minutes),
    link:record.poi?'POI':record.route?'Route':NOT_AVAILABLE,
    linkName:text(linked?.name),
    lat:center[0],lng:center[1],points,
    speed:record.speed_limit??undefined,
    hours:record.curfew_start||record.curfew_end?`${clock(record.curfew_start)}–${clock(record.curfew_end)}`:undefined,
    maxDwell:record.max_dwell==null?NOT_AVAILABLE:dwell(record.max_dwell),
    alertOnEntry:record.alert_on_entry,alertOnExit:record.alert_on_exit,
    description:text(record.description),
    active:record.status===1,
  };
}

export function toGeozoneActivity(event:GeozoneEventRecord):GeozoneActivity{
  const time=new Date(event.timestamp);
  const when=Number.isNaN(time.getTime())?NOT_AVAILABLE
    :`${time.toLocaleDateString('en-GB',{day:'numeric',month:'short'})} ${time.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})}`;
  const parts=[event.event==='entry'?'Entered':'Exited',when,event.driver_name?.trim(),event.is_violation?'Violation':null];
  return{
    id:event.id,event:event.event,vehicle:text(event.vehicle_name),
    detail:parts.filter((part):part is string=>!!part).join(' · '),
  };
}
