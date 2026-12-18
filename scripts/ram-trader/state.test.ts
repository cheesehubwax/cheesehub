import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BUY_INTERVAL_MS,
  BUY_RETRY_MS,
  costBasisForBytes,
  parseWaxPerCheese,
  planBuyCycle,
  planSale,
} from './policy';
import {
  abandonPending,
  applyConfirmedBuy,
  applyConfirmedDistribution,
  applyConfirmedPowerup,
  applyConfirmedSale,
  applyConfirmedVoteClaim,
  applyDeferredBuy,
  beginPending,
  createInitialState,
  isBuyCheckDue,
  parseState,
  realisedProfitUnits,
  serializeState,
  StateError,
  validateState,
  type TraderState,
} from './state';

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60 * 1000;
const MARKET = { ramBytes: 127_540_593_506n, quoteWaxE8: 5_411_257_987_673_888n };
const RATE = parseWaxPerCheese('1.4516');
const tx = (n: number) => n.toString(16).padStart(64, '0');
const receipt = (n: number, blockTimeMs: number) => ({ txId: tx(n), blockTimeMs, irreversible: true as const });

const buy = (state: TraderState, n: number, at: number, cheeseUnits = 1_000_000n, bytes = 300_000n) =>
  applyConfirmedBuy(state, { ...receipt(n, at), cheeseUnits, bytes });

const withTwoBuys = () => buy(buy(createInitialState('ramtrader.gm'), 1, NOW), 2, NOW + BUY_INTERVAL_MS, 500_000n, 160_000n);

describe('confirmed buys', () => {
  test('a new ledger is empty and due for its first buy check', () => {
    const state = createInitialState('ramtrader.gm');
    expect(state.tranches).toEqual([]);
    expect(state.lastSuccessfulBuyAtMs).toBeNull();
    expect(isBuyCheckDue(state, NOW)).toBe(true);
    expect(() => createInitialState('Not.Valid!')).toThrow(StateError);
  });

  test('records the confirmed amounts and starts the 72-hour timer from the block time', () => {
    const state = buy(createInitialState('ramtrader.gm'), 1, NOW, 999_900n, 301_234n);
    expect(state.tranches).toEqual([
      { id: tx(1), buyTxId: tx(1), bytes: 301_234n, costBasisUnits: 999_900n, boughtAtMs: NOW },
    ]);
    expect(state.lastSuccessfulBuyAtMs).toBe(NOW);
    expect(state.nextBuyCheckAtMs).toBe(NOW + 72 * HOUR);
    expect(isBuyCheckDue(state, NOW + 72 * HOUR - 1)).toBe(false);
    expect(isBuyCheckDue(state, NOW + 72 * HOUR)).toBe(true);
    expect(state.totals).toMatchObject({ buyCount: 1, boughtUnits: 999_900n, bytesBought: 301_234n });
  });

  test('a deferred buy re-checks in 24 hours without moving the last successful buy', () => {
    const bought = buy(createInitialState('ramtrader.gm'), 1, NOW);
    const due = NOW + 72 * HOUR;
    const deferred = applyDeferredBuy(bought, due);
    expect(deferred.nextBuyCheckAtMs).toBe(due + 24 * HOUR);
    expect(deferred.nextBuyCheckAtMs).toBe(due + BUY_RETRY_MS);
    expect(deferred.lastSuccessfulBuyAtMs).toBe(NOW);
    const later = buy(deferred, 2, due + 24 * HOUR + 5);
    expect(later.nextBuyCheckAtMs).toBe(due + 24 * HOUR + 5 + 72 * HOUR);
  });

  test('the same transaction can never be recorded twice', () => {
    const state = buy(createInitialState('ramtrader.gm'), 1, NOW);
    expect(() => buy(state, 1, NOW + BUY_INTERVAL_MS)).toThrow('already recorded');
    expect(() => applyConfirmedSale(state, { ...receipt(1, NOW + 1), bytes: 1024n, payoutUnits: 5n })).toThrow('already recorded');
  });

  test('rejects unconfirmed, malformed or out-of-order receipts and leaves the input untouched', () => {
    const state = buy(createInitialState('ramtrader.gm'), 1, NOW);
    const before = serializeState(state);
    expect(() => applyConfirmedBuy(state, { ...receipt(2, NOW + 1), irreversible: false as unknown as true, cheeseUnits: 1n, bytes: 1n }))
      .toThrow('irreversible');
    expect(() => applyConfirmedBuy(state, { txId: 'abc', blockTimeMs: NOW + 1, irreversible: true, cheeseUnits: 1n, bytes: 1n })).toThrow(StateError);
    expect(() => buy(state, 2, NOW + 1, 0n)).toThrow(StateError);
    expect(() => buy(state, 2, NOW + 1, 1_000_000n, 0n)).toThrow(StateError);
    expect(() => buy(state, 2, NOW - 1)).toThrow('older');
    expect(serializeState(state)).toBe(before);
  });
});

