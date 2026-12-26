import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

export const LIGHT_COLORS = [
  { hex: '#ffd9a0', name: 'Warm white' },
  { hex: '#dcebff', name: 'Daylight' },
  { hex: '#ffb020', name: 'Amber' },
  { hex: '#ff4d4d', name: 'Red' },
  { hex: '#ff5fc4', name: 'Pink' },
  { hex: '#9b5cff', name: 'Purple' },
  { hex: '#2f8bff', name: 'Blue' },
  { hex: '#2fd07a', name: 'Green' },
] as const;

/** "Blue" for a preset, the hex code for anything else. */
export function lightColorName(hex: string): string {
  return LIGHT_COLORS.find((color) => color.hex === hex.toLowerCase())?.name ?? hex.toUpperCase();
}

/** Colour picker for a colour-changing light: preset swatches and a custom colour. */
@Component({
  selector: 'ts-light-color',
  template: `
    <p>Colour <strong>{{ name() }}</strong></p>
    <div class="swatches" role="group" [attr.aria-label]="label()">
      @for (preset of presets; track preset.hex) {
        <button
          type="button"
          class="swatch"
          [style.background]="preset.hex"
          [title]="preset.name"
          [attr.aria-label]="preset.name"
          [attr.aria-pressed]="preset.hex === color().toLowerCase()"
          [disabled]="disabled()"
          (click)="colorChange.emit(preset.hex)"
        ></button>
      }
      <label class="swatch custom" title="Custom colour" [class.picked]="custom()" [class.disabled]="disabled()">
        <input type="color" aria-label="Custom colour" [value]="color()" [disabled]="disabled()" (change)="pick($event)" />
      </label>
    </div>
  `,
  styleUrl: './light-color.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TsLightColor {
  readonly color = input.required<string>();
  readonly label = input('Light colour');
  readonly disabled = input(false);
  readonly colorChange = output<string>();

  protected readonly presets = LIGHT_COLORS;
  protected readonly name = computed(() => lightColorName(this.color()));
  protected readonly custom = computed(() => !LIGHT_COLORS.some((preset) => preset.hex === this.color().toLowerCase()));

  protected pick(event: Event): void {
    this.colorChange.emit((event.target as HTMLInputElement).value);
  }
}
