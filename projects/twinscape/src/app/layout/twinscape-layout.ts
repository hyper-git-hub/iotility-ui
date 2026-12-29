import { Component, ElementRef, HostListener, Injector, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { TwinscapeHeader } from './header/twinscape-header';
import { VerticalSidebar } from './vertical-sidebar/vertical-sidebar';
import { STAT_CARD_ODOMETER, ToasterOutlet } from '@iotility/shared-ui';

/** Must match the sidebar's own width transition (--sidebar-motion in sidebar.css). */
const SIDEBAR_MOTION_MS = 260;
const SIDEBAR_EASING = 'cubic-bezier(0.23, 1, 0.32, 1)';

@Component({
  selector: 'app-twinscape-layout',
  imports: [RouterOutlet, TwinscapeHeader, VerticalSidebar, ToasterOutlet],
  // Every Twinscape figure rolls into place like an odometer (routed pages inherit this provider).
  providers: [{ provide: STAT_CARD_ODOMETER, useValue: true }],
  templateUrl: './twinscape-layout.html',
  styleUrl: './twinscape-layout.css',
})
export class TwinscapeLayout {
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly workspaceSidebar = viewChild(VerticalSidebar);
  private readonly content = viewChild<ElementRef<HTMLElement>>('content');
  protected readonly sidebarOpen = signal(false);
  protected readonly sidebarCollapsed = computed(() => this.workspaceSidebar()?.collapsed() ?? false);
  /** Only a vertical workspace has a rail; the chooser page's navigation is its cards. */
  protected readonly verticalId = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map(() => this.readVerticalId()),
    ),
    { initialValue: this.readVerticalId() },
  );
  private slide?: Animation;

  constructor() {
    /*
     * Collapse/expand without re-laying out the page on every frame: the sidebar's slot snaps to its
     * final width (one reflow) while the sidebar animates its own width over the content, and the
     * content column slides from its old position to the new one with a transform.
     */
    let first = true;
    effect(() => {
      this.sidebarCollapsed();
      if (first) {
        first = false;
        return;
      }
      // Component effects run before the template updates, so this is still the old position.
      const before = untracked(() => this.content()?.nativeElement.getBoundingClientRect().left);
      untracked(() => afterNextRender(() => this.slideContent(before), { injector: this.injector }));
    });
  }

  protected openSidebar(): void {
    this.sidebarOpen.set(true);
  }
  protected closeSidebar(): void {
    this.sidebarOpen.set(false);
  }
  @HostListener('document:keydown.escape') protected escape(): void {
    this.closeSidebar();
  }

  /** The vertical whose workspace is open; null on pages without a rail (the chooser, a portfolio). */
  private readVerticalId(): string | null {
    let route = this.router.routerState.snapshot.root;
    while (route.firstChild) route = route.firstChild;
    if (route.data['bare']) return null;
    // `/twinscape/vertical/buildings` (federated) and `/vertical/buildings` (standalone) both match.
    return /\/vertical\/([^/?]+)/.exec(this.router.url)?.[1] ?? null;
  }

  private slideContent(before: number | undefined): void {
    const content = this.content()?.nativeElement;
    if (!content || before === undefined) return;
    this.slide?.cancel();
    const shift = before - content.getBoundingClientRect().left;
    const desktop = !matchMedia('(max-width: 767px)').matches;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!shift || !desktop || reduced) return;
    // Expanding narrows the content; fill the strip it leaves on the right while it slides back.
    content.style.setProperty('--slide-gap', `${Math.max(0, -shift)}px`);
    content.classList.add('sliding');
    this.slide = content.animate(
      [{ transform: `translateX(${shift}px)` }, { transform: 'translateX(0)' }],
      { duration: SIDEBAR_MOTION_MS, easing: SIDEBAR_EASING },
    );
    this.slide.finished
      .catch(() => undefined)
      .finally(() => content.classList.remove('sliding'));
  }
}
