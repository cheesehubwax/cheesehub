// Admin Reserves tab: showing the WAX figures in another currency. Pure, so the conversions are testable.
import { fmtUsd, fmtWax } from './format';
import { METRICS, type SeriesRow } from './series';

export const CURRENCIES = ['WAX', 'USD', 'CHEESE', 'BTC', 'ETH'] as const;
export type CurrencyKey = (typeof CURRENCIES)[number];
export const DEFAULT_CURRENCY: CurrencyKey = 'WAX';

export const currencyFromParam = (value: string | null): CurrencyKey =>
  CURRENCIES.find((c) => c.toLowerCase() === (value ?? '').toLowerCase()) ?? DEFAULT_CURRENCY;

/** The coin whose saved daily prices a currency needs, if any. */
export const coinOf = (code: CurrencyKey): 'BTC' | 'ETH' | null => (code === 'BTC' || code === 'ETH' ? code : null);

export interface RateInputs {
  /** USD per WAX. */
  waxUsd: number | null;
  /** WAX per CHEESE. */
  cheeseWax: number | null;
  /** BTC or ETH per 1 USD, for those two currencies. */
  perUsd: number | null;
}

const known = (v: number | null | undefined): v is number => v != null && Number.isFinite(v) && v > 0;

/** Units of the currency per 1 WAX, or null when a price it needs is unknown (never a guess). */
export function unitsPerWax(code: CurrencyKey, r: RateInputs): number | null {
  if (code === 'WAX') return 1;
  if (code === 'USD') return known(r.waxUsd) ? r.waxUsd : null;
  if (code === 'CHEESE') return known(r.cheeseWax) ? 1 / r.cheeseWax : null;
  return known(r.waxUsd) && known(r.perUsd) ? r.waxUsd * r.perUsd : null;
}

const number = (value: number, digits: number) =>
  value.toLocaleString('en-US', { minimumFractionDigits: Math.min(2, digits), maximumFractionDigits: digits });

/** An amount already in `code`. */
export function fmtAmount(value: number | null | undefined, code: CurrencyKey): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const size = Math.abs(value);
  if (code === 'WAX') return fmtWax(value);
  if (code === 'USD') return `${value < 0 ? '-' : ''}$${number(size, 2)}`;
  if (code === 'CHEESE') return `${number(value, size >= 100 ? 0 : 2)} CHEESE`;
  if (code === 'BTC') return `${number(value, size >= 100 ? 2 : size >= 1 ? 4 : 8)} BTC`;
  return `${number(value, size >= 100 ? 2 : size >= 1 ? 4 : 6)} ETH`;
}

/** Formats live WAX figures in the chosen currency, with a second figure beside it. */
export interface Money {
  code: CurrencyKey;
  /** A WAX value in the chosen currency. */
  primary: (wax: number | null | undefined) => string;
  /** USD when showing WAX, otherwise the WAX figure. */
  secondary: (wax: number | null | undefined) => string;
}

export function moneyFor(code: CurrencyKey, rate: number | null, waxUsd: number | null): Money {
  return {
    code,
    primary: (wax) => (wax == null || rate == null || !Number.isFinite(wax) ? '—' : fmtAmount(wax * rate, code)),
    secondary: (wax) => (code === 'WAX' ? fmtUsd(wax, waxUsd) : fmtWax(wax)),
  };
}

/** A chart row whose figures are in the chosen currency. */
export interface CurrencyRow extends SeriesRow {
  /** Units of the currency per 1 WAX that day. */
  rate: number | null;
  /** The day has figures but no price for the chosen currency, so it is left off the lines. */
  noRate: boolean;
}

/** Converts each day at that day's own prices; a day without the price is unknown, never zero. */
export function convertRows(rows: SeriesRow[], code: CurrencyKey, perUsdOn: (date: string) => number | null): CurrencyRow[] {
  return rows.map((row) => {
    const rate = unitsPerWax(code, { waxUsd: row.waxUsd, cheeseWax: row.cheeseWax, perUsd: coinOf(code) ? perUsdOn(row.date) : null });
    const out: CurrencyRow = { ...row, rate, noRate: rate == null && METRICS.some((m) => m.key !== 'ram' && row[m.key] != null) };
    for (const m of METRICS) {
      if (m.key === 'ram') continue; // Bytes are not currency.
      const value = row[m.key];
      out[m.key] = value == null || rate == null ? null : value * rate;
    }
    return out;
  });
}

/** The second figure for a charted value: USD when showing WAX, otherwise what it was in WAX. */
export function rowSecondary(code: CurrencyKey, row: CurrencyRow | undefined, value: number | null): string {
  if (value == null || !row) return '—';
  if (code === 'WAX') return fmtUsd(value, row.waxUsd);
  return row.rate ? fmtWax(value / row.rate) : '—';
}
