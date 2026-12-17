import { ChangeDetectionStrategy, Component, InjectionToken, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map } from 'rxjs';

export interface Breadcrumb {
  readonly label: string;
  /** Router link; a crumb without one is a plain label (e.g. a menu group). */
  readonly link?: string | readonly unknown[] | null;
}

/**
 * How an app turns the current URL into the trail above a page title (ancestors only; the title is
 * the current crumb). Provide it once on the app's layout, so every page under it gets breadcrumbs
 * without listing them, and the same trail works standalone and inside the host.
 */
export const PAGE_TRAIL = new InjectionToken<(url: string) => readonly Breadcrumb[]>('PAGE_TRAIL');

/**
 * The header every page starts with: breadcrumb, title, subtitle and actions, then an optional
 * context row (filters, pickers, tabs) the page is scoped by.
 *
 * Slots: `[page-subtitle]` (rich subtitle, e.g. with skeletons; replaces `subtitle`),
 * `[page-actions]` (buttons, right-aligned), `[page-context]` (the row under the title).
 *
 * `variant="bar"` (default) draws it as a white band across the content area, the same in every app
 * (see page-header.css for how it reaches past a padded page); `inline` sits inside the page padding.
 */
@Component({
  selector: 'ui-page-header',
  imports: [RouterLink],
  templateUrl: './page-header.html',
  styleUrl: './page-header.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.bar]': "variant() === 'bar'" },
})
export class PageHeader {
  readonly title = input.required<string>();
  readonly subtitle = input('');
  /** Ancestors to show instead of the app's PAGE_TRAIL (null: use the trail). */
  readonly breadcrumbs = input<readonly Breadcrumb[] | null>(null);
  /** Hides the breadcrumb row. */
  readonly hideBreadcrumbs = input(false);
  readonly variant = input<'bar' | 'inline'>('bar');

  private readonly trail = inject(PAGE_TRAIL, { optional: true });
  private readonly router = inject(Router);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => this.router.url),
    ),
    { initialValue: this.router.url },
  );

  protected readonly crumbs = computed<readonly Breadcrumb[]>(() => {
    if (this.hideBreadcrumbs()) return [];
    const crumbs = this.breadcrumbs() ?? this.trail?.(this.url()) ?? [];
    // A trail that ends on the page itself (a tabbed section's own route) would repeat the title.
    const last = crumbs.at(-1);
    return last && last.label === this.title() ? crumbs.slice(0, -1) : crumbs;
  });
}
