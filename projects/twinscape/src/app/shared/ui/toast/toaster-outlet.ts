import { Component, inject } from '@angular/core';
import { Toast, Toaster } from './toaster';

/**
 * Renders the toast stack (bottom-right; bottom-centre on phones). Each toast's countdown is a CSS
 * animation on its progress line, so hovering the stack pauses every timer at once and the toast
 * leaves when its line runs out.
 */
@Component({
  selector: 'ts-toaster',
  templateUrl: './toaster-outlet.html',
  styleUrl: './toaster-outlet.css',
})
export class ToasterOutlet {
  protected readonly toaster = inject(Toaster);

  protected expire(toast: Toast, event: AnimationEvent): void {
    if (event.animationName.includes('toast-countdown')) this.toaster.dismiss(toast.id);
  }
}
