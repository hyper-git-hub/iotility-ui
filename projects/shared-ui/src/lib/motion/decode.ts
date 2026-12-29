import { DestroyRef, Directive, ElementRef, NgZone, effect, inject, input, untracked } from '@angular/core';

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghjkmnpqrstuvwxyz';
const DIGIT = '0123456789';

/** A stand-in of the same kind, so "RFID-S102" scrambles as letters-dash-letter-digits. */
function scramble(char: string): string {
  const set = /[A-Z]/.test(char) ? UPPER : /[a-z]/.test(char) ? LOWER : /\d/.test(char) ? DIGIT : null;
  return set ? set[Math.floor(Math.random() * set.length)] : char;
}

/**
 * Writes text with a "decode" reveal: characters cycle through look-alikes and lock in left to right.
 * Meant for things that are read off a tag or revealed on purpose (a badge id, a name shown after a
 * privacy switch), not for ordinary copy. The first value is written as-is unless `decodeOnInit` is
 * set; later changes decode. Punctuation and spaces never scramble, so the shape stays readable.
 * Runs outside Angular, and with reduced motion the text simply changes.
 */
@Directive({ selector: '[uiDecode]' })
export class Decode {
  readonly uiDecode = input.required<string>();
  readonly decodeDuration = input(650);
  readonly decodeOnInit = input(false);

  private readonly element: HTMLElement = inject(ElementRef).nativeElement;
  private readonly zone = inject(NgZone);
  private readonly reducedMotion =
    typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  private frame = 0;
  private first = true;

  constructor() {
    effect(() => {
      const text = this.uiDecode() ?? '';
      untracked(() => this.write(text));
    });
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(this.frame));
  }

  private write(text: string): void {
    cancelAnimationFrame(this.frame);
    const animate = !this.reducedMotion && (!this.first || this.decodeOnInit()) && this.element.textContent !== text;
    this.first = false;
    if (!animate) {
      this.element.textContent = text;
      return;
    }
    const chars = [...text];
    // Each character locks at its own moment: left to right, with a little jitter so it doesn't tick.
    const lockAt = chars.map((_, index) => (index / Math.max(1, chars.length)) * 0.75 + Math.random() * 0.25);
    const duration = this.decodeDuration();
    const start = performance.now();
    let lastSwap = 0;
    let current = chars.map(scramble);
    this.zone.runOutsideAngular(() => {
      const step = (now: number) => {
        const progress = Math.min(1, (now - start) / duration);
        // Swap the unlocked glyphs every 45 ms: every frame reads as noise, slower reads as text.
        if (now - lastSwap > 45) {
          current = chars.map((char, index) => (progress >= lockAt[index] ? char : scramble(char)));
          lastSwap = now;
        } else {
          current = current.map((glyph, index) => (progress >= lockAt[index] ? chars[index] : glyph));
        }
        this.element.textContent = progress < 1 ? current.join('') : text;
        if (progress < 1) this.frame = requestAnimationFrame(step);
      };
      this.frame = requestAnimationFrame(step);
    });
  }
}
