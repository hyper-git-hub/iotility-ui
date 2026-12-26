import { TsIcon } from '../../shared/ui/icon';
import { DOCUMENT } from '@angular/common';
import { Component, computed, Inject, inject, input, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { Logo, TabIndicator, Tooltip } from '@iotility/shared-ui';
import { VerticalNavItem, navFor } from './menu.config';
import { SmartBuildingStore } from '../../pages/buildings/workspace/sb-store';
import { AssetStore } from '../../pages/assets/workspace/at-store';

interface HostDialogRequest {
  handled: boolean;
  config: {
    type: 'question';
    title: string;
    message: string;
    confirmText: string;
    cancelText: string;
  };
  respond: (confirmed: boolean) => void;
}

/**
 * The sidebar a vertical workspace runs with: its own brand subtitle, sections scoped to that
 * vertical and a footer (back to the portfolio, back to IoTility). The shell rail stays on the home page.
 */
@Component({
  selector: 'app-vertical-sidebar',
  imports: [Logo, TabIndicator, Tooltip, RouterLink, RouterLinkActive, TsIcon],
  templateUrl: './vertical-sidebar.html',
  styleUrl: './vertical-sidebar.css',
})
export class VerticalSidebar {
  private static readonly COLLAPSED_KEY = 'twinscape:vertical-sidebar-collapsed';

  readonly verticalId = input.required<string>();

  private readonly assets = inject(AssetStore);
  protected readonly nav = computed(() => navFor(this.verticalId()));
  /** Sections with only the items the selected facility uses; a section left empty is dropped. */
  protected readonly sections = computed(() => {
    const kind = this.assets.kind();
    return this.nav()
      .sections.map((section) => ({ ...section, items: section.items.filter((item) => !item.facility || item.facility === kind) }))
      .filter((section) => section.items.length > 0);
  });
  /** Read by the layout to keep the sidebar slot's width in step with the collapse. */
  readonly collapsed = signal(VerticalSidebar.restoreCollapsed());
  private readonly store = inject(SmartBuildingStore);

  constructor(
    @Inject(DOCUMENT) private readonly document: Document,
    private readonly router: Router,
  ) {}

  /** Live count for items that carry one (open alerts). */
  protected badgeFor(item: VerticalNavItem): number | null {
    if (item.badge === 'alerts') return this.store.summary().alerts || null;
    if (item.badge === 'asset-alerts') return this.assets.summary().alerts || null;
    return null;
  }

  protected toggleCollapsed(): void {
    this.collapsed.update((value) => !value);
    try {
      localStorage.setItem(VerticalSidebar.COLLAPSED_KEY, this.collapsed() ? '1' : '0');
    } catch {
      /* ignore storage errors */
    }
  }

  private static restoreCollapsed(): boolean {
    try {
      return localStorage.getItem(VerticalSidebar.COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  }

  /** The "All …" row returns to the vertical's portfolio, where a building or facility is picked. */
  protected goToPortfolio(): void {
    void this.router.navigateByUrl(this.routeFor(this.nav().switcherRoute ?? '/home'));
  }

  protected async back(): Promise<void> {
    const nav = this.nav();
    // A vertical that has no IoTility exit yet (cities) stays inside the remote's chooser.
    if (nav.backLabel === 'Back to Twinscape') {
      await this.router.navigateByUrl(this.routeFor('/home'));
      return;
    }
    const config: HostDialogRequest['config'] = {
      type: 'question',
      title: 'Return to IoTility?',
      message: 'Are you sure you want to leave Twinscape and return to IoTility?',
      confirmText: 'Back to IoTility',
      cancelText: 'Stay in Twinscape',
    };
    const view = this.document.defaultView;
    if (!view) return;
    const confirmed = await new Promise<boolean>((resolve) => {
      const detail: HostDialogRequest = { handled: false, config, respond: resolve };
      view.dispatchEvent(new CustomEvent('iotility:feedback-dialog', { detail }));
      if (!detail.handled) resolve(view.confirm(config.message));
    });
    if (confirmed) await this.router.navigateByUrl('/home');
  }

  /**
   * Twinscape runs standalone and federated under /twinscape; the prefix follows whichever is live.
   * `{site}` is the building (or facility) the workspace is open on.
   */
  protected routeFor(route: string): string {
    const site = this.verticalId() === 'assets' ? this.assets.facilityId() : this.store.buildingSlug();
    const path = route.replace('{site}', site);
    return this.router.url.startsWith('/twinscape') ? `/twinscape${path}` : path;
  }

  /** Sliding hover highlight: one pill glides to whichever row the pointer is over. */
  protected highlightNav(event: PointerEvent): void {
    const nav = event.currentTarget as HTMLElement;
    const pill = nav.querySelector<HTMLElement>('.nav-hover');
    const item = (event.target as HTMLElement).closest<HTMLElement>('.nav-item');
    if (!pill || !item || !nav.contains(item)) return;
    // The active row has its own sliding pill; don't stack a second one on it.
    if (item.classList.contains('active')) {
      pill.style.opacity = '0';
      return;
    }
    const navBox = nav.getBoundingClientRect();
    const box = item.getBoundingClientRect();
    const firstShow = !pill.classList.contains('ready') || pill.style.opacity !== '1';
    if (firstShow) pill.classList.remove('ready');
    pill.style.transform = `translate(${box.left - navBox.left + nav.scrollLeft}px, ${box.top - navBox.top + nav.scrollTop}px)`;
    pill.style.width = `${box.width}px`;
    pill.style.height = `${box.height}px`;
    if (firstShow) {
      void pill.offsetWidth;
      pill.classList.add('ready');
    }
    pill.style.opacity = '1';
  }

  protected clearNavHighlight(event: PointerEvent): void {
    const pill = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('.nav-hover');
    if (pill) pill.style.opacity = '0';
  }
}
