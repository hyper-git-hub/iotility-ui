import { Signal, effect, inject, untracked } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

/**
 * A vertical workspace is scoped to one building (or facility), picked on the portfolio and carried in
 * the URL as `vertical/<vertical>/<id>/<page>`, so the browser's back and forward buttons step through
 * buildings as well as pages.
 */
export interface WorkspaceScope {
  /** The URL segment after `vertical/`, e.g. `buildings`. */
  readonly vertical: string;
  /** The building the store has selected. */
  readonly current: Signal<string>;
  /** Page names from before the building was in the URL (`vertical/buildings/map`), redirected into it. */
  readonly pages: ReadonlySet<string>;
  has(id: string): boolean;
  select(id: string): void;
}

/** Twinscape runs standalone (`/vertical/…`) and inside IoTility (`/twinscape/vertical/…`). */
export function urlPrefix(url: string): string {
  return url.startsWith('/twinscape') ? '/twinscape' : '';
}

/**
 * Guards `vertical/<vertical>/:site`: a known id selects it in the store (on every visit, so back and
 * forward re-select it); an old page-only URL gains the current building; anything else goes back
 * to the portfolio.
 */
export function workspaceScopeGuard(scopeOf: () => WorkspaceScope): CanActivateFn {
  return (route, state) => {
    const scope = scopeOf();
    const router = inject(Router);
    const id = route.paramMap.get('site') ?? '';
    if (scope.has(id)) {
      scope.select(id);
      return true;
    }
    const base = `/vertical/${scope.vertical}`;
    if (scope.pages.has(id)) return router.parseUrl(state.url.replace(`${base}/${id}`, `${base}/${scope.current()}/${id}`));
    return router.parseUrl(`${urlPrefix(state.url)}${base}`);
  };
}

/**
 * The other direction: when a page changes the building itself (a campus's building picker, a click on
 * the campus map), move the URL to it as a new history entry. Query parameters belong to the old
 * building, so they are dropped. Runs in an injection context.
 */
export function followScopeInUrl(scope: WorkspaceScope): void {
  const router = inject(Router);
  const pattern = new RegExp(`^(.*/vertical/${scope.vertical}/)([^/?#]+)([^?#]*)`);
  effect(() => {
    const id = scope.current();
    untracked(() => {
      // A navigation in flight (back, forward, a link) is what changed the store: the URL is already right.
      if (router.getCurrentNavigation()) return;
      const match = pattern.exec(router.url);
      if (!match || match[2] === id || !scope.has(match[2])) return;
      void router.navigateByUrl(`${match[1]}${id}${match[3]}`);
    });
  });
}