describe('confirmed sales', () => {
  test('a full sale removes the oldest tranche and books its profit', () => {
    const state = applyConfirmedSale(withTwoBuys(), { ...receipt(9, NOW + 100 * HOUR), bytes: 300_000n, payoutUnits: 1_012_345n });
    expect(state.tranches.map((t) => t.id)).toEqual([tx(2)]);
    expect(realisedProfitUnits(state)).toBe(12_345n);
    expect(state.totals).toMatchObject({ saleCount: 1, soldUnits: 1_012_345n, bytesSold: 300_000n, soldCostBasisUnits: 1_000_000n });
    // A sale makes a replacement buy due, without inventing a successful buy.
    expect(state.lastSuccessfulBuyAtMs).toBe(NOW + BUY_INTERVAL_MS);
    expect(state.nextBuyCheckAtMs).toBe(NOW + 100 * HOUR);
  });

  test('a partial sale keeps the remaining bytes and cost basis on the same tranche', () => {
    const state = applyConfirmedSale(withTwoBuys(), { ...receipt(9, NOW + 100 * HOUR), bytes: 100_000n, payoutUnits: 340_000n });
    // 1,000,000 * 100,000 / 300,000 = 333,333.33 -> 333,334 released (rounded up).
    expect(state.tranches[0]).toMatchObject({ id: tx(1), bytes: 200_000n, costBasisUnits: 666_666n, boughtAtMs: NOW });
    expect(state.tranches[1]).toMatchObject({ id: tx(2), bytes: 160_000n, costBasisUnits: 500_000n });
    expect(realisedProfitUnits(state)).toBe(340_000n - 333_334n);
    const rest = applyConfirmedSale(state, { ...receipt(10, NOW + 101 * HOUR), bytes: 200_000n, payoutUnits: 700_000n });
    expect(rest.totals.soldCostBasisUnits).toBe(1_000_000n);
    expect(rest.tranches.map((t) => t.id)).toEqual([tx(2)]);
  });

  test('confirmed bytes spanning two tranches are released oldest first', () => {
    const state = applyConfirmedSale(withTwoBuys(), { ...receipt(9, NOW + 100 * HOUR), bytes: 380_000n, payoutUnits: 1_300_000n });
    expect(state.tranches).toEqual([
      { id: tx(2), buyTxId: tx(2), bytes: 80_000n, costBasisUnits: 250_000n, boughtAtMs: NOW + BUY_INTERVAL_MS },
    ]);
    expect(state.totals.soldCostBasisUnits).toBe(1_250_000n);
  });

  test('a sale larger than the ledger is refused', () => {
    expect(() => applyConfirmedSale(withTwoBuys(), { ...receipt(9, NOW + 100 * HOUR), bytes: 460_001n, payoutUnits: 1n }))
      .toThrow('larger than the RAM recorded');
  });

  test('a confirmed sale matching the policy plan leaves exactly the planned tranches', () => {
    const quote = planBuyCycle({
      nowMs: NOW, lastBuyAtMs: null, walletCheeseUnits: 50_000_000n, liquidWaxE8: 2_000n * 100_000_000n,
      waxPerCheeseE8: RATE, market: MARKET, lastVoteClaimAtMs: NOW - HOUR,
    });
    if (quote.action !== 'buy') throw new Error('expected a buy');
    const held = buy(createInitialState('ramtrader.gm'), 1, NOW, quote.cheeseUnits, quote.quote.bytes);
    // RAM 10% dearer and a pool that can only pay 50 CHEESE above its floor: a partial sale.
    const richer = { ramBytes: MARKET.ramBytes, quoteWaxE8: (MARKET.quoteWaxE8 * 11n) / 10n };
    const plan = planSale({ tranches: held.tranches, contractCheesePoolUnits: 1_500_000n, waxPerCheeseE8: RATE, market: richer });
    if (plan.action !== 'sell') throw new Error('expected a sale');
    expect(plan.bytes).toBeLessThan(quote.quote.bytes);
    const sold = applyConfirmedSale(held, { ...receipt(2, NOW + HOUR), bytes: plan.bytes, payoutUnits: plan.payoutUnits });
    expect(sold.tranches).toEqual(plan.remainingTranches);
    expect(realisedProfitUnits(sold)).toBe(plan.profitUnits);
  });

  test('a partial sale always leaves cost basis on the bytes that remain', () => {
    expect(costBasisForBytes({ bytes: 10n, costBasisUnits: 3n }, 9n)).toBe(2n);
    expect(costBasisForBytes({ bytes: 10n, costBasisUnits: 3n }, 10n)).toBe(3n);
    expect(() => costBasisForBytes({ bytes: 10n, costBasisUnits: 3n }, 11n)).toThrow();
  });
});

