import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { SmartBuildingStore } from './sb-store';
import { WorkspaceScope, followScopeInUrl, urlPrefix } from '../../../shared/workspace/workspace-scope';

/** A page inside one building; '' is the building's summary, where the portfolio lands. */
export type WorkspacePage = '' | 'overview' | 'map' | 'floor-plan' | 'devices' | 'utilities' | 'occupancy' | 'cameras' | 'automations' | 'alerts' | 'tenants' | 'settings';

const PAGES: ReadonlySet<string> = new Set<WorkspacePage>(['overview', 'map', 'floor-plan', 'devices', 'utilities', 'occupancy', 'cameras', 'automations', 'alerts', 'tenants', 'settings']);

/**
 * Workspace URLs: `vertical/buildings/<building>/<page>`, standalone or inside IoTility
 * (`/twinscape/vertical/…`), so deep links and cross-page hand-offs work in both.
 */
@Injectable({ providedIn: 'root' })
export class WorkspaceLinks {
  private readonly router = inject(Router);
  private readonly store = inject(SmartBuildingStore);

  readonly scope: WorkspaceScope = {
    vertical: 'buildings',
    current: this.store.buildingSlug,
    pages: PAGES,
    has: (id) => this.store.sites().some((site) => site.slug === id),
    select: (id) => this.store.setBuilding(id),
  };

  constructor() {
    followScopeInUrl(this.scope);
  }

  /** The Buildings portfolio, where a building is picked. */
  portfolio(): string {
    return `${urlPrefix(this.router.url)}/vertical/buildings`;
  }

  /** A page of the current building. */
  to(page: WorkspacePage): string {
    return this.at(this.store.buildingSlug(), page);
  }

  /** A page of a given building; going there selects it. */
  at(slug: string, page: WorkspacePage): string {
    return `${this.portfolio()}/${slug}${page ? `/${page}` : ''}`;
  }

  go(page: WorkspacePage, query?: Record<string, string | null>): void {
    void this.router.navigate([this.to(page)], { queryParams: query ?? {} });
  }
}
