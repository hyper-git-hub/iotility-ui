import { Injectable, signal } from '@angular/core';

export type ToastTone = 'success' | 'info' | 'warning' | 'danger';

export interface Toast {
  readonly id: number;
  readonly tone: ToastTone;
  readonly title: string;
  readonly message?: string;
  readonly duration: number;
}

/**
 * App-wide toasts: call `toast.show()` from anywhere, `<ts-toaster />` in the layout renders them.
 * Timers pause while the stack is hovered and while the tab is hidden, so nothing vanishes unread.
 */
@Injectable({ providedIn: 'root' })
export class Toaster {
  private nextId = 1;
  readonly toasts = signal<readonly Toast[]>([]);

  show(tone: ToastTone, title: string, message?: string, duration = 4200): number {
    const toast: Toast = { id: this.nextId++, tone, title, message, duration };
    // Newest on top; keep the stack short so it never covers the work.
    this.toasts.update((list) => [toast, ...list].slice(0, 4));
    return toast.id;
  }

  success(title: string, message?: string): number {
    return this.show('success', title, message);
  }
  info(title: string, message?: string): number {
    return this.show('info', title, message);
  }
  warning(title: string, message?: string): number {
    return this.show('warning', title, message, 5200);
  }
  danger(title: string, message?: string): number {
    return this.show('danger', title, message, 6000);
  }

  dismiss(id: number): void {
    this.toasts.update((list) => list.filter((toast) => toast.id !== id));
  }
}
