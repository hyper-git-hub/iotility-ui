import { Component, InjectionToken, computed, inject, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { CountUp } from '../motion/count-up';
import { Odometer } from '../motion/odometer';
import { Skeleton } from '../skeleton/skeleton';
import { SpotlightBorder } from '../spotlight-border/spotlight-border';

/**
 * Whether stat cards under this injector roll their figures like an odometer (`ui-odometer`) instead
 * of counting up. An app or layout opts its pages in with one provider; a card's `odometer` input
 * still wins.
 */
export const STAT_CARD_ODOMETER = new InjectionToken<boolean>('STAT_CARD_ODOMETER', { factory: () => false });

export type StatCardTone = 'brand' | 'info' | 'success' | 'warning' | 'danger' | 'priority' | 'neutral';

/**
 * The metric card every app uses: small uppercase label, tone-tinted icon chip, bold value that
 * counts to its new value, with an optional unit, sub line, live marker and link. The icon is either
 * an SVG URL (`icon`, drawn as a mask so it takes the tone colour) or a projected
 * `<svg stat-card-icon>`. On hover a tone-coloured glow follows the cursor along the border.
 *
 * Colour carries meaning: use a tone for a status, severity or performance level, and `neutral`
 * for plain counts and totals. A card whose value is 0 drops to neutral, since a red "0 alerts"
 * would ask for attention it doesn't need. With `link` set the whole card opens that page.
 */
@Component({
  selector: 'ui-stat-card',
  imports: [CountUp, Odometer, Skeleton, SpotlightBorder, RouterLink, NgTemplateOutlet],
  templateUrl: './stat-card.html',
  styleUrl: './stat-card.css',
})
export class StatCard {
  readonly label = input.required<string>();
  /** Roll each digit into place (odometer) rather than counting up; defaults to STAT_CARD_ODOMETER. */
  readonly odometer = input(inject(STAT_CARD_ODOMETER));
  readonly value = input.required<string | number>();
  readonly tone = input<StatCardTone>('brand');
  /** Unit shown after the value, e.g. "km", "km/h", "total". */
  readonly suffix = input('');
  /** Line under the value. */
  readonly sub = input('');
  /** Adds a pulsing live dot after the label. */
  readonly live = input(false);
  /** Image icon; when empty, a projected `[stat-card-icon]` element is used instead. */
  readonly icon = input('');
  readonly compact = input(false);
  readonly showIcon = input(true);
  /** Custom tone colour (any CSS colour), overriding `tone`. */
  readonly accent = input('');
  /** Swaps only the value for a skeleton, keeping the icon, label and card chrome. */
  readonly loading = input(false);
  /** Skeleton width while loading. */
  readonly skeletonWidth = input('');
  /** Router link; the card becomes a link when set. */
  readonly link = input<string | readonly unknown[] | null>(null);
  readonly query = input<Record<string, string> | null>(null);

  /** A loaded value of exactly zero (0, "0", "0.0"); text values like "Off" or "—" don't count. */
  protected readonly isZero = computed(() => {
    const value = this.value();
    if (this.loading() || value === '' || value === null || value === undefined) return false;
    return Number(value) === 0;
  });
}
