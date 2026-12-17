import { Component, input, model } from '@angular/core';

/** On/off switch (role="switch"). The thumb travels on a small overshoot so a flip feels physical. */
@Component({
  selector: 'ui-switch',
  template: `
    <button
      type="button"
      role="switch"
      class="ui-switch"
      data-no-press
      [class.small]="size() === 'sm'"
      [attr.aria-checked]="checked()"
      [attr.aria-label]="label() || null"
      [disabled]="disabled()"
      (click)="toggle($event)"
    >
      <span class="ui-switch-thumb"></span>
    </button>
  `,
  styleUrl: './switch.css',
})
export class Switch {
  readonly checked = model(false);
  readonly disabled = input(false);
  readonly label = input('');
  readonly size = input<'md' | 'sm'>('md');

  protected toggle(event: MouseEvent): void {
    event.stopPropagation();
    this.checked.set(!this.checked());
  }
}