describe('profit distribution', () => {
  test('adds each confirmed half to the lifetime totals', () => {
    let state = applyConfirmedDistribution(withTwoBuys(), { ...receipt(20, NOW + HOUR), nulledUnits: 6_173n, xcheeseUnits: 6_172n });
    state = applyConfirmedDistribution(state, { ...receipt(21, NOW + 2 * HOUR), nulledUnits: 50n, xcheeseUnits: 50n });
    expect(state.totals).toMatchObject({ distributionCount: 2, nulledUnits: 6_223n, xcheeseUnits: 6_222n });
    expect(state.tranches).toEqual(withTwoBuys().tranches);
  });

  test('a single odd unit goes to eosio.null and any other split is refused', () => {
    const state = applyConfirmedDistribution(withTwoBuys(), { ...receipt(20, NOW + HOUR), nulledUnits: 1n, xcheeseUnits: 0n });
    expect(state.totals).toMatchObject({ nulledUnits: 1n, xcheeseUnits: 0n });
    for (const [nulledUnits, xcheeseUnits] of [[5n, 6n], [7n, 5n], [0n, 0n]] as const) {
      expect(() => applyConfirmedDistribution(withTwoBuys(), { ...receipt(20, NOW + HOUR), nulledUnits, xcheeseUnits })).toThrow(StateError);
    }
  });
});

describe('pending transactions', () => {
  const pending = { kind: 'buy' as const, txId: tx(5), createdAtMs: NOW, expiresAtMs: NOW + 120_000 };

  test('an unresolved transaction blocks every other action', () => {
    const state = beginPending(withTwoBuys(), pending);
    expect(() => beginPending(state, { ...pending, txId: tx(6) })).toThrow('must be resolved first');
    expect(() => applyDeferredBuy(state, NOW)).toThrow('must be resolved first');
    expect(() => buy(state, 6, NOW + 4 * BUY_INTERVAL_MS)).toThrow('must be resolved first');
    expect(() => applyConfirmedSale(state, { ...receipt(5, NOW + 4 * BUY_INTERVAL_MS), bytes: 1024n, payoutUnits: 1n }))
      .toThrow('must be resolved first');
  });

  test('its own confirmed receipt clears it', () => {
    const state = buy(beginPending(withTwoBuys(), pending), 5, NOW + 2 * BUY_INTERVAL_MS);
    expect(state.pending).toBeNull();
    expect(state.tranches).toHaveLength(3);
  });

  test('it is dropped only once its expiry is irreversible', () => {
    const state = beginPending(withTwoBuys(), pending);
    expect(() => abandonPending(state, tx(5), pending.expiresAtMs)).toThrow('could still execute');
    expect(() => abandonPending(state, tx(6), pending.expiresAtMs + 1)).toThrow('no matching');
    const cleared = abandonPending(state, tx(5), pending.expiresAtMs + 1);
    expect(cleared.pending).toBeNull();
    expect(cleared.tranches).toEqual(withTwoBuys().tranches);
    expect(cleared.processedTxIds).not.toContain(tx(5));
  });

  test('a confirmed vote claim changes no balances', () => {
    const start = beginPending(withTwoBuys(), { ...pending, kind: 'claim-votes' });
    const state = applyConfirmedVoteClaim(start, receipt(5, NOW + HOUR));
    expect(state.pending).toBeNull();
    expect(state.totals).toEqual(withTwoBuys().totals);
    expect(state.nextBuyCheckAtMs).toBe(withTwoBuys().nextBuyCheckAtMs);
  });

  test('a transaction that is already recorded cannot become pending again', () => {
    expect(() => beginPending(withTwoBuys(), { ...pending, txId: tx(1) })).toThrow('already recorded');
  });
});

