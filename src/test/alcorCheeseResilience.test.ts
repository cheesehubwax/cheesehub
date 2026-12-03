import { describe, expect, it, vi } from 'vitest';
import { fetchAlcorCheese, ALCOR_POOL_CONCURRENCY, type AlcorReadIO } from '@/lib/folio/pooled';

const POOLS = Array.from({ length: 11 }, (_, i) => i + 1);
const pool = (id: number) => ({ id, tokenA: { contract: 'cheeseburger', quantity: '1.0000 CHEESE' }, tokenB: { contract: 'eosio.token', quantity: '1.00000000 WAX' }, currSlot: { sqrtPriceX64: '18446744073709551616', tick: 0 } });

function makeIO(failFirst: Set<number>, alwaysFail = new Set<number>()) {
  let inFlight = 0, peak = 0;
  const seen = new Map<number, number>();
  const io: AlcorReadIO = {
    positions: async () => POOLS.map(p => ({ pool: p, closed: false })),
    tableRows: (async (q: { table: string; scope: string; lower_bound: string }) => {
      inFlight++; peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight--;
      if (q.table === 'pools') return { rows: [pool(Number(q.lower_bound))] };
      const id = Number(q.scope);
      const n = (seen.get(id) ?? 0) + 1; seen.set(id, n);
      if (alwaysFail.has(id) || (failFirst.has(id) && n === 1)) throw new Error('timeout');
      return { rows: [{ id: 1, owner: 'eventhorizon', pool: id, liquidity: 1000000, tickLower: -100, tickUpper: 100 }] };
    }) as unknown as AlcorReadIO['tableRows'],
  };
  return { io, peak: () => peak };
}

describe('Alcor CHEESE liquidity reads', () => {
  it('recovers when individual pool reads fail once, counting every pool', async () => {
    const { io } = makeIO(new Set([2, 7, 11]));
    const r = await fetchAlcorCheese('eventhorizon', io, 0);
    expect(r.pools).toBe(1); // all pools share one pair label in this fixture
    expect(r.cheese).toBeGreaterThan(0);
    const clean = await fetchAlcorCheese('eventhorizon', makeIO(new Set()).io, 0);
    expect(r.cheese).toBeCloseTo(clean.cheese, 4);
  });

  it('stays unknown (throws) when a pool keeps failing, never counting it as zero', async () => {
    await expect(fetchAlcorCheese('eventhorizon', makeIO(new Set(), new Set([5])).io, 0)).rejects.toThrow('timeout');
  });

  it('limits how many pools are read at once', async () => {
    const t = makeIO(new Set());
    await fetchAlcorCheese('eventhorizon', t.io, 0);
    expect(t.peak()).toBeLessThanOrEqual(ALCOR_POOL_CONCURRENCY * 2);
  });
});
