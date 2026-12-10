import { describe, expect, test } from 'bun:test';
import {
  BASE_CAPITAL_UNITS,
  BUY_INTERVAL_MS,
  BUY_RETRY_MS,
  DEFAULT_POLICY,
  formatCheese,
  parseAssetUnits,
  parseWaxPerCheese,
  payoutBounds,
  planBuyCycle,
  planPowerup,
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
const THRESHOLD_BYTES = 1_020_306n;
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

  test('sale quote gives a cautious payout (haircut and spread) and an upper bound (haircut only)', () => {
    const quote = quoteSell(1_000_000n, simpleRate, simpleMarket);
    // Bancor proceeds: 1,000,000 * 1,000 WAX / 101,000,000 bytes, rounded down.
    expect(quote.grossWaxE8).toBe(990_099_009n);
    // 9.9009 CHEESE -> 1% haircut -> 0.5% spread, each rounded down.
    expect(quote.payoutUnits).toBe(97_527n);
    // Spot value 10 WAX at a rate one unit lower, 1% haircut only, rounded up.
    expect(quote.maxPayoutUnits).toBe(99_001n);
  });

  test('a confirmed sale falls inside the quoted payout range', () => {
    // Transaction 243095b3…6727: 211.88294440 WAX sellram proceeds paid 146.9075 CHEESE while
    // Alcor pool 1252 held 145,595.6021 CHEESE and 207,890.87073833 WAX.
    const grossWaxE8 = 21_188_294_440n;
    const paid = 1_469_075n;
    const rate = (20_789_087_073_833n * 10_000n + 1_455_956_021n - 1n) / 1_455_956_021n;
    const bounds = payoutBounds(grossWaxE8, grossWaxE8, rate);
    expect(bounds.payoutUnits).toBeLessThanOrEqual(paid);
    expect(bounds.maxPayoutUnits).toBeGreaterThanOrEqual(paid);
    expect(bounds.maxPayoutUnits - paid).toBeLessThanOrEqual(2n);
    expect(paid - bounds.payoutUnits).toBeLessThan(paid / 100n);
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
  test('the 1% hurdle rejects a payout one unit short and accepts exactly 1%', () => {
    // With no fees, 1,020,306 bytes return 10.1000 CHEESE on a 10 CHEESE basis; one byte less returns 10.0999.
    const input = {
      tranches: [tranche({ bytes: THRESHOLD_BYTES, costBasisUnits: 100_000n })],
      contractCheesePoolUnits: 30_000_000n,
      waxPerCheeseE8: simpleRate,
      market: simpleMarket,
      config: noFees,
    };
    expect(planSale(input)).toMatchObject({ action: 'sell', payoutUnits: 101_000n, profitUnits: 1000n });
    expect(quoteSell(THRESHOLD_BYTES - 1n, simpleRate, simpleMarket, noFees).payoutUnits).toBe(100_999n);
    expect(planSale({ ...input, tranches: [tranche({ bytes: THRESHOLD_BYTES - 1n, costBasisUnits: 100_000n })] })).toEqual({ action: 'hold', reason: 'not-profitable' });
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
    const total = 10_000_000_000n; // worth about 4,243 CHEESE at a rate of 1
    const input = {
      tranches: [tranche({ bytes: total, costBasisUnits: 1_000_000n })],
      contractCheesePoolUnits: 30_000_000n, // 3,000 CHEESE -> 2,900 maximum payout
      waxPerCheeseE8: simpleRate,
      market: MARKET,
      config: { ...DEFAULT_POLICY, maxSellBytes: total },
    };
    const decision = planSale(input);
    if (decision.action !== 'sell') throw new Error('expected sale');
    // Even the highest possible payout stays within the pool above the floor...
    expect(decision.maxPayoutUnits).toBeLessThanOrEqual(29_000_000n);
    expect(decision.payoutUnits).toBeLessThan(decision.maxPayoutUnits);
    // ...and it is the largest such sale: one more byte could breach the floor.
    expect(quoteSell(decision.bytes + 1n, simpleRate, MARKET).maxPayoutUnits).toBeGreaterThan(29_000_000n);
    expect(decision.costBasisUnits).toBe((1_000_000n * decision.bytes + total - 1n) / total);
    expect(decision.remainingTranches).toHaveLength(1);
    expect(decision.remainingTranches[0]!.costBasisUnits).toBe(1_000_000n - decision.costBasisUnits);
    expect(decision.remainingTranches[0]!.bytes).toBe(total - decision.bytes);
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

describe('CPU top-up through CHEESEUp', () => {
  const HOUR = 60 * 60 * 1000;
  const base = { nowMs: NOW, cpuAvailableUs: 5_999n, lastPowerupAtMs: null, walletCheeseUnits: BASE_CAPITAL_UNITS };

  test('below 6,000 microseconds of CPU it sends 0.0100 CHEESE; at or above it does nothing', () => {
    expect(planPowerup(base)).toEqual({ action: 'powerup', cheeseUnits: 100n });
    expect(planPowerup({ ...base, cpuAvailableUs: 0n })).toEqual({ action: 'powerup', cheeseUnits: 100n });
    expect(planPowerup({ ...base, cpuAvailableUs: 6_000n })).toEqual({ action: 'none', reason: 'cpu-ok' });
  });

  test('at most one top-up every 6 hours, counted from the last confirmed one', () => {
    expect(planPowerup({ ...base, lastPowerupAtMs: NOW - 6 * HOUR + 1 }))
      .toEqual({ action: 'none', reason: 'cooldown', nextAllowedAtMs: NOW + 1 });
    expect(planPowerup({ ...base, lastPowerupAtMs: NOW - 6 * HOUR })).toEqual({ action: 'powerup', cheeseUnits: 100n });
  });

  test('a wallet that cannot pay 0.0100 CHEESE does not try, and unreadable CPU is refused', () => {
    expect(planPowerup({ ...base, walletCheeseUnits: 99n })).toEqual({ action: 'none', reason: 'balance' });
    expect(planPowerup({ ...base, walletCheeseUnits: 100n })).toEqual({ action: 'powerup', cheeseUnits: 100n });
    expect(() => planPowerup({ ...base, cpuAvailableUs: -1n })).toThrow('available CPU');
  });
});