describe('CPU top-ups', () => {
  const pending = { kind: 'powerup' as const, txId: tx(7), createdAtMs: NOW, expiresAtMs: NOW + 60_000 };

  test('a confirmed top-up is recorded as a cost and touches no RAM lot, profit or buy timer', () => {
    const before = withTwoBuys();
    const state = applyConfirmedPowerup(beginPending(before, pending), { ...receipt(7, NOW + 80 * HOUR), cheeseUnits: 100n });
    expect(state.pending).toBeNull();
    expect(state.lastPowerupAtMs).toBe(NOW + 80 * HOUR);
    expect(state.totals).toEqual({ ...before.totals, powerupCount: 1, powerupUnits: 100n });
    expect(state.tranches).toEqual(before.tranches);
    expect(state.nextBuyCheckAtMs).toBe(before.nextBuyCheckAtMs);
    expect(realisedProfitUnits(state)).toBe(realisedProfitUnits(before));
    expect(parseState(serializeState(state))).toEqual(state);
  });

  test('it cannot be recorded twice, with no amount, or as another kind of transaction', () => {
    const state = applyConfirmedPowerup(withTwoBuys(), { ...receipt(7, NOW + 80 * HOUR), cheeseUnits: 100n });
    expect(() => applyConfirmedPowerup(state, { ...receipt(7, NOW + 90 * HOUR), cheeseUnits: 100n })).toThrow('already recorded');
    expect(() => applyConfirmedPowerup(state, { ...receipt(8, NOW + 79 * HOUR), cheeseUnits: 100n })).toThrow('cannot be older');
    expect(() => applyConfirmedPowerup(withTwoBuys(), { ...receipt(7, NOW), cheeseUnits: 0n })).toThrow(StateError);
    expect(() => buy(beginPending(withTwoBuys(), pending), 7, NOW + 4 * BUY_INTERVAL_MS)).toThrow('must be resolved first');
  });
});

describe('ledgers written before CPU top-ups existed', () => {
  const v1 = readFileSync(join(import.meta.dir, 'fixtures', 'ledger-v1.json'), 'utf8');

  test('a version 1 file is read with every lot, total and pending marker intact and no top-ups', () => {
    const state = parseState(v1);
    expect(state.version).toBe(2);
    expect(state.tranches.map((tranche) => [tranche.bytes, tranche.costBasisUnits])).toEqual([[236_000n, 702_380n], [330_000n, 1_000_000n]]);
    expect(state.totals).toMatchObject({ buyCount: 2, saleCount: 1, soldUnits: 310_000n, nulledUnits: 3n, xcheeseUnits: 2n, powerupCount: 0, powerupUnits: 0n });
    expect(state.pending?.kind).toBe('sell');
    expect(state.lastPowerupAtMs).toBeNull();
    expect(JSON.parse(serializeState(state)).version).toBe(2);
    expect(parseState(serializeState(state))).toEqual(state);
  });

  test('a version 1 file that was edited or given newer fields is still refused', () => {
    const change = (edit: (json: Record<string, any>) => void) => {
      const json = JSON.parse(v1);
      edit(json);
      return JSON.stringify(json);
    };
    expect(() => parseState(change((j) => { j.tranches[0].costBasisUnits = '702381'; }))).toThrow(StateError);
    expect(() => parseState(change((j) => { j.nextBuyCheckAtMs += 1; }))).toThrow('checksum');
    expect(() => parseState(change((j) => { j.lastPowerupAtMs = null; }))).toThrow('unexpected field');
    expect(() => parseState(change((j) => { j.version = 2; }))).toThrow('missing');
  });
});

