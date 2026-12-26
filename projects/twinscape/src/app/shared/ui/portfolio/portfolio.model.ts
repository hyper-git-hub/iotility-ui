import { IconName } from '../icons';

/** A headline figure: across the whole portfolio in the header, or one building's on its card. */
export interface PortfolioFigure {
  readonly label: string;
  readonly value: string;
  readonly unit?: string;
  readonly note?: string;
  readonly tone?: 'warn' | 'danger';
  /** Shown in the card's corner, in its accent colour. */
  readonly icon?: IconName;
  /** Card accent; defaults to brand. */
  readonly accent?: 'brand' | 'blue' | 'amber' | 'emerald' | 'red';
  /** Marks a live reading (pulsing dot beside the label). */
  readonly live?: boolean;
}

/** A smaller reading under the card's figures (carbon, energy, a score against its target). */
export interface PortfolioReading {
  readonly label: string;
  readonly value: string;
  readonly unit?: string;
  readonly below?: boolean;
  readonly meter?: { readonly value: number; readonly goal: number };
}

export interface PortfolioTag {
  readonly name: string;
  readonly state: 'green' | 'amber' | 'gray';
  readonly title: string;
}

export interface PortfolioAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: IconName;
  readonly kind: 'primary' | 'secondary' | 'ghost';
  /** Extra text after the label, e.g. "133 / 146 cameras live". */
  readonly hint?: string;
}

/** One building (or facility, or campus) on the portfolio. Its first action is what opening it does. */
export interface PortfolioCard {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  readonly meta: readonly string[];
  readonly alerts: number;
  readonly urgent: boolean;
  readonly figures: readonly PortfolioFigure[];
  readonly readings?: readonly PortfolioReading[];
  readonly tags?: { readonly label: string; readonly items: readonly PortfolioTag[] };
  readonly actions: readonly PortfolioAction[];
  /** Text the search box matches. */
  readonly search: string;
  /** The value each sort orders by, keyed by sort id. */
  readonly sort: Readonly<Record<string, number | string>>;
  /** The table view's cells, keyed by column id. */
  readonly cells: Readonly<Partial<Record<string, string>>>;
}

export interface PortfolioSort {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly direction: 'asc' | 'desc';
}

/** A table column; it hides on narrower tables below `from` (a container size). */
export interface PortfolioColumn {
  readonly id: string;
  readonly label: string;
  readonly numeric?: boolean;
  readonly from?: 'lg' | '2xl' | '3xl' | '4xl';
}

export interface PortfolioActionEvent {
  readonly card: PortfolioCard;
  readonly action: string;
}
