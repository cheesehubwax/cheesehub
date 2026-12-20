// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  buildAccount, summarize, pricesFromAlcor, fetchProtocolReserves, totalExcludingOwnTokens,
  readReserves, valueStored, isCompleteSnapshot, mergeHistoryIndex, historyPoint, PROTOCOL_ACCOUNTS,
  type RawAccount, type ReservesIO, type ReservePrices,
} from '@/lib/protocolReserves';

const prices: ReservePrices = pricesFromAlcor([
  { symbol: 'CHEESE', contract: 'cheeseburger', safe_system_price: 2 },
  { symbol: 'HOLE', contract: 'hole.cheese', safe_system_price: 4 },
  { symbol: 'XCHEESE', contract: 'x.cheese', safe_system_price: 3 },
  { symbol: 'WAXUSDC', contract: 'eth.token', safe_system_price: 250 },
  { symbol: 'JUNK', contract: 'junktoken', safe_system_price: 0 },
]);

const raw = (over: Partial<RawAccount> = {}): RawAccount => ({
  account: 'alpha',
  info: { core_liquid_balance: '10.00000000 WAX', ram_quota: 1000, ram_usage: 400, refund_request: { cpu_amount: '5.00000000 WAX', net_amount: '1.00000000 WAX' } },
  delband: [
    { from: 'alpha', to: 'alpha', cpu_weight: '100.00000000 WAX', net_weight: '2.00000000 WAX' },
    { from: 'alpha', to: 'beta', cpu_weight: '30.00000000 WAX', net_weight: '0.00000000 WAX' },
  ],
  cheese: 50,
  tokens: { list: [], stale: false },
  alcor: [],
  ...over,
});
const noPools = { taco: [], defibox: [] };
/** What the fake chain says each account holds in the HOLE contract. */
let HOLE: string[] = [];

