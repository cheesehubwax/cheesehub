import { describe, expect, test } from 'bun:test';
import {
  BASE_CAPITAL_UNITS,
  BUY_INTERVAL_MS,
  BUY_RETRY_MS,
  DEFAULT_POLICY,
  formatCheese,
  parseAssetUnits,
  parseWaxPerCheese,
  planBuyCycle,
  planSale,
  quoteBuy,
  quoteSell,
  shouldClaimVotes,
  splitExcessProfit,
  tierForReserve,
  type PolicyConfig,
  type Tranche,
} from './policy';

const WAX = 100_000_000n;
const NOW = 1_800_000_000_000;
const MARKET = { ramBytes: 127_540_593_506n, quoteWaxE8: 5_411_257_987_673_888n };
const RATE = parseWaxPerCheese('1.4516');
const recentClaim = NOW - 60 * 60 * 1000;

const buyInput = (overrides: Partial<Parameters<typeof planBuyCycle>[0]> = {}) => ({
  nowMs: NOW,
  lastBuyAtMs: null,
  walletCheeseUnits: BASE_CAPITAL_UNITS,
  liquidWaxE8: 300n * WAX,
  waxPerCheeseE8: RATE,
  market: MARKET,
  lastVoteClaimAtMs: recentClaim,
  ...overrides,
});

const tranche = (overrides: Partial<Tranche> = {}): Tranche => ({
  id: 'first',
  bytes: 1_000_000n,
  costBasisUnits: 1_000_000n,
  boughtAtMs: NOW - 1000,
  buyTxId: 'a'.repeat(64),
  ...overrides,
});

const simpleMarket = { ramBytes: 100_000_000n, quoteWaxE8: 1_000n * WAX };
const simpleRate = parseWaxPerCheese('1');
const noFees: PolicyConfig = {
  ...DEFAULT_POLICY,
  buySpreadBps: 0n,
  buySlippageBps: 0n,
  ramNetworkFeeBps: 0n,
  sellSpreadBps: 0n,
  sellHaircutBps: 0n,
  reserveBufferBps: 0n,
};

describe('integer assets and RAM quotes', () => {
  test('chain assets and rates retain their exact precision', () => {
    expect(parseAssetUnits('5000.0000 CHEESE', 'CHEESE', 4)).toBe(BASE_CAPITAL_UNITS);
    expect(parseAssetUnits('100.00000001 WAX', 'WAX', 8)).toBe(10_000_000_001n);
    expect(parseAssetUnits('127540593506 RAM', 'RAM', 0)).toBe(127_540_593_506n);
    expect(parseWaxPerCheese('1.33329999999999993')).toBe(133_330_000n);
    expect(formatCheese(150_000n)).toBe('15.0000 CHEESE');
    expect(() => parseAssetUnits('1.000 CHEESE', 'CHEESE', 4)).toThrow();
  });

  test('Bancor buy quote uses input after fees and increasing the input has diminishing bytes', () => {
    const first = quoteBuy(1_000_000n, 300n * WAX, simpleRate, simpleMarket, noFees);
    expect(first.grossWaxE8).toBe(100n * WAX);
    expect(first.bytes).toBe(9_090_909n);
    const double = quoteBuy(2_000_000n, 300n * WAX, simpleRate, simpleMarket, noFees);
    expect(double.bytes).toBe(16_666_666n);
    expect(double.bytes).toBeLessThan(first.bytes * 2n);
  });

  test('sale quote applies the exact 1% haircut and 0.5% spread', () => {
    const quote = quoteSell(1_000_000n, simpleRate, simpleMarket);
    expect(quote.grossWaxE8).toBe(10n * WAX);
    expect(quote.payoutUnits).toBe(98_505n); // 9.8505 CHEESE
  });
});

describe('buy scheduling, vote claims and reserve tiers', () => {
  test('successful-buy interval is exactly 72 hours', () => {
    const lastBuyAtMs = NOW - BUY_INTERVAL_MS;
    expect(planBuyCycle(buyInput({ lastBuyAtMs: lastBuyAtMs + 1 }))).toMatchObject({ action: 'wait', reason: 'cooldown', nextCheckAtMs: NOW + 1 });
    expect(planBuyCycle(buyInput({ lastBuyAtMs }))).toMatchObject({ action: 'buy', nextCheckAtMs: NOW + BUY_INTERVAL_MS });
  });

  test('reserve tiers are 100, 50, 25 and 15 CHEESE at the agreed boundaries', () => {
    expect(tierForReserve(300n * WAX)).toBe(1_000_000n);
    expect(tierForReserve(200n * WAX)).toBe(500_000n);
    expect(tierForReserve(150n * WAX)).toBe(250_000n);
    expect(tierForReserve(125n * WAX)).toBe(150_000n);
    expect(tierForReserve(11_499_999_999n)).toBeNull();
    expect(planBuyCycle(buyInput({ liquidWaxE8: 125n * WAX }))).toMatchObject({ action: 'buy', cheeseUnits: 150_000n });
  });

  test('a 15 CHEESE buy at 115 WAX defers rather than breaching the 100 WAX floor', () => {
    const decision = planBuyCycle(buyInput({ liquidWaxE8: 115n * WAX }));
    expect(decision).toEqual({ action: 'wait', reason: 'reserve', nextCheckAtMs: NOW + BUY_RETRY_MS });
  });

  test('a deferred purchase retries in 24 hours and does not create a buy', () => {
    expect(planBuyCycle(buyInput({ liquidWaxE8: 114n * WAX }))).toEqual({ action: 'wait', reason: 'reserve', nextCheckAtMs: NOW + BUY_RETRY_MS });
    expect(planBuyCycle(buyInput({ walletCheeseUnits: 999_999n }))).toEqual({ action: 'wait', reason: 'balance', nextCheckAtMs: NOW + BUY_RETRY_MS });
  });

  test('vote rewards are claimed only when a buy is due and at least 24 hours elapsed', () => {
    expect(shouldClaimVotes(NOW, null)).toBe(true);
    expect(shouldClaimVotes(NOW, NOW - BUY_RETRY_MS + 1)).toBe(false);
    expect(shouldClaimVotes(NOW, NOW - BUY_RETRY_MS)).toBe(true);
    expect(planBuyCycle(buyInput({ lastBuyAtMs: NOW - BUY_INTERVAL_MS + 1, lastVoteClaimAtMs: null }))).toMatchObject({ action: 'wait', reason: 'cooldown' });
    expect(planBuyCycle(buyInput({ lastVoteClaimAtMs: null }))).toEqual({ action: 'claim-votes', nextCheckAtMs: NOW });
    expect(() => shouldClaimVotes(NOW, null, BUY_RETRY_MS - 1)).toThrow();
  });
});

