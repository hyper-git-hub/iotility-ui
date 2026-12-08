import { Component, computed, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { CountUp, Skeleton, SpotlightBorder } from '@iotility/shared-ui';

export type StatCardTone = 'brand' | 'info' | 'success' | 'warning' | 'danger' | 'priority' | 'neutral';

/**
 * FleetPoint's metric card, shared look across the portal: uppercase label, tone-tinted icon chip,
 * bold value that counts to its new value. Twinscape adds a sub line, a live marker and an optional
 * link — a summary card opens its filtered page, as the design document asks.
 */
@Component({
  selector: 'ts-stat-card',
  imports: [CountUp, Skeleton, SpotlightBorder, RouterLink, NgTemplateOutlet],
  templateUrl: './stat-card.html',
  styleUrl: './stat-card.css',
})
export class TsStatCard {
  readonly label = input.required<string>();
  readonly value = input.required<string | number>();
  readonly tone = input<StatCardTone>('brand');
  readonly suffix = input('');
  readonly sub = input('');
  readonly live = input(false);
  readonly loading = input(false);
  /** Accent colour overriding the tone (utility colours). */
  readonly accent = input('');
  /** Router link; the card becomes a link when set. */
  readonly link = input<string | readonly unknown[] | null>(null);
  readonly query = input<Record<string, string> | null>(null);

  protected readonly isZero = computed(() => {
    const value = this.value();
    if (this.loading() || value === '' || value === null || value === undefined) return false;
    return Number(value) === 0;
  });
}