describe('protocol reserves', () => {
  it('excludes liquid and pooled xCHEESE alongside CHEESE and HOLE, including recorded history', async () => {
    const seen: string[] = [];
    const io: ReservesIO = {
      prices: async () => prices,
      ramPrice: async () => 0.5,
      account: async () => ({ core_liquid_balance: '10.00000000 WAX', ram_quota: 0, ram_usage: 0 }),
      balance: async () => 0,
      contractBalances: async (code) => {
        seen.push(code);
        return code === 'x.cheese' ? ['7.0000 XCHEESE'] : [];
      },
      tokens: async () => ({ list: [], stale: false }),
      alcorPoolIds: async () => [],
      ammPools: async () => [],
      tableRows: async () => ({ rows: [], more: false }),
    };
    const stored = await readReserves(io, ['alpha'], 0);
    expect(seen.filter((code) => code === 'x.cheese')).toEqual(['x.cheese']);
    expect(valueStored(stored).totals.total).toBe(31);
    expect(totalExcludingOwnTokens(valueStored(stored))).toBe(10);
    expect(historyPoint('2026-12-20', stored)).toMatchObject({ total: 31, exOwn: 10 });
    const acc = buildAccount(raw({ tokens: { list: [
      { contract: 'x.cheese', symbol: 'XCHEESE', amount: 7 },
      { contract: 'hole.cheese', symbol: 'HOLE', amount: 2 },
      { contract: 'other.token', symbol: 'XCHEESE', amount: 5 },
    ], stale: false }, alcor: [{ poolId: 1, fee: 3000, tick: 0, tickLower: -10, tickUpper: 10,
      a: { contract: 'x.cheese', symbol: 'XCHEESE', qty: 4 }, b: { contract: 'eosio.token', symbol: 'WAX', qty: 6 } }],
    }), pricesFromAlcor([
      ...[...prices.waxPer].map(([key, safe_system_price]) => {
        const [contract, symbol] = key.split(':');
        return { contract, symbol, safe_system_price };
      }), { contract: 'other.token', symbol: 'XCHEESE', safe_system_price: 2 },
    ]), 0.5, noPools);
    const snap = summarize([acc], prices, 0.5, 0, 1);
    expect(snap.totals.total).toBe(805);
    expect(totalExcludingOwnTokens(snap)).toBe(664); // WAX, stake, RAM and unrelated same-symbol token stay.
    const broken = await readReserves({ ...io, contractBalances: async (code) => {
      if (code === 'x.cheese') throw new Error('unreadable');
      return [];
    } }, ['alpha'], 0);
    expect(broken.accounts[0].failed).toContain('tokens');
    expect(isCompleteSnapshot(broken)).toBe(false);
  });

  it('includes rambo.chz exactly once in default treasury reads and totals', async () => {
    const seen: string[] = [];
    const io: ReservesIO = {
      prices: async () => prices,
      ramPrice: async () => 0.5,
      account: async (account) => {
        seen.push(account);
        return { core_liquid_balance: account === 'rambo.chz' ? '7.00000000 WAX' : '0.00000000 WAX', ram_quota: 0, ram_usage: 0 };
      },
      balance: async () => 0,
      contractBalances: async () => [],
      tokens: async () => ({ list: [], stale: false }),
      alcorPoolIds: async () => [],
      ammPools: async () => [],
      tableRows: async () => ({ rows: [], more: false }),
    };
    const snap = await fetchProtocolReserves(io);
    expect(PROTOCOL_ACCOUNTS).toHaveLength(14);
    expect(seen.filter((account) => account === 'rambo.chz')).toEqual(['rambo.chz']);
    expect(snap.accounts.find((account) => account.account === 'rambo.chz')?.totals.liquid).toBe(7);
    expect(snap.totals.liquid).toBe(7);
    expect(snap.partial).toBe(false);
  });

  it('uses only trusted prices and bridges USD through WAXUSDC', () => {
    expect(prices.waxPer.get('eosio.token:WAX')).toBe(1);
    expect(prices.waxPer.has('junktoken:JUNK')).toBe(false);
    expect(prices.waxUsd).toBeCloseTo(1 / 250, 12);
  });

  it('counts the stake the account owns, including WAX staked to others and unstaking', () => {
    const acc = buildAccount(raw(), prices, 0.5, noPools);
    expect(acc.stake).toEqual({ cpu: 130, net: 2, toOthers: 30, unstaking: 6, total: 138 });
    expect(acc.ram).toEqual({ quota: 1000, usage: 400, wax: 500 });
    // 10 WAX + 50 CHEESE × 2
    expect(acc.totals).toEqual({ liquid: 110, staked: 138, ram: 500, pooled: 0, total: 748 });
    expect(acc.failed).toEqual([]);
  });

  it('lists a token without a trusted price but never values it', () => {
    const acc = buildAccount(raw({ tokens: { list: [
      { contract: 'junktoken', symbol: 'JUNK', amount: 9e9 },
      { contract: 'hole.cheese', symbol: 'HOLE', amount: 3 },
      { contract: 'cheeseburger', symbol: 'CHEESE', amount: 999 }, // indexer copy ignored: chain value used
      { contract: 'eosio.token', symbol: 'WAX', amount: 999 },
    ], stale: false } }), prices, 0.5, noPools);
    expect(acc.liquid.map((l) => [l.symbol, l.qty, l.wax])).toEqual([
      ['CHEESE', 50, 100], ['HOLE', 3, 12], ['WAX', 10, 10], ['JUNK', 9e9, null],
    ]);
    expect(acc.unpriced).toBe(1);
    expect(acc.totals.liquid).toBe(122);
  });

  it('values Alcor positions and share-token pools as pooled liquidity', () => {
    const acc = buildAccount(raw({
      tokens: { list: [{ contract: 'swap.taco', symbol: 'CHEHOL', amount: 25 }], stale: false },
      alcor: [{ poolId: 7, fee: 3000, tick: 10, tickLower: 0, tickUpper: 20,
        a: { contract: 'cheeseburger', symbol: 'CHEESE', qty: 10 }, b: { contract: 'eosio.token', symbol: 'WAX', qty: 5 } }],
    }), prices, 0.5, {
      defibox: [],
      taco: [{ venue: 'taco', shareSymbol: 'CHEHOL', shareContract: 'swap.taco', totalShares: 100,
        symbolA: 'CHEESE', contractA: 'cheeseburger', reserveA: 400, symbolB: 'HOLE', contractB: 'hole.cheese', reserveB: 40, precisionA: 4, precisionB: 8 }],
    });
    const alcor = acc.positions.find((p) => p.venue === 'alcor')!;
    expect(alcor).toMatchObject({ pair: 'CHEESE / WAX', poolId: 7, feePct: 0.3, range: 'in-range', wax: 25 });
    const taco = acc.positions.find((p) => p.venue === 'taco')!;
    // a quarter of the pool: 100 CHEESE × 2 + 10 HOLE × 4
    expect(taco).toMatchObject({ pair: 'CHEESE / HOLE', wax: 240 });
    expect(acc.totals.pooled).toBe(265);
    expect(acc.liquid.some((l) => l.contract === 'swap.taco')).toBe(false);
  });

  it('flags every unreadable part instead of counting it as zero', () => {
    const acc = buildAccount(raw({ info: null, cheese: null, tokens: null, alcor: null }), prices, 0.5, noPools);
    expect(acc.failed).toEqual(['account', 'cheese', 'tokens', 'alcor']);
    expect(acc.stake).toBeNull();
    expect(acc.ram).toBeNull();

    const shares = buildAccount(raw({ tokens: { list: [{ contract: 'lptoken.box', symbol: 'BOXAXE', amount: 5 }], stale: false } }),
      prices, 0.5, { taco: [], defibox: null });
    expect(shares.failed).toEqual(['defibox']);

    const snap = summarize([buildAccount(raw(), prices, 0.5, noPools), acc], prices, 0.5, 10, 1);
    expect(snap.partial).toBe(true);
    expect(snap.totals.total).toBe(748);
  });

  it('adds accounts up, keeps nulled CHEESE out of the total and strips own tokens on request', () => {
    const a = buildAccount(raw(), prices, 0.5, noPools);
    const b = buildAccount(raw({ account: 'gamma', cheese: 0, delband: [], info: { core_liquid_balance: '1.00000000 WAX', ram_quota: 10, ram_usage: 1 } }), prices, 0.5, noPools);
    const snap = summarize([a, b], prices, 0.5, 1000, 1);
    expect(snap.totals).toEqual({ liquid: 111, staked: 138, ram: 505, pooled: 0, total: 754 });
    expect(snap.nulled).toEqual({ cheese: 1000, wax: 2000 });
    expect(snap.partial).toBe(false);
    expect(snap.ramBytes).toBe(1010);
    expect(Object.fromEntries(snap.byAsset.map((x) => [x.label, x.wax]))).toEqual({ RAM: 505, WAX: 149, CHEESE: 100 });
    expect(totalExcludingOwnTokens(snap)).toBe(654);
    // A missing RAM price leaves RAM out and marks the picture incomplete.
    const noRam = summarize([buildAccount(raw(), prices, null, noPools)], prices, null, null, 1);
    expect(noRam.totals.ram).toBe(0);
    expect(noRam.partial).toBe(true);
    expect(noRam.nulled).toEqual({ cheese: null, wax: null });
  });

  it('reads accounts through the chain and sizes Alcor positions from the pool price', async () => {
    const io: ReservesIO = {
      prices: async () => prices,
      ramPrice: async () => 0.5,
      account: async () => ({ core_liquid_balance: '10.00000000 WAX', ram_quota: 1000, ram_usage: 400 }),
      balance: async (_c, account) => (account === 'eosio.null' ? 1000 : 50),
      contractBalances: async (code) => (code === 'cheeseburger' ? ['50.0000 CHEESE'] : code === 'hole.cheese' ? HOLE : []),
      tokens: async (account) => { if (account === 'beta') throw new Error('indexer down'); return { list: [], stale: false }; },
      alcorPoolIds: async (account) => (account === 'alpha' ? [7] : []),
      ammPools: async () => [],
      tableRows: (async (p: { table: string; scope: string }) => {
        if (p.table === 'delband') return { rows: [{ from: p.scope, to: p.scope, cpu_weight: '100.00000000 WAX', net_weight: '0.00000000 WAX' }], more: false };
        if (p.table === 'pools') return { rows: [{ id: 7, fee: 3000, tokenA: { contract: 'cheeseburger', quantity: '1.0000 CHEESE' }, tokenB: { contract: 'eosio.token', quantity: '1.00000000 WAX' }, currSlot: { sqrtPriceX64: String(2 ** 64), tick: 0 } }], more: false };
        // Price below the range: the position is entirely token A.
        return { rows: [{ owner: 'alpha', liquidity: '1000000000', tickLower: 100, tickUpper: 200 }, { owner: 'someone', liquidity: '5', tickLower: 0, tickUpper: 10 }], more: false };
      }) as unknown as ReservesIO['tableRows'],
    };
    HOLE = [];
    const snap = await fetchProtocolReserves(io, ['alpha', 'beta'], 0);
    const [alpha, beta] = snap.accounts;
    expect(alpha.failed).toEqual([]);
    expect(alpha.positions).toHaveLength(1);
    expect(alpha.positions[0]).toMatchObject({ range: 'below-range', poolId: 7 });
    expect(alpha.positions[0].b.qty).toBe(0);
    // L × (1/sqrtLower − 1/sqrtUpper) raw units, 4 decimals
    const expected = Math.floor((1e9 * (1 / Math.pow(1.0001, 50) - 1 / Math.pow(1.0001, 100)))) / 1e4;
    expect(alpha.positions[0].a.qty).toBeCloseTo(expected, 4);
    expect(beta.failed).toEqual(['tokens']);
    expect(snap.partial).toBe(true);
    expect(snap.nulled.cheese).toBe(1000);
    expect(snap.positionCount).toBe(1);
  });

  it('logs amounts and prices only, and the admin tab can rebuild the same totals from them', async () => {
    const io: ReservesIO = {
      prices: async () => prices,
      ramPrice: async () => 0.5,
      account: async () => ({ core_liquid_balance: '10.00000000 WAX', ram_quota: 1000, ram_usage: 400 }),
      balance: async (_c, account) => (account === 'eosio.null' ? 1000 : 50),
      contractBalances: async (code) => (code === 'cheeseburger' ? ['50.0000 CHEESE'] : code === 'hole.cheese' ? HOLE : []),
      // The indexer omits HOLE and misreports CHEESE; the chain is what counts.
      tokens: async () => ({ list: [{ contract: 'cheeseburger', symbol: 'CHEESE', amount: 1 }, { contract: 'junktoken', symbol: 'JUNK', amount: 9 }], stale: false }),
      alcorPoolIds: async () => [],
      ammPools: async () => [],
      tableRows: (async (p: { scope: string }) => ({ rows: [{ from: p.scope, to: p.scope, cpu_weight: '100.00000000 WAX', net_weight: '0.00000000 WAX' }], more: false })) as unknown as ReservesIO['tableRows'],
    };
    HOLE = ['3.00000000 HOLE'];
    const stored = await readReserves(io, ['alpha', 'beta'], 0);
    const text = JSON.stringify(stored);
    // No value, total or sum fields anywhere in what gets written.
    expect(text).not.toMatch(/"(wax|total|totals|byAsset|usd|value|exOwn)"/);
    expect(stored.prices).toEqual({ 'cheeseburger:CHEESE': 2, 'hole.cheese:HOLE': 4 });
    expect(isCompleteSnapshot(stored)).toBe(true);

    const direct = await fetchProtocolReserves(io, ['alpha', 'beta'], 0);
    const rebuilt = valueStored(JSON.parse(text));
    // each: 10 WAX + 100 CHEESE-value + 12 HOLE-value + 100 staked + 500 RAM
    expect(rebuilt.totals).toEqual({ liquid: 244, staked: 200, ram: 1000, pooled: 0, total: 1444 });
    expect(rebuilt.totals).toEqual(direct.totals);
    expect(rebuilt.nulled).toEqual({ cheese: 1000, wax: 2000 });
    expect(rebuilt.accounts[0].unpriced).toBe(1);

    // A snapshot with any failed reading must not be logged.
    const broken = await readReserves({ ...io, tokens: async () => { throw new Error('down'); } }, ['alpha'], 0);
    expect(isCompleteSnapshot(broken)).toBe(false);

    // The chart point for a logged day carries the same sums, per account too.
    const point = historyPoint('2026-12-12', JSON.parse(text))!;
    expect(point).toMatchObject({ date: '2026-12-12', ramBytes: 2000, accountRamBytes: { alpha: 1000, beta: 1000 }, total: 1444, exOwn: 1444 - 200 - 24, accounts: { alpha: 722, beta: 722 } });
    expect(historyPoint('2026-12-12', { nonsense: true })).toBeNull();
    expect(mergeHistoryIndex({ updatedAt: 1, days: ['2026-12-11', 'bad', '2026-12-11'] }, '2026-12-10', 5))
      .toEqual({ updatedAt: 5, days: ['2026-12-10', '2026-12-11'] });
    expect(isCompleteSnapshot({ ...stored, ramPricePerByte: null })).toBe(false);
    // So must one where a chain balance read failed, even though the indexer answered.
    const half = await readReserves({ ...io, contractBalances: async (code) => { if (code === 'swap.taco') throw new Error('node down'); return []; } }, ['alpha'], 0);
    expect(half.accounts[0].failed).toContain('tokens');
    expect(isCompleteSnapshot(half)).toBe(false);
    HOLE = [];
  });

  it('fails outright only when prices cannot be read', async () => {
    const io = { prices: async () => { throw new Error('no prices'); }, ramPrice: async () => 1, balance: async () => 0 } as unknown as ReservesIO;
    await expect(fetchProtocolReserves(io, [], 0)).rejects.toThrow('no prices');
  });
});
