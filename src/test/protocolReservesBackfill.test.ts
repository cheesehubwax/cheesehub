import { describe, it, expect } from 'vitest';
import { historyPoint, valueStored } from '@/lib/protocolReserves';
import {
  GIFTED_RAM_BYTES, LP_UNRECORDED, OMITTED_ALCOR, OMITTED_ALL_LP, candlePricesByDay, candlesAgree, compareWithLive, coversAccount, dayPrices, derivedPrices, holdingsFromRows,
  isWritableRebuild, mergeDeltas, parseDelta, pickLpSlot, positionsFromLp, ramPriceAt, rebuildDay, rebuildMoment, rowsAsOf, waxPoolFor,
  type Delta, type LpSnapDay,
} from '@/lib/protocolReservesBackfill';

const T = Date.UTC(2026, 8, 15);
const HOUR = 3_600_000;
let block = 1000;
const delta = (ts: number, code: string, table: string, pk: string, data: Record<string, unknown>, present = true): Delta =>
  ({ ts, block: block++, code, table, pk, present, data });
const bal = (ts: number, code: string, symbol: string, amount: number, present = true) => delta(ts, code, 'accounts', symbol, { amount, symbol }, present);
const res = (ts: number, account: string, ram_bytes: number) => delta(ts, 'eosio', 'userres', account, { owner: account, ram_bytes });
const stake = (ts: number, from: string, to: string, cpu: number, net = 0) => delta(ts, 'eosio', 'delband', to, { from, to, cpu_weight: cpu, net_weight: net });

const cheeseDay: LpSnapDay = {
  pools: [
    { venue: 'alcor', symbol: 'WAX', contract: 'eosio.token', poolIds: [1252], priceInPaired: 2, providers: [{ a: 'alpha', cheese: 100, paired: 200 }, { a: 'stranger', cheese: 9, paired: 9 }] },
    { venue: 'alcor', symbol: 'HOLE', contract: 'hole.cheese', poolIds: [11051], priceInPaired: 0.5, providers: [{ a: 'alpha', cheese: 40, paired: 20 }] },
    { venue: 'taco', symbol: 'HOLE', contract: 'hole.cheese', poolIds: ['CHEHOL'], priceInPaired: 0.4, providers: [{ a: 'alpha', cheese: 10, paired: 5 }] },
    { venue: 'alcor', symbol: 'SCAM', contract: 'scamtoken', poolIds: [9], priceInPaired: 0.001, providers: [] },
  ],
};
const holeDay: LpSnapDay = {
  pools: [
    { venue: 'alcor', symbol: 'CHEESE', contract: 'cheeseburger', poolIds: [11051], priceInPaired: 2, providers: [{ a: 'alpha', cheese: 20, paired: 40 }] },
    { venue: 'alcor', symbol: 'WAXCASH', contract: 'graffitiking', poolIds: [11054], priceInPaired: 8, providers: [{ a: 'alpha', cheese: 3, paired: 24 }] },
  ],
};

