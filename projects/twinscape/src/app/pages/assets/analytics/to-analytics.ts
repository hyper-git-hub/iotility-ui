import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

export type AnalyticsTab = 'overview' | 'reports';

/**
 * The old Dashboard and Reports URLs, kept for bookmarks: they land on the matching Analytics tab with
 * their query (an open `?report=`) intact. A guard rather than `redirectTo`, because a redirect that
 * adds a query parameter drops the ones the link already had. Kept apart from the page so the routes
 * file can use it without loading Analytics up front.
 */
export function toAnalytics(tab: AnalyticsTab): CanActivateFn {
  return (route, state) => {
    const path = state.url.split(/[?#]/)[0].replace(/\/[^/]+$/, '/analytics');
    return inject(Router).createUrlTree([path], { queryParams: { ...route.queryParams, tab: tab === 'reports' ? 'reports' : null } });
  };
}
