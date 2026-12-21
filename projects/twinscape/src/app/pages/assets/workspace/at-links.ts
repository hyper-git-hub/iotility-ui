import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';

export type AssetPage = '' | 'map' | 'registry' | 'custody' | 'maintenance' | 'disposals' | 'alerts' | 'zones' | 'people' | 'clients' | 'reports' | 'infrastructure' | 'settings';

/** Indoor Asset Tracker URLs, standalone (`/vertical/assets`) or inside IoTility (`/twinscape/vertical/assets`). */
@Injectable({ providedIn: 'root' })
export class AssetLinks {
  private readonly router = inject(Router);

  to(page: AssetPage): string {
    const prefix = this.router.url.startsWith('/twinscape') ? '/twinscape' : '';
    return `${prefix}/vertical/assets${page ? `/${page}` : ''}`;
  }

  go(page: AssetPage, query?: Record<string, string | null>): void {
    void this.router.navigate([this.to(page)], { queryParams: query ?? {} });
  }
}