describe('rebuilding past reserves from chain history', () => {
  it('reads a history record and rejects an unusable one', () => {
    expect(parseDelta({ timestamp: '2026-09-14T07:47:15.000', present: 1, code: 'eosio.token', table: 'accounts', primary_key: '5783895', block_num: 455770338, data: { amount: 0, symbol: 'WAX' } }))
      .toEqual({ ts: Date.UTC(2026, 8, 14, 7, 47, 15), block: 455770338, code: 'eosio.token', table: 'accounts', pk: '5783895', present: true, data: { amount: 0, symbol: 'WAX' } });
    expect(parseDelta({ timestamp: 'never', block_num: 1, code: 'a', table: 'b', primary_key: 1 })).toBeNull();
  });

  it('takes the newest change across nodes when one node is missing it', () => {
    const early = bal(T - 30 * HOUR, 'eosio.token', 'WAX', 931.5);
    const late = bal(T - 16 * HOUR, 'eosio.token', 'WAX', 0);
    // Node one never saw the later change; node two has both.
    const { deltas, conflicts } = mergeDeltas([[early], [late, { ...early }]]);
    expect(conflicts).toEqual([]);
    expect(holdingsFromRows('alpha', rowsAsOf(deltas, T)).liquid).toEqual([]);
    expect(holdingsFromRows('alpha', rowsAsOf(deltas, T - 20 * HOUR)).liquid).toEqual([{ contract: 'eosio.token', symbol: 'WAX', qty: 931.5 }]);
  });

  it('reports nodes that disagree about the same row in the same block', () => {
    const one = bal(T, 'cheeseburger', 'CHEESE', 5);
    expect(mergeDeltas([[one], [{ ...one, data: { amount: 6, symbol: 'CHEESE' } }]]).conflicts).toHaveLength(1);
  });

  it('ignores later changes and drops a removed row', () => {
    const rows = mergeDeltas([[
      bal(T - 3 * HOUR, 'eth.token', 'WAXUSDC', 7),
      bal(T - 2 * HOUR, 'eth.token', 'WAXUSDC', 7, false),
      bal(T + HOUR, 'eth.token', 'WAXUSDC', 99),
    ]]).deltas;
    expect(rowsAsOf(rows, T)).toEqual([]);
    expect(rowsAsOf(rows, T - 2.5 * HOUR)).toHaveLength(1);
  });

  it('trusts only a node whose history reaches back to the account creation', () => {
    expect(coversAccount(2, 347624977)).toBe(true);
    expect(coversAccount(236123000, 347624977)).toBe(true);
    expect(coversAccount(450000000, 347624977)).toBe(false);
    expect(coversAccount(null, 347624977)).toBe(false);
  });

  it('rebuilds stake, RAM size and balances, keeping share tokens out of the liquid list', () => {
    const rows = [
      res(T - HOUR, 'alpha', 5000),
      stake(T - HOUR, 'alpha', 'alpha', 100, 1),
      stake(T - HOUR, 'alpha', 'friend', 20),
      stake(T - HOUR, 'someone', 'alpha', 999),
      delta(T - HOUR, 'eosio', 'refunds', 'alpha', { owner: 'alpha', cpu_amount: '3.00000000 WAX', net_amount: '1.00000000 WAX' }),
      bal(T - HOUR, 'cheeseburger', 'CHEESE', 50),
      bal(T - HOUR, 'eosio.token', 'WAX', 10),
      bal(T - HOUR, 'swap.taco', 'CHEHOL', 4),
      delta(T - HOUR, 'somegame', 'accounts', 'x', { level: 3 }),
    ];
    const held = holdingsFromRows('alpha', rows);
    expect(held.stake).toEqual({ cpu: 120, net: 1, toOthers: 20, unstaking: 4 });
    expect(held.ram).toEqual({ quota: 5000 + GIFTED_RAM_BYTES, usage: null });
    expect(held.liquid.map((t) => `${t.qty} ${t.symbol}`)).toEqual(['10 WAX', '50 CHEESE']);
    expect(held.shares).toEqual([{ venue: 'taco', symbol: 'CHEHOL', qty: 4 }]);
  });

  it('counts the shared CHEESE/HOLE pool once and skips other accounts', () => {
    const lp = positionsFromLp(cheeseDay, holeDay, ['alpha']);
    const list = lp.byAccount.get('alpha')!;
    expect(list.map((p) => `${p.venue} ${p.a.qty} ${p.a.symbol}/${p.b.qty} ${p.b.symbol}`)).toEqual([
      'alcor 100 CHEESE/200 WAX', 'alcor 40 CHEESE/20 HOLE', 'taco 10 CHEESE/5 HOLE', 'alcor 3 HOLE/24 WAXCASH',
    ]);
    expect(list[0].poolId).toBe(1252);
    expect(lp.byAccount.has('stranger')).toBe(false);
    expect([...lp.coveredShares.get('alpha')!]).toEqual(['taco:CHEHOL']);
    expect(lp.unread).toEqual([]);
    // A venue the snapshot could not read is unknown that day, not empty.
    const half = positionsFromLp({ ...cheeseDay, partial: ['taco'] }, null, ['alpha']);
    const day = rebuildDay({
      at: T, accounts: [{ account: 'alpha', deltas: [res(T - HOUR, 'alpha', 1)], createdAt: null, unreliable: [] }],
      lp: half, prices: { 'cheeseburger:CHEESE': 2 }, waxUsd: null, ramPricePerByte: null, nulledCheese: null,
    });
    expect(day.accounts[0].failed).toEqual(['taco']);
  });

  it('prices only vetted tokens, saved price first, and never invents one', () => {
    const derived = derivedPrices(cheeseDay, 2);
    expect(derived).toEqual({ 'hole.cheese:HOLE': 4, 'scamtoken:SCAM': 2000 });
    expect(derivedPrices(cheeseDay, null)).toEqual({});
    const trusted = new Set(['cheeseburger:CHEESE', 'hole.cheese:HOLE', 'eth.token:WAXUSDC', 'eosio.token:WAX']);
    expect(dayPrices(trusted, { 'cheeseburger:CHEESE': 2, 'scamtoken:SCAM': 5 }, derived)).toEqual({ 'cheeseburger:CHEESE': 2, 'hole.cheese:HOLE': 4 });
    expect(dayPrices(trusted, { 'cheeseburger:CHEESE': 2, 'hole.cheese:HOLE': 3 }, derived)['hole.cheese:HOLE']).toBe(3);
  });

  it('follows the token\'s largest WAX pool, whichever side WAX is on', () => {
    const tok = (contract: string, symbol: string) => ({ contract, symbol });
    const wax = tok('eosio.token', 'WAX'), usdc = tok('eth.token', 'WAXUSDC');
    const pools = [
      { id: 4579, tokenA: wax, tokenB: usdc, tvlUSD: 300 },
      { id: 314, tokenA: wax, tokenB: usdc, tvlUSD: 2130 },
      { id: 7, tokenA: usdc, tokenB: tok('cheeseburger', 'CHEESE'), tvlUSD: 9000 },
      { id: 0, tokenA: tok('alien.worlds', 'TLM'), tokenB: wax, tvlUSD: 5395 },
      { id: 8, tokenA: wax, tokenB: tok('fake.token', 'WAXUSDC'), tvlUSD: 99999 },
    ];
    expect(waxPoolFor(pools, 'eth.token:WAXUSDC')).toEqual({ id: 314, waxIsA: true });
    expect(waxPoolFor(pools, 'alien.worlds:TLM')).toEqual({ id: 0, waxIsA: false });
    expect(waxPoolFor(pools, 'token.fusion:LSWAX')).toBeNull();
  });

  it('prices a day at the previous day\'s close and nothing before the pool\'s first trade', () => {
    const day = (d: number) => Date.UTC(2026, 5, d);
    // WAX is tokenA: the close is token per WAX, so 0.005 means 200 WAX per token.
    const candles = [
      { time: day(3), close: '0.004', volume: 12 },
      { time: day(1), close: '0.1', volume: 0 },
      { time: day(2), close: '0.005', volume: 3 },
      { time: day(4), close: '0.004', volume: 0 },
      { time: day(5), close: '0', volume: 5 },
    ];
    expect(candlePricesByDay(candles, true)).toEqual({ '2026-06-03': 200, '2026-06-04': 250, '2026-06-05': 250 });
    // WAX is tokenB: the close already is WAX per token.
    expect(candlePricesByDay([{ time: day(2), close: '1.5', volume: 1 }], false)).toEqual({ '2026-06-03': 1.5 });
    expect(candlePricesByDay([{ time: day(2), close: '1.5', volume: 0 }], false)).toEqual({});
  });

  it('uses a pool\'s closes only when they reproduce the prices that were saved', () => {
    const days = Array.from({ length: 12 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
    const saved = Object.fromEntries(days.map((d) => [d, 200]));
    const close = Object.fromEntries(days.map((d, i) => [d, i === 0 ? 260 : 201]));
    // One wild day does not matter; the typical difference is half a percent.
    expect(candlesAgree(close, saved)).toMatchObject({ ok: true, days: 12 });
    expect(candlesAgree(close, saved).median).toBeCloseTo(0.005, 6);
    // Typically 5% off: not the market the saved prices follow.
    expect(candlesAgree(Object.fromEntries(days.map((d) => [d, 210])), saved).ok).toBe(false);
    // Too few shared days to judge, and none at all.
    expect(candlesAgree(close, Object.fromEntries(days.slice(0, 9).map((d) => [d, 200])))).toMatchObject({ ok: false, days: 9 });
    expect(candlesAgree(close, {})).toEqual({ ok: false, days: 0, median: null });
  });

  it('falls back to the market close only where no price was saved or implied', () => {
    const trusted = new Set(['cheeseburger:CHEESE', 'hole.cheese:HOLE', 'eth.token:WAXUSDC']);
    const candle = { 'eth.token:WAXUSDC': 165, 'hole.cheese:HOLE': 9, 'scamtoken:SCAM': 1 };
    const derived = { ...candle, ...derivedPrices(cheeseDay, 2) };
    expect(dayPrices(trusted, { 'cheeseburger:CHEESE': 2 }, derived)).toEqual({ 'cheeseburger:CHEESE': 2, 'eth.token:WAXUSDC': 165, 'hole.cheese:HOLE': 4 });
    expect(dayPrices(trusted, { 'cheeseburger:CHEESE': 2, 'eth.token:WAXUSDC': 170 }, derived)['eth.token:WAXUSDC']).toBe(170);
  });

  it('picks the midnight snapshot, then the first of the day, then noon', () => {
    const slots = [{ date: '2026-09-12', t: 1 }, { date: '2026-09-12T12', t: 2 }, { date: '2026-09-13T00', t: 3 }, { date: '2026-09-13T12', t: 4 }, { date: '2026-09-14T12', t: 5 }];
    expect(pickLpSlot(slots, '2026-09-12')?.t).toBe(1);
    expect(pickLpSlot(slots, '2026-09-13')?.t).toBe(3);
    expect(pickLpSlot(slots, '2026-09-14')?.t).toBe(5);
    expect(pickLpSlot(slots, '2026-09-15')).toBeNull();
  });

  it('uses the nearest recorded RAM price, and none when the nearest is over a day away', () => {
    const samples = [{ t: T - 2 * HOUR, waxPerKb: 1024 }, { t: T + 5 * HOUR, waxPerKb: 2048 }];
    expect(ramPriceAt(samples, T)).toBe(1);
    expect(ramPriceAt(samples, T + 40 * HOUR)).toBeNull();
  });

  it('writes amounts and prices only, flags what it could not establish and never counts it as zero', () => {
    const alpha = mergeDeltas([[
      res(T - HOUR, 'alpha', 1000 - GIFTED_RAM_BYTES + 1000), stake(T - HOUR, 'alpha', 'alpha', 100),
      bal(T - HOUR, 'cheeseburger', 'CHEESE', 50), bal(T - HOUR, 'eosio.token', 'WAX', 10),
      bal(T - HOUR, 'swap.taco', 'CHEHOL', 4), bal(T - HOUR, 'lptoken.box', 'BOXZZZ', 2),
      bal(T + HOUR, 'cheeseburger', 'CHEESE', 9999),
    ]]).deltas;
    const day = rebuildDay({
      at: T,
      accounts: [
        { account: 'alpha', deltas: alpha, createdAt: T - 100 * HOUR, unreliable: [] },
        { account: 'beta', deltas: null, createdAt: T - 100 * HOUR, unreliable: [] },
        { account: 'gamma', deltas: alpha, createdAt: T - 100 * HOUR, unreliable: ['tokens'] },
        { account: 'newborn', deltas: [], createdAt: T + HOUR, unreliable: [] },
      ],
      lp: positionsFromLp(cheeseDay, holeDay, ['alpha', 'beta', 'gamma']),
      prices: { 'cheeseburger:CHEESE': 2, 'hole.cheese:HOLE': 4, 'eth.token:WAXUSDC': 300 },
      waxUsd: 0.01, ramPricePerByte: 0.5, nulledCheese: 1000,
    });
    const text = JSON.stringify(day);
    expect(text).not.toMatch(/"(wax|total|totals|byAsset|usd|value|exOwn)"/);
    expect(day.src).toBe('backfill');
    expect(isWritableRebuild(day)).toBe(true);
    // An account that did not exist yet is left out; held-token prices only.
    expect(day.accounts.map((a) => a.account)).toEqual(['alpha', 'beta', 'gamma']);
    expect(day.prices).toEqual({ 'cheeseburger:CHEESE': 2, 'hole.cheese:HOLE': 4 });
    expect(day.accounts[0].failed).toEqual([]);
    expect(day.accounts[1].failed).toEqual(['account', 'cheese', 'tokens']);
    expect(day.accounts[1].stake).toBeNull();
    // gamma: flagged by the live check, and these rows hold no resource record for it.
    expect(day.accounts[2].failed).toEqual(['tokens', 'account']);
    // A share pool with no snapshot row for that account is named as left out (gamma has none at all).
    expect(day.omitted).toEqual([OMITTED_ALCOR, 'alpha defibox:BOXZZZ', 'gamma defibox:BOXZZZ', 'gamma taco:CHEHOL'].sort());

    const valued = valueStored(JSON.parse(text));
    // alpha: 10 WAX + 50 CHEESE×2 + 100 staked + 2000 bytes×0.5 + pools (100×2+200) + (40×2+20×4) + (10×2+5×4) + (3×4)
    expect(valued.accounts[0].totals).toEqual({ liquid: 110, staked: 100, ram: 1000, pooled: 612, total: 1822 });
    expect(valued.partial).toBe(true);

    const point = historyPoint('2026-09-15', JSON.parse(text))!;
    expect(point.rebuilt).toBe(true);
    expect(point.gaps).toEqual({ beta: ['account', 'cheese', 'tokens'], gamma: ['tokens', 'account'] });
    expect(point.omitted).toContain(OMITTED_ALCOR);
    expect(isWritableRebuild({ ...day, prices: {} })).toBe(false);
  });

  it('rebuilds a day before liquidity was recorded at midnight, and skips a later day without a snapshot', () => {
    const slots = [{ date: '2026-09-12', t: 111 }, { date: '2026-09-14T00', t: 333 }];
    expect(rebuildMoment(slots, '2026-09-12', '2026-09-12')).toEqual({ at: 111, slot: slots[0] });
    expect(rebuildMoment(slots, '2025-03-01', '2026-09-12')).toEqual({ at: Date.UTC(2025, 2, 1), slot: null });
    expect(rebuildMoment(slots, '2026-09-13', '2026-09-12')).toBeNull();
  });

  it('marks a day before liquidity was recorded instead of failing it or showing pooled as zero', () => {
    const alpha = mergeDeltas([[
      res(T - HOUR, 'alpha', 1000 - GIFTED_RAM_BYTES + 1000), stake(T - HOUR, 'alpha', 'alpha', 100),
      bal(T - HOUR, 'cheeseburger', 'CHEESE', 50), bal(T - HOUR, 'eosio.token', 'WAX', 10), bal(T - HOUR, 'swap.taco', 'CHEHOL', 4),
    ]]).deltas;
    const day = rebuildDay({
      at: T, accounts: [{ account: 'alpha', deltas: alpha, createdAt: T - 100 * HOUR, unreliable: [] }],
      lp: LP_UNRECORDED, prices: { 'cheeseburger:CHEESE': 2 }, waxUsd: 0.01, ramPricePerByte: 0.5, nulledCheese: 1000,
    });
    expect(day.noLp).toBe(true);
    expect(day.omitted).toEqual([OMITTED_ALL_LP]);
    expect(day.accounts[0].failed).toEqual([]);
    expect(day.accounts[0].positions).toEqual([]);
    expect(JSON.stringify(day)).not.toMatch(/"(wax|total|totals|byAsset|usd|value|exOwn)"/);
    const point = historyPoint('2025-03-01', JSON.parse(JSON.stringify(day)))!;
    // 10 WAX + 50 CHEESE×2 + 100 staked + 2000 bytes×0.5; nothing pooled is counted.
    expect(point).toMatchObject({ noLp: true, rebuilt: true, gaps: {}, total: 1210, pooled: 0 });
    // A day with a snapshot is not marked.
    const later = rebuildDay({
      at: T, accounts: [{ account: 'alpha', deltas: alpha, createdAt: T - 100 * HOUR, unreliable: [] }],
      lp: positionsFromLp(cheeseDay, holeDay, ['alpha']), prices: { 'cheeseburger:CHEESE': 2 }, waxUsd: 0.01, ramPricePerByte: 0.5, nulledCheese: 1000,
    });
    expect(later.noLp).toBeUndefined();
    expect(historyPoint('2026-09-15', later)!.noLp).toBe(false);
  });

  it('passes the live check when any nearby instant matches and flags a real difference', () => {
    const rows = (cheese: number) => holdingsFromRows('alpha', [
      res(T, 'alpha', 600), stake(T, 'alpha', 'alpha', 100), bal(T, 'cheeseburger', 'CHEESE', cheese), bal(T, 'junk', 'JUNK', 1),
    ]);
    const live = {
      account: 'alpha', failed: [], staleTokens: false, positions: [],
      liquid: [{ contract: 'cheeseburger', symbol: 'CHEESE', qty: 55 }, { contract: 'junk', symbol: 'JUNK', qty: 7 }],
      stake: { cpu: 100, net: 0, toOthers: 0, unstaking: 0 }, ram: { quota: 600 + GIFTED_RAM_BYTES, usage: 12 },
    };
    const counted = new Set(['cheeseburger:CHEESE']);
    // The balance moved while the reading was taken: one of the instants matches.
    expect(compareWithLive([rows(50), rows(55)], live, counted)).toEqual([]);
    // The unpriced token differs but is not counted, so it is not compared.
    const bad = compareWithLive([rows(50)], live, counted);
    expect(bad).toEqual([{ account: 'alpha', part: 'cheese', what: 'cheeseburger:CHEESE', rebuilt: 50, live: 55 }]);
    expect(compareWithLive([rows(55)], { ...live, stake: { ...live.stake, cpu: 101 } }, counted).map((m) => m.what)).toEqual(['stake.cpu']);
  });
});
