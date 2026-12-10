import { Component, ElementRef, HostListener, Injector, afterNextRender, effect, inject, input, output, untracked } from '@angular/core';

/**
 * Side sheet that slides in from the right over a dimmed page, for a record's full details while the
 * list underneath keeps its place. Escape and the backdrop close it; focus returns to what opened it.
 */
@Component({
  selector: 'app-drawer',
  templateUrl: './drawer.html',
  styleUrl: './drawer.css',
})
export class Drawer {
  readonly open = input(false);
  readonly width = input('28rem');
  readonly label = input('Details');
  readonly closed = output<void>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private returnFocus: HTMLElement | null = null;

  constructor() {
    effect(() => {
      const open = this.open();
      untracked(() => {
        if (open) {
          this.returnFocus = document.activeElement as HTMLElement | null;
          afterNextRender(
            () => this.host.nativeElement.querySelector<HTMLElement>('.drawer-panel')?.focus({ preventScroll: true }),
            { injector: this.injector },
          );
        } else if (this.returnFocus) {
          this.returnFocus.focus?.({ preventScroll: true });
          this.returnFocus = null;
        }
      });
    });
  }

  @HostListener('document:keydown.escape')
  protected escape(): void {
    if (this.open()) this.closed.emit();
  }
}
