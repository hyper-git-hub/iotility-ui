import { Skeleton, TabIndicator } from '@iotility/shared-ui';
import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { forkJoin } from 'rxjs';
import { RoutesApiService, RoutesSummary } from '../../shared/services/routes-api.service';
import { StatCard } from '../../shared/stat-card/stat-card';
import { NOT_AVAILABLE, localDate, percent } from './routes.data';
import { RouteForm } from './route-form/route-form';
@Component({selector:'app-routes-page',imports:[Skeleton,TabIndicator, RouterLink,RouterLinkActive,RouterOutlet,StatCard,RouteForm],templateUrl:'./routes-page.html',styleUrl:'./routes-page.css'})
export class RoutesPage {
  private readonly api=inject(RoutesApiService);
  private readonly destroyRef=inject(DestroyRef);
  protected readonly loaded=signal(false);
  protected readonly routeFormOpen=signal(false);
  private readonly overall=signal<RoutesSummary|null>(null);
  private readonly today=signal<RoutesSummary|null>(null);
  protected readonly total=computed(()=>this.overall()?.total_routes??0);
  protected readonly enRoute=computed(()=>this.overall()?.en_route??0);
  protected readonly scheduled=computed(()=>this.overall()?.scheduled??0);
  protected readonly completed=computed(()=>this.today()?.completed??0);
  protected readonly compliance=computed(()=>percent(this.overall()?.avg_compliance));
  protected readonly auto=computed(()=>this.overall()?.auto_dispatched??NOT_AVAILABLE);
  constructor(){
    // Reload the cards after every create, edit, dispatch or cancel.
    effect(()=>{this.api.changes();this.loadSummary();});
  }
  protected createRoute(){this.routeFormOpen.set(false);this.api.notifyChanged();}
  private loadSummary(){
    const day=localDate();
    forkJoin({overall:this.api.summary(),today:this.api.summary({startDate:day,endDate:day})}).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(({overall,today})=>{this.overall.set(overall);this.today.set(today);this.loaded.set(true);});
  }
}