describe('file format', () => {
  const full = () => {
    let state = applyConfirmedSale(withTwoBuys(), { ...receipt(9, NOW + 100 * HOUR), bytes: 100_000n, payoutUnits: 340_000n });
    state = applyConfirmedDistribution(state, { ...receipt(20, NOW + 101 * HOUR), nulledUnits: 3_333n, xcheeseUnits: 3_333n });
    return beginPending(state, { kind: 'sell', txId: tx(30), createdAtMs: NOW, expiresAtMs: NOW + 60_000 });
  };

  test('round-trips every field exactly, including amounts beyond floating-point range', () => {
    const state = buy(full().pending ? abandonPending(full(), tx(30), NOW + 60_001) : full(), 40, NOW + 9 * BUY_INTERVAL_MS, 9_007_199_254_740_993n, 2n ** 70n);
    expect(parseState(serializeState(state))).toEqual(state);
    expect(parseState(serializeState(full()))).toEqual(full());
    expect(parseState(serializeState(createInitialState('a.b')))).toEqual(createInitialState('a.b'));
  });

  const edited = (change: (json: Record<string, any>) => void) => {
    const json = JSON.parse(serializeState(full()));
    change(json);
    return JSON.stringify(json);
  };

  test('refuses truncated, edited, extended or unknown-version files', () => {
    const text = serializeState(full());
    expect(() => parseState(text.slice(0, text.length - 40))).toThrow('not valid JSON');
    expect(() => parseState('')).toThrow(StateError);
    expect(() => parseState('[]')).toThrow(StateError);
    expect(() => parseState(edited((j) => { j.totals.nulledUnits = '3334'; j.totals.xcheeseUnits = '3334'; }))).toThrow('checksum');
    expect(() => parseState(edited((j) => { j.nextBuyCheckAtMs += 1; }))).toThrow('checksum');
    expect(() => parseState(edited((j) => { j.tranches[0].bytes = '200001'; }))).toThrow('do not balance');
    expect(() => parseState(edited((j) => { j.tranches.pop(); }))).toThrow('do not balance');
    expect(() => parseState(edited((j) => { j.extra = 1; }))).toThrow('unexpected field');
    expect(() => parseState(edited((j) => { delete j.pending; }))).toThrow('missing');
    expect(() => parseState(edited((j) => { j.version = 3; }))).toThrow('unsupported state version');
    expect(() => parseState(edited((j) => { j.version = 1; }))).toThrow('unexpected field');
    expect(() => parseState(edited((j) => { delete j.lastPowerupAtMs; }))).toThrow('missing');
    expect(() => parseState(edited((j) => { j.totals.powerupUnits = '1'; }))).toThrow('without its time');
    expect(() => parseState(edited((j) => { j.totals.boughtUnits = 1500000; }))).toThrow('whole-number string');
    expect(() => parseState(edited((j) => { j.totals.boughtUnits = '01500000'; }))).toThrow('whole-number string');
    expect(() => parseState(edited((j) => { j.totals.boughtUnits = '-1'; }))).toThrow('whole-number string');
    expect(() => parseState(edited((j) => { j.processedTxIds.push(j.processedTxIds[0]); }))).toThrow('recorded twice');
  });

  test('validation catches a ledger whose totals disagree with its tranches', () => {
    const state = withTwoBuys();
    state.totals.boughtUnits += 1n;
    expect(() => validateState(state)).toThrow('cost basis does not balance');
    expect(() => serializeState(state)).toThrow(StateError);
  });
});
