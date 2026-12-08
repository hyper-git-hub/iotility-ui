import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { StatTone, StatTile, StatTrend } from '../../buildings.data';

interface ToneClasses {
  /** Card surface: tinted background + matching border (both themes). */
  readonly card: string;
  /** Solid icon box (portfolio form). */
  readonly box: string;
  /** Plain glyph colour (stacked form). */
  readonly glyph: string;
  /** Value colour (portfolio form only; stacked values stay ink). */
  readonly value: string;
}

const TONES: Record<StatTone, ToneClasses> = {
  purple: {
    card: 'border-purple-100 bg-purple-50 dark:border-purple-900/40 dark:bg-purple-950/30',
    box: 'bg-purple-500',
    glyph: 'text-purple-600 dark:text-purple-400',
    value: 'text-purple-600 dark:text-purple-400',
  },
  blue: {
    card: 'border-blue-100 bg-blue-50 dark:border-blue-900/40 dark:bg-blue-950/30',
    box: 'bg-blue-500',
    glyph: 'text-blue-600 dark:text-blue-400',
    value: 'text-blue-600 dark:text-blue-400',
  },
  emerald: {
    card: 'border-emerald-100 bg-emerald-50 dark:border-emerald-900/40 dark:bg-emerald-950/30',
    box: 'bg-emerald-500',
    glyph: 'text-emerald-600 dark:text-emerald-400',
    value: 'text-emerald-600 dark:text-emerald-400',
  },
  red: {
    card: 'border-red-100 bg-red-50 dark:border-red-900/40 dark:bg-red-950/30',
    box: 'bg-red-500',
    glyph: 'text-red-600 dark:text-red-400',
    value: 'text-red-600 dark:text-red-400',
  },
  amber: {
    card: 'border-amber-100 bg-amber-50 dark:border-amber-900/40 dark:bg-amber-950/30',
    box: 'bg-amber-500',
    glyph: 'text-amber-600 dark:text-amber-400',
    value: 'text-amber-600 dark:text-amber-400',
  },
};

const TREND_TONES: Record<'danger' | 'success', string> = {
  danger: 'text-red-500',
  success: 'text-emerald-500',
};

const TREND_ICONS: Record<'up' | 'down', string> = {
  up: 'M16 7h6v6M22 7l-8.5 8.5-5-5L2 17',
  down: 'M16 17h6v-6M22 17l-8.5-8.5-5 5L2 7',
};

/**
 * One bordered stat tile. `inline` is the portfolio row (solid icon box left, tinted value);
 * `stacked` is the details metric (plain glyph + trend on top, ink value below).
 */
@Component({
  selector: 'app-stat-tile',
  host: { class: 'block min-w-0' },
  templateUrl: './stat-tile.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatTileComponent {
  readonly tile = input.required<StatTile>();
  readonly appearance = input<'inline' | 'stacked'>('inline');

  protected readonly tone = computed(() => TONES[this.tile().tone]);
  protected readonly trend = computed(() => this.tile().trend);
  protected trendTone(tone: NonNullable<StatTrend['tone']>): string {
    return TREND_TONES[tone];
  }
  protected trendIcon(direction: StatTrend['direction']): string {
    return TREND_ICONS[direction];
  }
}
