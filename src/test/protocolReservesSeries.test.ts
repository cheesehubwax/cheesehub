import { describe, it, expect } from 'vitest';
import type { ReservesHistoryPoint } from '@/lib/protocolReserves';
import { accountSeries, ends, overviewSeries, previousKnown, trimRange } from '@/components/admin/reserves/series';
import { changeText } from '@/components/admin/reserves/format';

const point = (date: string, total: number, over: Partial<ReservesHistoryPoint> = {}): ReservesHistoryPoint => ({
  date, total, exOwn: total / 2, liquid: 1, staked: 2, pooled: 3, ram: 4, waxUsd: 0.01,
  accounts: { alpha: total / 10 },
  parts: { alpha: { liquid: 5, staked: 6, pooled: 7, ram: 8, total: total / 10 } },
  rebuilt: false, gaps: {}, omitted: [], ...over,
});

describe('reserves chart rows', () => {
  it('leaves a day with an unestablished part off every combined line, never as zero', () => {
    const rows = overviewSeries([point('2026-09-12', 1000), point('2026-09-13', 10, { gaps: { 'ram.chz': ['tokens'] } }), point('2026-09-14', 1200)]);
    expect(rows[1].total).toBeNull();
    expect(rows[1].staked).toBeNull();
    expect(rows[1].gaps).toBe('ram.chz (token balances)');
    expect(ends(rows, 'total')).toEqual({ first: 1000, last: 1200, previous: 1000 });
    expect(previousKnown(rows, '2026-09-14', 'total')).toBe(1000);
    expect(changeText(1000, 1200)).toBe('+20.0%');
    expect(changeText(null, 1200)).toBe('—');
  });

  it('keeps an account on a day when only another account has a gap, and drops it for its own', () => {
    const points = [
      point('2026-09-12', 1000),
      point('2026-09-13', 1100, { gaps: { 'ram.chz': ['tokens'] } }),
      point('2026-09-14', 1200, { gaps: { alpha: ['alcor'] } }),
    ];
    const rows = accountSeries(points, 'alpha');
    expect(rows.map((r) => r.total)).toEqual([100, 110, null]);
    expect(rows[0]).toMatchObject({ liquid: 5, staked: 6, pooled: 7, ram: 8, exOwn: null });
    // An account missing from a day is unknown, not zero.
    expect(accountSeries(points, 'beta').map((r) => r.total)).toEqual([null, null, null]);
  });

  it('trims to the newest days of the chosen range', () => {
    const points = Array.from({ length: 40 }, (_, i) => point(`d${i}`, i + 1));
    expect(trimRange(points, '7d').map((p) => p.date)).toEqual(['d33', 'd34', 'd35', 'd36', 'd37', 'd38', 'd39']);
    expect(trimRange(points, 'all')).toHaveLength(40);
  });
});
