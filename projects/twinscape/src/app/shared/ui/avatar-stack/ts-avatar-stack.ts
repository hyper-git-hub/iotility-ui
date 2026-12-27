import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { Tooltip } from '@iotility/shared-ui';
import { TsIcon } from '../icon';

/** One face in the stack. `anonymous` draws a person glyph instead of initials (privacy). */
export interface StackPerson {
  readonly id: string;
  readonly label: string;
  readonly anonymous?: boolean;
}

/** Calm tints, picked by id so a person keeps their colour everywhere. Never red: red means alarm. */
const TONES = ['var(--color-brand-500)', 'var(--color-info)', 'var(--color-success)', '#0d9488', '#64748b', 'var(--color-warning)'];

function initials(label: string): string {
  const words = label.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? '') + (words[1]?.[0] ?? '')).toUpperCase() || '?';
}

function tone(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return TONES[Math.abs(hash) % TONES.length];
}

/**
 * Overlapping avatars for "who is here" or "who gets told", that fan out when pointed at, focused
 * or tapped, so each face can be read (with its name in a tooltip) and picked. Collapsed it costs
 * the width of a couple of avatars; anything past `max` folds into a "+N" chip.
 */
@Component({
  selector: 'ts-avatar-stack',
  imports: [Tooltip, TsIcon],
  template: `
    <div class="stack" [class.open]="open()" role="list" [attr.aria-label]="label()">
      @for (person of shown(); track person.id; let i = $index) {
        <button
          type="button"
          role="listitem"
          class="face"
          [style.--i]="i"
          [style.--tone]="toneOf(person)"
          [tooltip]="person.label"
          [attr.aria-label]="person.label"
          (pointerdown)="tapStart($event)"
          (click)="pick(person)"
          (focus)="open.set(true)"
          (blur)="open.set(false)"
        >
          @if (person.anonymous) {
            <ts-icon name="user" />
          } @else {
            {{ initialsOf(person) }}
          }
        </button>
      }
      @if (extra()) {
        <span class="face more" role="listitem" [style.--i]="shown().length" [attr.aria-label]="extra() + ' more'">+{{ extra() }}</span>
      }
    </div>
  `,
  styles: `
    :host { display: inline-flex; }
    .stack { display: inline-flex; align-items: center; padding-block: 2px; }
    .face {
      display: grid; place-items: center; flex: none;
      width: var(--avatar-size, 1.75rem); height: var(--avatar-size, 1.75rem);
      border-radius: 9999px;
      font-size: 10.5px; font-weight: 700; letter-spacing: 0.02em;
      color: var(--tone);
      background: color-mix(in srgb, var(--tone) 14%, #fff);
      box-shadow: 0 0 0 2px #fff;
      position: relative; z-index: calc(20 - var(--i));
      transition:
        margin-inline-start 420ms var(--ease-spring) calc(var(--i) * 22ms),
        translate 200ms var(--ease-out),
        box-shadow 200ms var(--ease-out);
    }
    :host-context(.dark) .face {
      background: color-mix(in srgb, var(--tone) 24%, var(--color-dark-surface));
      box-shadow: 0 0 0 2px var(--color-dark-surface);
      color: color-mix(in srgb, var(--tone) 70%, #fff);
    }
    .face ts-icon { font-size: 0.85rem; }
    /* Overlap by a quarter: enough to read as a group, never over the initials. */
    .face + .face { margin-inline-start: calc(var(--avatar-size, 1.75rem) * -0.26); }
    .more { --tone: #64748b; font-size: 10px; }
    /* Fanned out: each face steps clear of the next, left to right. */
    .stack.open .face + .face { margin-inline-start: 0.25rem; }
    .face:focus-visible { outline: 2px solid var(--color-brand-500); outline-offset: 2px; }
    @media (hover: hover) and (pointer: fine) {
      .stack:hover .face + .face { margin-inline-start: 0.25rem; }
      .stack:hover .face:hover { translate: 0 -2px; box-shadow: 0 0 0 2px #fff, 0 6px 14px -6px color-mix(in srgb, var(--tone) 70%, transparent); }
    }
    @media (pointer: coarse) {
      .face { --avatar-size: 2rem; }
    }
    @media (prefers-reduced-motion: reduce) {
      .face { transition: none; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TsAvatarStack {
  readonly people = input.required<readonly StackPerson[]>();
  readonly max = input(5);
  /** Read out for the whole stack, e.g. "People in Packing". */
  readonly label = input('People');
  readonly picked = output<StackPerson>();

  protected readonly open = signal(false);
  protected readonly shown = computed(() => this.people().slice(0, this.max()));
  protected readonly extra = computed(() => Math.max(0, this.people().length - this.max()));

  protected initialsOf(person: StackPerson): string {
    return initials(person.label);
  }

  protected toneOf(person: StackPerson): string {
    return tone(person.id);
  }

  /** Whether the stack was already fanned out when this tap began (focus opens it mid-tap). */
  private tapOnOpen = true;

  protected tapStart(event: PointerEvent): void {
    this.tapOnOpen = event.pointerType !== 'touch' || this.open();
  }

  /** On touch the first tap fans the stack out; the next picks a face. Mouse and keys pick at once. */
  protected pick(person: StackPerson): void {
    if (!this.tapOnOpen) {
      this.tapOnOpen = true;
      this.open.set(true);
      return;
    }
    this.picked.emit(person);
  }
}
