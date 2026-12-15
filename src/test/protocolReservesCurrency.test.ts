import { describe, it, expect } from 'vitest';
import { convertRows, currencyFromParam, fmtAmount, moneyFor, rowSecondary, unitsPerWax } from '@/components/admin/reserves/currency';
import { axisNumber } from '@/components/admin/reserves/format';
import type { SeriesRow } from '@/components/admin/reserves/series';

const row = (date: string, total: number | null, over: Partial<SeriesRow> = {}): SeriesRow => ({
  date, total, exOwn: total, pooled: null, staked: 100, liquid: 0, ram: 0, ramWax: null,
  waxUsd: 0.02, cheeseWax: 4, rebuilt: false, gaps: '', noLp: false, ...over,
});

describe('reserves display currency', () => {
  it('works out each currency from WAX: dollars, CHEESE and coins through the dollar', () => {
    const rates = { waxUsd: 0.02, cheeseWax: 4, perUsd: 1 / 50_000 };
    expect(unitsPerWax('WAX', rates)).toBe(1);
    expect(unitsPerWax('USD', rates)).toBe(0.02);
    expect(unitsPerWax('CHEESE', rates)).toBe(0.25);
    expect(unitsPerWax('BTC', rates)).toBeCloseTo(0.02 / 50_000, 15);
  });

  it('leaves a figure unknown when a price it needs is missing, never zero', () => {
    expect(unitsPerWax('USD', { waxUsd: null, cheeseWax: 4, perUsd: null })).toBeNull();
    expect(unitsPerWax('CHEESE', { waxUsd: 0.02, cheeseWax: 0, perUsd: null })).toBeNull();
    expect(unitsPerWax('ETH', { waxUsd: 0.02, cheeseWax: 4, perUsd: null })).toBeNull();
    expect(unitsPerWax('ETH', { waxUsd: null, cheeseWax: 4, perUsd: 0.0004 })).toBeNull();
    expect(moneyFor('BTC', null, 0.02).primary(1000)).toBe('—');
  });

  it('converts each day at that day\'s own prices', () => {
    const rows = [
      row('2026-01-01', 1000),
      row('2026-01-02', 1000, { waxUsd: 0.04, cheeseWax: 5 }),
      row('2026-01-03', 1000, { waxUsd: null, cheeseWax: null }),
      row('2026-01-04', null, { staked: null, liquid: null, ram: null, waxUsd: null }),
    ];
    const usd = convertRows(rows, 'USD', () => null);
    expect(usd.map((r) => r.total)).toEqual([20, 40, null, null]);
    expect(usd[0].staked).toBe(2);
    // A day with figures but no price is flagged; a day that was already empty is not.
    expect(usd.map((r) => r.noRate)).toEqual([false, false, true, false]);
    expect(usd[0].pooled).toBeNull();

    expect(convertRows(rows, 'CHEESE', () => null).map((r) => r.total)).toEqual([250, 200, null, null]);

    const perUsd: Record<string, number> = { '2026-01-01': 1 / 40_000, '2026-01-02': 1 / 80_000 };
    const btc = convertRows(rows, 'BTC', (date) => perUsd[date] ?? null);
    expect(btc[0].total).toBeCloseTo(20 / 40_000, 12);
    expect(btc[1].total).toBeCloseTo(40 / 80_000, 12);
    expect(btc[2].total).toBeNull();

    const wax = convertRows(rows, 'WAX', () => null);
    expect(wax.map((r) => r.total)).toEqual([1000, 1000, 1000, null]);
    expect(wax.some((r) => r.noRate)).toBe(false);
  });

  it('never converts RAM bytes or drops them when a currency price is missing', () => {
    const input = [row('2026-01-01', 1000, { ram: 1048576, ramWax: 500 }), row('2026-01-02', 1000, { ram: 1048576, ramWax: 750, waxUsd: null, cheeseWax: null })];
    for (const code of ['WAX', 'USD', 'CHEESE', 'BTC', 'ETH'] as const) {
      const output = convertRows(input, code, () => null);
      expect(output.map((r) => r.ram)).toEqual([1048576, 1048576]);
      expect(output.map((r) => r.ramWax)).toEqual([500, 750]);
    }
  });

  it('shows WAX beside another currency, and dollars beside WAX', () => {
    const [usd] = convertRows([row('2026-01-01', 1000)], 'USD', () => null);
    expect(rowSecondary('USD', usd, usd.total)).toBe('1,000 WAX');
    const [wax] = convertRows([row('2026-01-01', 1000)], 'WAX', () => null);
    expect(rowSecondary('WAX', wax, wax.total)).toBe('$20.00');
    const money = moneyFor('CHEESE', 0.25, 0.02);
    expect(money.primary(1000)).toBe('250 CHEESE');
    expect(money.secondary(1000)).toBe('1,000 WAX');
  });

  it('formats amounts and reads the address-bar choice', () => {
    expect(fmtAmount(1234.5, 'USD')).toBe('$1,234.50');
    expect(fmtAmount(2.123456789, 'BTC')).toBe('2.1235 BTC');
    expect(fmtAmount(0.00004, 'BTC')).toBe('0.00004 BTC');
    expect(fmtAmount(51.5, 'ETH')).toBe('51.50 ETH');
    expect(fmtAmount(null, 'ETH')).toBe('—');
    expect(currencyFromParam('btc')).toBe('BTC');
    expect(currencyFromParam('doge')).toBe('WAX');
    expect(currencyFromParam(null)).toBe('WAX');
    expect(axisNumber(0.0000423)).toBe('0.0000423');
    expect(axisNumber(0)).toBe('0');
  });
});
