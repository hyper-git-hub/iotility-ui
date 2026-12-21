import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';

export type WorkspacePage = '' | 'overview' | 'map' | 'floor-plan' | 'devices' | 'utilities' | 'occupancy' | 'cameras' | 'automations' | 'alerts' | 'tenants' | 'settings';

/**
 * Workspace URLs. Twinscape runs standalone (`/vertical/…`) and inside IoTility (`/twinscape/vertical/…`);
 * links follow whichever is live so deep links and cross-page hand-offs work in both.
 */
@Injectable({ providedIn: 'root' })
export class WorkspaceLinks {
  private readonly router = inject(Router);

  to(page: WorkspacePage): string {
    const prefix = this.router.url.startsWith('/twinscape') ? '/twinscape' : '';
    return `${prefix}/vertical/buildings${page ? `/${page}` : ''}`;
  }

  go(page: WorkspacePage, query?: Record<string, string | null>): void {
    void this.router.navigate([this.to(page)], { queryParams: query ?? {} });
  }
}
