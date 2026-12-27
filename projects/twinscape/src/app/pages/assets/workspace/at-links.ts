import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AssetStore } from './at-store';
import { WorkspaceScope, followScopeInUrl, urlPrefix } from '../../../shared/workspace/workspace-scope';

/** A page inside one facility; '' is the facility's summary, where the portfolio lands. */
export type AssetPage = '' | 'analytics' | 'dashboard' | 'playback' | 'overview' | 'map' | 'registry' | 'custody' | 'maintenance' | 'disposals' | 'alerts' | 'zones' | 'compliance' | 'people' | 'reports' | 'infrastructure' | 'settings';

const PAGES: ReadonlySet<string> = new Set<AssetPage>(['analytics', 'dashboard', 'playback', 'overview', 'map', 'registry', 'custody', 'maintenance', 'disposals', 'alerts', 'zones', 'compliance', 'people', 'reports', 'infrastructure', 'settings']);

/** Indoor Asset Tracker URLs: `vertical/assets/<facility>/<page>`, standalone or inside IoTility (`/twinscape/…`). */
@Injectable({ providedIn: 'root' })
export class AssetLinks {
  private readonly router = inject(Router);
  private readonly store = inject(AssetStore);

  readonly scope: WorkspaceScope = {
    vertical: 'assets',
    current: this.store.facilityId,
    pages: PAGES,
    has: (id) => this.store.facilities().some((facility) => facility.id === id),
    select: (id) => this.store.setFacility(id),
  };

  constructor() {
    followScopeInUrl(this.scope);
  }

  /** The facilities portfolio, where a facility is picked. */
  portfolio(): string {
    return `${urlPrefix(this.router.url)}/vertical/assets`;
  }

  /** A page of the current facility. */
  to(page: AssetPage): string {
    return this.at(this.store.facilityId(), page);
  }

  /** A page of a given facility; going there selects it. */
  at(id: string, page: AssetPage): string {
    return `${this.portfolio()}/${id}${page ? `/${page}` : ''}`;
  }

  go(page: AssetPage, query?: Record<string, string | null>): void {
    void this.router.navigate([this.to(page)], { queryParams: query ?? {} });
  }
}
