import { PluralPipe, Skeleton } from '@iotility/shared-ui';
import { TabIndicator } from '@iotility/shared-ui';
import { Component,computed,inject,signal } from '@angular/core';
import { RouterLink,RouterLinkActive,RouterOutlet } from '@angular/router';
import { StatCard } from '../../shared/stat-card/stat-card';
import { GeozoneForm } from './geozone-form/geozone-form';
import { NOT_AVAILABLE } from './geozones.data';
import { GeozonesStore } from './geozones.store';

@Component({
  selector:'app-geozones-page',
  imports:[PluralPipe, Skeleton, TabIndicator, GeozoneForm,RouterLink,RouterLinkActive,RouterOutlet,StatCard],
  templateUrl:'./geozones-page.html',
  styleUrl:'./geozones-page.css',
})
export class GeozonesPage{
  private readonly store=inject(GeozonesStore);
  /** False until the first geo-zone response; the subtitle and stat cards show skeletons. */
  protected readonly loaded=this.store.loaded;
  protected readonly statsLoaded=this.store.statsLoaded;
  protected readonly formOpen=signal(false);
  protected readonly editing=this.store.editing;
  protected readonly total=computed(()=>this.store.zones().length);
  protected readonly active=computed(()=>this.store.zones().filter(x=>x.active).length);
  protected readonly restricted=computed(()=>this.store.zones().filter(x=>x.type==='restricted').length);
  protected readonly inside=computed(()=>this.store.today()?.summary.vehicles_inside??NOT_AVAILABLE);
  protected readonly violations=computed(()=>this.store.today()?.summary.violations??NOT_AVAILABLE);
  constructor(){this.store.refresh();}
  protected openForm():void{this.formOpen.set(true);}
  protected closeForm():void{this.formOpen.set(false);this.editing.set(null);}
  protected saved():void{this.closeForm();this.store.refresh();}
}