describe('FIFO profitable sales and liquidity protection', () => {
  test('the 1% hurdle rejects 0.9999 CHEESE profit but accepts exactly 1%', () => {
    // With no fees, 1,010,000 bytes return 10.1000 CHEESE on a 10 CHEESE basis.
    const input = {
      tranches: [tranche({ bytes: 1_010_000n, costBasisUnits: 100_000n })],
      contractCheesePoolUnits: 30_000_000n,
      waxPerCheeseE8: simpleRate,
      market: simpleMarket,
      config: noFees,
    };
    expect(planSale(input)).toMatchObject({ action: 'sell', payoutUnits: 101_000n, profitUnits: 1000n });
    expect(planSale({ ...input, tranches: [tranche({ bytes: 1_009_999n, costBasisUnits: 100_000n })] })).toEqual({ action: 'hold', reason: 'not-profitable' });
  });

  test('an unprofitable oldest tranche blocks a profitable later tranche', () => {
    const later = tranche({ id: 'later', bytes: 2_000_000n, costBasisUnits: 100_000n });
    const input = {
      tranches: [tranche({ bytes: 1000n, costBasisUnits: 1_000_000n }), later],
      contractCheesePoolUnits: 30_000_000n,
      waxPerCheeseE8: simpleRate,
      market: simpleMarket,
      config: noFees,
    };
    expect(planSale(input)).toEqual({ action: 'hold', reason: 'not-profitable' });
  });

  test('a partial sale leaves at least 100 CHEESE in the contract and preserves remaining basis', () => {
    const input = {
      tranches: [tranche({ bytes: 500_000_000n, costBasisUnits: 1_000_000n })],
      contractCheesePoolUnits: 30_000_000n, // 3,000 CHEESE -> 2,900 maximum payout
      waxPerCheeseE8: simpleRate,
      market: simpleMarket,
      config: { ...noFees, maxSellBytes: 500_000_000n },
    };
    const decision = planSale(input);
    expect(decision).toMatchObject({ action: 'sell', payoutUnits: 29_000_000n });
    if (decision.action !== 'sell') throw new Error('expected sale');
    expect(decision.costBasisUnits).toBe((1_000_000n * decision.bytes + 500_000_000n - 1n) / 500_000_000n);
    expect(decision.payoutUnits).toBeLessThanOrEqual(29_000_000n);
    expect(decision.remainingTranches).toHaveLength(1);
    expect(decision.remainingTranches[0]!.costBasisUnits).toBe(1_000_000n - decision.costBasisUnits);
    expect(decision.remainingTranches[0]!.bytes).toBe(500_000_000n - decision.bytes);
  });

  test('pool floor, minimum size and disabled sales fail closed', () => {
    const base = {
      tranches: [tranche({ costBasisUnits: 10_000n })],
      contractCheesePoolUnits: 1_000_000n,
      waxPerCheeseE8: simpleRate,
      market: simpleMarket,
      config: noFees,
    };
    expect(planSale(base)).toEqual({ action: 'hold', reason: 'pool-floor' });
    expect(planSale({ ...base, config: { ...noFees, minSellBytes: 2_000_000n }, contractCheesePoolUnits: 30_000_000n })).toEqual({ action: 'hold', reason: 'minimum-size' });
    expect(planSale({ ...base, config: { ...noFees, sellsEnabled: false } })).toEqual({ action: 'hold', reason: 'disabled' });
  });
});

describe('50/50 distribution above working capital', () => {
  test('10.0001 CHEESE excess splits exactly and retains 5,000 CHEESE', () => {
    const split = splitExcessProfit(BASE_CAPITAL_UNITS + 100_001n);
    expect(split.retainedUnits).toBe(BASE_CAPITAL_UNITS);
    expect(split.nulledUnits).toBe(50_001n);
    expect(split.xcheeseUnits).toBe(50_000n);
    expect(split.transfers).toEqual([
      { to: 'eosio.null', units: 50_001n, quantity: '5.0001 CHEESE', memo: 'RAM trading profit nulled' },
      { to: 'xcheeseliqst', units: 50_000n, quantity: '5.0000 CHEESE', memo: 'RAM trading profit to xCHEESE liquidity' },
    ]);
  });

  test('no excess creates no transfers and an odd unit goes to null', () => {
    expect(splitExcessProfit(BASE_CAPITAL_UNITS).transfers).toEqual([]);
    expect(splitExcessProfit(BASE_CAPITAL_UNITS - 1n).transfers).toEqual([]);
    expect(splitExcessProfit(BASE_CAPITAL_UNITS + 1n).transfers).toEqual([
      { to: 'eosio.null', units: 1n, quantity: '0.0001 CHEESE', memo: 'RAM trading profit nulled' },
    ]);
  });
});
