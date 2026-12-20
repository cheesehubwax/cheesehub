// Admin Reserves tab: turns recorded days into chart rows. Pure, so the figures are testable without rendering.
import type { ReservePart, ReservesHistoryPoint } from '@/lib/protocolReserves';

export const RANGES = [
  { key: '7d', label: '7D', days: 7 },
  { key: '30d', label: '30D', days: 30 },
  { key: '90d', label: '90D', days: 90 },
  { key: 'all', label: 'ALL', days: null },
] as const;
export type RangeKey = (typeof RANGES)[number]['key'];
export const DEFAULT_RANGE: RangeKey = '30d';

export const METRICS = [
  { key: 'total', label: 'Total treasuries', color: '#FACC15' },
  { key: 'exOwn', label: 'Without CHEESE, HOLE & xCHEESE', color: '#3B82F6' },
  { key: 'pooled', label: 'Pooled liquidity', color: '#22C55E' },
  { key: 'staked', label: 'Staked WAX', color: '#EC4899' },
  { key: 'liquid', label: 'Liquid tokens', color: '#38BDF8' },
  { key: 'ram', label: 'RAM owned', color: '#A855F7' },
] as const;
export type MetricKey = (typeof METRICS)[number]['key'];

const PART_LABEL: Record<ReservePart, string> = {
  account: 'stake, RAM and WAX', cheese: 'CHEESE balance', tokens: 'token balances',
  alcor: 'Alcor positions', taco: 'Taco pools', defibox: 'Defibox pools',
};

/** The parts that could not be established on a day, as text; empty when none. */
export function gapText(gaps: Record<string, ReservePart[]> | undefined, account = ''): string {
  return Object.entries(gaps ?? {})
    .filter(([name]) => !account || name === account)
    .map(([name, parts]) => `${name} (${parts.map((p) => PART_LABEL[p] ?? p).join(', ')})`)
    .join('; ');
}

/** One day on a chart. A figure is null when it is unknown or would be understated. */
export interface SeriesRow extends Record<MetricKey, number | null> {
  date: string;
  /** Unconverted RAM valuation in WAX; ram itself is bytes. */
  ramWax: number | null;
  waxUsd: number | null;
  /** WAX per CHEESE that day. */
  cheeseWax: number | null;
  rebuilt: boolean;
  /** What could not be established that day; such a day is left off the lines. */
  gaps: string;
  /** Liquidity positions were not recorded that day: `pooled` is null and the totals leave it out. */
  noLp: boolean;
}

export function trimRange(points: ReservesHistoryPoint[], range: RangeKey): ReservesHistoryPoint[] {
  const days = RANGES.find((r) => r.key === range)?.days ?? null;
  return days ? points.slice(-days) : points;
}

const EMPTY = { total: null, exOwn: null, pooled: null, staked: null, liquid: null, ram: null, ramWax: null };

/**
 * All accounts combined. A day with any unestablished part is left off every line.
 * On a day before liquidity was recorded, pooled is unknown (never zero) and the
 * totals are what is left: liquid tokens, staked WAX and RAM.
 */
export function overviewSeries(points: ReservesHistoryPoint[]): SeriesRow[] {
  return points.map((p) => {
    const gaps = gapText(p.gaps);
    const noLp = Boolean(p.noLp);
    const base = { date: p.date, waxUsd: p.waxUsd ?? null, cheeseWax: p.cheeseWax ?? null, rebuilt: Boolean(p.rebuilt), gaps, noLp };
    if (gaps) return { ...base, ...EMPTY };
    return { ...base, total: p.total, exOwn: p.exOwn, pooled: noLp ? null : p.pooled, staked: p.staked, liquid: p.liquid, ram: p.ramBytes ?? null, ramWax: p.ram };
  });
}

/** One account. Only that account's own gaps leave a day off its lines. */
export function accountSeries(points: ReservesHistoryPoint[], account: string): SeriesRow[] {
  return points.map((p) => {
    const gaps = gapText(p.gaps, account);
    const noLp = Boolean(p.noLp);
    const base = { date: p.date, waxUsd: p.waxUsd ?? null, cheeseWax: p.cheeseWax ?? null, rebuilt: Boolean(p.rebuilt), gaps, noLp };
    if (gaps) return { ...base, ...EMPTY };
    const parts = p.parts?.[account];
    if (parts) return { ...base, ...EMPTY, total: parts.total, pooled: noLp ? null : parts.pooled, staked: parts.staked, liquid: parts.liquid, ram: p.accountRamBytes?.[account] ?? null, ramWax: parts.ram };
    return { ...base, ...EMPTY, total: p.accounts?.[account] ?? null };
  });
}

/** The first day in these rows with recorded liquidity that follows days without; null when there is no such change. */
export function liquidityStart(rows: SeriesRow[]): string | null {
  const index = rows.findIndex((r, i) => i > 0 && !r.noLp && rows[i - 1].noLp);
  return index > 0 ? rows[index].date : null;
}

/** First and last known value of a line. */
export function ends(rows: SeriesRow[], key: MetricKey): { first: number | null; last: number | null; previous: number | null } {
  const known = rows.map((r) => r[key]).filter((v): v is number => v != null);
  return {
    first: known[0] ?? null,
    last: known[known.length - 1] ?? null,
    previous: known.length >= 2 ? known[known.length - 2] : null,
  };
}

/** The last known value before a day, for "since the previous day" lines. */
export function previousKnown(rows: SeriesRow[], date: string, key: MetricKey): number | null {
  const index = rows.findIndex((r) => r.date === date);
  for (let i = index - 1; i >= 0; i -= 1) {
    const value = rows[i][key];
    if (value != null) return value;
  }
  return null;
}
