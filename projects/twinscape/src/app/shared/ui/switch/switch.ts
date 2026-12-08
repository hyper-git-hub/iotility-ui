import { Component, input, model } from '@angular/core';

/** On/off switch (role="switch"). The thumb travels on a small overshoot so a flip feels physical. */
@Component({
  selector: 'ts-switch',
  template: `
    <button
      type="button"
      role="switch"
      class="ts-switch"
      data-no-press
      [class.small]="size() === 'sm'"
      [attr.aria-checked]="checked()"
      [attr.aria-label]="label() || null"
      [disabled]="disabled()"
      (click)="toggle($event)"
    >
      <span class="ts-switch-thumb"></span>
    </button>
  `,
  styleUrl: './switch.css',
})
export class TsSwitch {
  readonly checked = model(false);
  readonly disabled = input(false);
  readonly label = input('');
  readonly size = input<'md' | 'sm'>('md');

  protected toggle(event: MouseEvent): void {
    event.stopPropagation();
    this.checked.set(!this.checked());
  }
}
