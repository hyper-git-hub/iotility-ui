import { ICON } from '../../../shared/ui/icons';
import { PeriodId, UsagePoint, Utility } from './sb.model';
import { BuildingSite, dayCurve, localHour, seeded } from './sb.seed';

/** Units, colours and copy for the three metered utilities; used by every chart and card. */
export const UTILITY_META: Record<Utility, { label: string; unit: string; color: string; icon: string }> = {
  electricity: {
    label: 'Electricity',
    unit: 'kWh',
    color: '#f59e0b',
    icon: 'M13 2 4 14h7l-1 8 9-12h-7z',
  },
  water: {
    label: 'Water',
    unit: 'm³',
    color: '#0ea5e9',
    icon: ICON.drop,
  },
  gas: {
    label: 'Gas',
    unit: 'm³',
    color: '#6366f1',
    icon: 'M12 22a7 7 0 0 0 7-7c0-4-3-6.5-4-10-2 2-2.5 4-2.5 5.5C11 9 9.5 7.5 9 6c-2 2.5-4 5.5-4 9a7 7 0 0 0 7 7z',
  },
};

export const PERIODS: readonly { id: PeriodId; label: string; long: string }[] = [
  { id: 'today', label: 'Today', long: 'Today, hourly' },
  { id: '7d', label: '7 days', long: 'Last 7 days, daily' },
  { id: '30d', label: '30 days', long: 'Last 30 days, daily' },
  { id: '12m', label: '12 months', long: 'Last 12 months, monthly' },
];

/** Daily base load per utility and building (kWh / m³), scaled by building size. */
/** A day's use on a campus's grounds: the substation feeding street lights and pumps, and irrigation. */
const GROUNDS_DAILY: Readonly<Record<Utility, number>> = { electricity: 2400, water: 21, gas: 0 };

function base(site: BuildingSite, utility: Utility): number {
  if (site.grounds) return GROUNDS_DAILY[utility];
  const scale = site.floors / 35;
  return utility === 'electricity' ? 9200 * scale + 600 : utility === 'water' ? 48 * scale + 4 : 26 * scale + 6;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A utility's series for the period. Some points come back `null`: those are gaps in the meter
 * readings, which the reports must flag rather than draw as zero.
 * `share` narrows the series to part of the building (a floor band) when metering allows it.
 * A building that has only just been added has no readings at all.
 */
export function usageSeries(site: BuildingSite, utility: Utility, period: PeriodId, share = 1, now = Date.now()): UsagePoint[] {
  if (site.commissioning || base(site, utility) === 0) return [];
  const rand = seeded(`usage:${site.slug}:${utility}:${period}:${share.toFixed(3)}`);
  const daily = base(site, utility) * share;
  const points: UsagePoint[] = [];
  const gapAt = (index: number, length: number) => period !== 'today' && (index === Math.floor(length * 0.62) || (utility === 'water' && index === Math.floor(length * 0.3)));

  if (period === 'today') {
    const hourNow = Math.floor(localHour(site.timeZone, now));
    for (let hour = 0; hour <= hourNow; hour++) {
      const shape = utility === 'electricity' ? 0.35 + dayCurve(hour) * 0.9 : utility === 'water' ? 0.1 + dayCurve(hour) * 1.2 : hour >= 7 && hour <= 14 ? 1.4 : 0.15;
      const value = (daily / 24) * shape * (0.9 + rand() * 0.2);
      // One missing hour this morning on the water feed.
      points.push({ label: `${String(hour).padStart(2, '0')}:00`, value: utility === 'water' && hour === 6 ? null : round(value, utility) });
    }
    return points;
  }
  if (period === '12m') {
    const month = new Date(now).getMonth();
    for (let i = 11; i >= 0; i--) {
      const index = (month - i + 12) % 12;
      // Gulf cooling season pushes summer electricity up.
      const season = utility === 'electricity' ? 1 + 0.38 * Math.sin(((index - 3) / 12) * Math.PI * 2) : 1 + 0.12 * Math.sin((index / 12) * Math.PI * 2);
      const value = daily * 30 * season * (0.92 + rand() * 0.16);
      points.push({ label: MONTHS[index], value: gapAt(11 - i, 12) && utility === 'gas' ? null : round(value, utility) });
    }
    return points;
  }
  const days = period === '7d' ? 7 : 30;
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(now - i * 86_400_000);
    const weekend = date.getDay() === 5 || date.getDay() === 6;
    const value = daily * (weekend ? 0.62 : 1) * (0.9 + rand() * 0.2);
    const label = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
    points.push({ label, value: gapAt(days - 1 - i, days) ? null : round(value, utility) });
  }
  return points;
}

function round(value: number, utility: Utility): number {
  return utility === 'electricity' ? Math.round(value) : Math.round(value * 10) / 10;
}

/** Floor bands the main meters can break down (water is only metered for the whole building). */
export function meteredBands(site: BuildingSite, utility: Utility): { label: string; share: number }[] {
  if (utility === 'water' || site.commissioning || site.grounds) return [];
  if (utility === 'gas') return [
    { label: 'Ground kitchen', share: 0.78 },
    { label: 'Plant room', share: 0.22 },
  ];
  if (site.floors > 20) {
    return [
      { label: 'Ground–L5', share: 0.24 },
      { label: 'L6–L15', share: 0.29 },
      { label: 'L16–L25', share: 0.26 },
      { label: 'L26–L35', share: 0.21 },
    ];
  }
  return [
    { label: 'Ground–L3', share: 0.38 },
    { label: 'L4–L7', share: 0.34 },
    { label: 'L8–L10', share: 0.28 },
  ];
}

export function sumSeries(points: readonly UsagePoint[]): number {
  return points.reduce((total, point) => total + (point.value ?? 0), 0);
}

export function gapCount(points: readonly UsagePoint[]): number {
  return points.filter((point) => point.value === null).length;
}
