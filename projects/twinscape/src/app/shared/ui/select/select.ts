import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Dropdown, type DropdownOption } from '@iotility/shared-ui';

export interface SelectOption {
  id: string;
  label: string;
  /** Muted second line, e.g. the group an option belongs to. */
  description?: string;
}

/** Form select built on the shared IoTility dropdown, so every Twinscape form picks values the same way. */
@Component({
  selector: 'ts-select',
  imports: [Dropdown],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ts-select' },
  styles: `
    :host { display: block; min-width: 0; }
    .ts-select-trigger { display: flex; width: 100%; align-items: center; text-align: left; }
    .ts-select-trigger > span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ts-select-trigger.invalid { border-color: var(--color-danger); }
    .ts-select-trigger:disabled { cursor: not-allowed; opacity: 0.6; }
    .placeholder { color: var(--color-muted); }
  `,
  template: `
    @if (disabled()) {
      <!-- The dropdown has no disabled state, so a locked field is a plain inert trigger. -->
      <button type="button" class="ui-control ui-select ts-select-trigger" disabled [attr.aria-label]="ariaLabel() || null">
        <span [class.placeholder]="!label()">{{ label() || placeholder() }}</span>
      </button>
    } @else {
      <shared-dropdown
        mode="single"
        align="left"
        [options]="dropdownOptions()"
        [selected]="value() ? [value()] : []"
        [searchable]="searchable()"
        [matchTriggerWidth]="true"
        [showOptionIcons]="false"
        (optionSelected)="valueChange.emit($event.id)"
      >
        <button
          dropdown-trigger
          type="button"
          class="ui-control ts-select-trigger"
          [class.invalid]="invalid()"
          [attr.aria-invalid]="invalid() || null"
          [attr.aria-label]="ariaLabel() || null"
        >
          <span [class.placeholder]="!label()">{{ label() || placeholder() }}</span>
        </button>
      </shared-dropdown>
    }
  `,
})
export class TsSelect {
  readonly options = input.required<readonly SelectOption[]>();
  readonly value = input<string>('');
  readonly placeholder = input('Choose…');
  readonly searchable = input(false);
  readonly invalid = input(false);
  readonly disabled = input(false);
  readonly ariaLabel = input('');
  readonly valueChange = output<string>();

  protected readonly dropdownOptions = computed<DropdownOption[]>(() => this.options().map((o) => ({ ...o })));
  protected readonly label = computed(() => this.options().find((o) => o.id === this.value())?.label ?? '');
}
