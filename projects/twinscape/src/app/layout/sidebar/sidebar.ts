import { DOCUMENT } from '@angular/common';
import { Component, Inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { Logo, TabIndicator, Tooltip } from '@iotility/shared-ui';
import { MenuGroup, SIDEBAR_MENU } from './menu.config';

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

@Component({
  selector: 'app-twinscape-sidebar',
  imports: [RouterLink, RouterLinkActive, Logo, TabIndicator, Tooltip],
  templateUrl: './sidebar.html',
  styleUrl: './sidebar.css',
})
export class Sidebar {
  private static readonly COLLAPSED_KEY = 'twinscape:sidebar-collapsed';

  protected readonly menu: MenuGroup[] = SIDEBAR_MENU;
  /** Read by the layout to keep the sidebar slot's width in step with the collapse. */
  readonly collapsed = signal(Sidebar.restoreCollapsed());

  constructor(
    @Inject(DOCUMENT) private readonly document: Document,
    private readonly router: Router,
  ) {}

  /** Twinscape runs standalone on its own origin and federated under /twinscape; the prefix follows whichever is live. */
  protected routeFor(route: string): string {
    return this.router.url.startsWith('/twinscape') ? `/twinscape${route}` : route;
  }

  protected toggleCollapsed(): void {
    this.collapsed.update((value) => !value);
    try {
      localStorage.setItem(Sidebar.COLLAPSED_KEY, this.collapsed() ? '1' : '0');
    } catch {
      /* ignore storage errors */
    }
  }

  private static restoreCollapsed(): boolean {
    try {
      return localStorage.getItem(Sidebar.COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  }

  /** Sliding hover highlight: one pill glides to whichever item the pointer is over. */
  protected highlightNav(event: PointerEvent): void {
    const nav = event.currentTarget as HTMLElement;
    const pill = nav.querySelector<HTMLElement>('.nav-hover');
    const item = (event.target as HTMLElement).closest<HTMLElement>('a');
    if (!pill || !item || !nav.contains(item)) return;
    // The active item has its own sliding pill; don't stack a second one on it.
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

  protected async confirmReturnToIotility(): Promise<void> {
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
}
