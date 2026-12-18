import { describe, expect, test } from 'bun:test';
import { readSnapshot, type ChainSnapshot } from './chain';
import { fakeChain, fakePost, HEAD_MS, type FakeChain } from './fixtures';
import { formatReport, inspect, plansTransaction } from './inspect';
import { BUY_INTERVAL_MS, BUY_RETRY_MS, distributableProfitUnits } from './policy';
import {
  applyConfirmedBuy, applyConfirmedDistribution, applyConfirmedPowerup, applyConfirmedSale, applyDeferredBuy, beginPending,
  createInitialState, serializeState, type TraderState,
} from './state';

const ACCOUNT = 'trader.chz';
const HOUR = 60 * 60 * 1000;
const tx = (n: number): string => n.toString(16).padStart(64, '0');

async function snapshotOf(overrides: Partial<FakeChain> = {}): Promise<ChainSnapshot> {
  return readSnapshot(fakePost(fakeChain(overrides), ACCOUNT).post, ACCOUNT, () => HEAD_MS);
}

const buy = (state: TraderState, n: number, atMs: number, cheeseUnits: bigint, bytes: bigint): TraderState =>
  applyConfirmedBuy(state, { txId: tx(n), blockTimeMs: atMs, irreversible: true, cheeseUnits, bytes });

const run = async (state: TraderState, overrides: Partial<FakeChain> = {}) =>
  inspect({ state, ledgerSource: 'file', snapshot: await snapshotOf(overrides) });

describe('buy decisions on live figures', () => {
  test('a first run with a healthy reserve plans a 100 CHEESE buy that keeps the WAX floor', async () => {
    const report = await run(createInitialState(ACCOUNT));
    expect(report.blocker).toBeNull();
    const decision = report.buy!.decision;
    if (decision.action !== 'buy') throw new Error('expected a buy');
    expect(decision.cheeseUnits).toBe(1_000_000n);
    expect(decision.quote.grossWaxE8).toBe(14_522_182_800n);
    expect(decision.quote.liquidAfterWaxE8).toBeGreaterThanOrEqual(decision.quote.requiredLiquidAfterWaxE8);
    expect(decision.nextCheckAtMs).toBe(HEAD_MS + BUY_INTERVAL_MS);
    expect(report.buy!.preview).toBeNull();
  });

  test('inside 72 hours of the last buy it waits and previews the buy without planning one', async () => {
    const state = buy(createInitialState(ACCOUNT), 1, HEAD_MS - 10 * HOUR, 1_000_000n, 340_000n);
    const report = await run(state);
    expect(report.buy!.due).toBe(false);
    expect(report.buy!.decision).toEqual({ action: 'wait', reason: 'not-due', nextCheckAtMs: HEAD_MS - 10 * HOUR + BUY_INTERVAL_MS });
    expect(report.buy!.preview).toMatchObject({ action: 'buy', cheeseUnits: 1_000_000n });
  });

  test('a 24-hour deferral is honoured even after the 72 hours have passed', async () => {
    const bought = buy(createInitialState(ACCOUNT), 1, HEAD_MS - 80 * HOUR, 1_000_000n, 340_000n);
    const deferred = applyDeferredBuy(bought, HEAD_MS - HOUR);
    const report = await run(deferred);
    expect(report.buy!.decision).toEqual({ action: 'wait', reason: 'not-due', nextCheckAtMs: HEAD_MS - HOUR + BUY_RETRY_MS });
  });

  test('a confirmed sale bypasses the previous buy cooldown but preserves reserve checks and retry timing', async () => {
    const bought = buy(createInitialState(ACCOUNT), 1, HEAD_MS - HOUR, 1_000_000n, 340_000n);
    const sold = applyConfirmedSale(bought, {
      txId: tx(2), blockTimeMs: HEAD_MS, irreversible: true, bytes: 340_000n, payoutUnits: 1_020_000n,
    });
    expect((await run(sold)).buy!.decision).toMatchObject({ action: 'buy', cheeseUnits: 1_000_000n });
    expect((await run(sold, { liquidWax: ['114.00000000 WAX'] })).buy!.decision)
      .toMatchObject({ action: 'wait', reason: 'reserve' });
    const deferred = applyDeferredBuy(sold, HEAD_MS);
    expect((await run(deferred)).buy!.decision).toMatchObject({ action: 'wait', reason: 'not-due' });
    const snapshot = await snapshotOf();
    const later = inspect({ state: deferred, ledgerSource: 'file', snapshot: {
      ...snapshot, headBlockTimeMs: HEAD_MS + BUY_RETRY_MS,
      votes: { ...snapshot.votes, lastClaimAtMs: HEAD_MS + BUY_RETRY_MS },
    } });
    expect(later.buy!.decision).toMatchObject({ action: 'buy', cheeseUnits: 1_000_000n });
  });

  test('vote rewards are claimed first only when a buy is due and the contract cooldown has passed', async () => {
    // Last claim 24h05m ago: past 24 hours but inside the contract's 87,000-second cooldown.
    const inside = Math.floor((HEAD_MS - (24 * HOUR + 5 * 60_000)) / 1000);
    const waiting = await run(createInitialState(ACCOUNT), {
      stats: { last_claim_attempt: inside, claim_pending: 0 },
      voter: { ...fakeChain().voter, last_claim_time: '2026-12-08T00:00:00.000' },
    });
    expect(waiting.buy!.decision.action).toBe('buy');

    const past = Math.floor((HEAD_MS - 87_000_000) / 1000);
    const claiming = await run(createInitialState(ACCOUNT), {
      stats: { last_claim_attempt: past, claim_pending: 0 },
      voter: { ...fakeChain().voter, last_claim_time: '2026-12-08T00:00:00.000' },
    });
    expect(claiming.buy!.decision.action).toBe('claim-votes');
    expect(claiming.buy!.preview).toMatchObject({ action: 'buy', cheeseUnits: 1_000_000n });

    // Not due: rewards are left to accrue.
    const state = buy(createInitialState(ACCOUNT), 1, HEAD_MS - 10 * HOUR, 1_000_000n, 340_000n);
    const idle = await run(state, { stats: { last_claim_attempt: past, claim_pending: 0 }, voter: { ...fakeChain().voter, last_claim_time: '2026-12-08T00:00:00.000' } });
    expect(idle.buy!.decision.action).toBe('wait');
  });

  test('the buy shrinks with the live reserve and defers below 115 WAX', async () => {
    const size = async (liquid: string) => {
      const decision = (await run(createInitialState(ACCOUNT), { liquidWax: [liquid] })).buy!.decision;
      return decision.action === 'buy' ? decision.cheeseUnits : decision.action === 'wait' ? decision.reason : decision.action;
    };
    expect(await size('300.00000000 WAX')).toBe(1_000_000n);
    expect(await size('299.99999999 WAX')).toBe(500_000n);
    expect(await size('199.99999999 WAX')).toBe(250_000n);
    expect(await size('149.99999999 WAX')).toBe(150_000n);
    expect(await size('114.99999999 WAX')).toBe('reserve');
    expect(await size('0.00000000 WAX')).toBe('reserve');
  });

  test('a wallet under 100 CHEESE or a contract with buying off does not buy', async () => {
    expect((await run(createInitialState(ACCOUNT), { wallet: ['99.9999 CHEESE'] })).buy!.decision).toMatchObject({ action: 'wait', reason: 'balance' });
    expect((await run(createInitialState(ACCOUNT), { wallet: [] })).buy!.decision).toMatchObject({ action: 'wait', reason: 'balance' });
    expect((await run(createInitialState(ACCOUNT), { config: { ...fakeChain().config, enabled: 0 } })).buy!.decision).toMatchObject({ action: 'wait', reason: 'disabled' });
  });
});

describe('sale decisions on live figures', () => {
  // 340,000 bytes sell for about 97.89 CHEESE at the fixture prices.
  test('a lot below the 1% hurdle is held and one above it is sold', async () => {
    const held = await run(buy(createInitialState(ACCOUNT), 1, HEAD_MS - 100 * HOUR, 1_000_000n, 340_000n));
    expect(held.sale).toEqual({ action: 'hold', reason: 'not-profitable' });
    expect(held.lots[0]).toMatchObject({ requiredPayoutUnits: 1_010_000n });
    expect(held.lots[0]!.payoutUnits!).toBeLessThan(1_010_000n);

    const cheap = buy(createInitialState(ACCOUNT), 1, HEAD_MS - 100 * HOUR, 900_000n, 340_000n);
    const sold = await run(cheap);
    if (sold.sale?.action !== 'sell') throw new Error('expected a sale');
    expect(sold.sale.bytes).toBe(340_000n);
    expect(sold.sale.payoutUnits).toBeGreaterThanOrEqual(909_000n);
    expect(sold.sale.payoutUnits).toBe(sold.lots[0]!.payoutUnits!);
  });

  test('a sale is cut down so even its highest payout leaves 100 CHEESE in the pool', async () => {
    const big = buy(createInitialState(ACCOUNT), 1, HEAD_MS - 100 * HOUR, 1_000_000n, 3_400_000n);
    const report = await run(big, { cheesePool: ['300.0000 CHEESE'] });
    if (report.sale?.action !== 'sell') throw new Error('expected a sale');
    expect(report.sale.bytes).toBeLessThan(3_400_000n);
    expect(report.sale.maxPayoutUnits).toBeLessThanOrEqual(2_000_000n);
    expect(report.sale.remainingTranches[0]!.bytes).toBe(3_400_000n - report.sale.bytes);
    expect((await run(big, { cheesePool: ['100.0000 CHEESE'] })).sale).toEqual({ action: 'hold', reason: 'pool-floor' });
  });

  test('RAM the account cannot transfer is flagged', async () => {
    const state = buy(createInitialState(ACCOUNT), 1, HEAD_MS - 100 * HOUR, 900_000n, 340_000n);
    const report = await run(state, { ramQuota: 800_000, ramUsage: 706_380 });
    expect(report.warnings.some((line) => line.includes('can only transfer 93620'))).toBe(true);
    expect(report.warnings.some((line) => line.includes('chain would refuse'))).toBe(true);
  });
});

describe('profit split', () => {
  test('only recorded, undistributed trading profit above 5,000 CHEESE is split', () => {
    expect(distributableProfitUnits(50_015_000n, 15_000n, 0n)).toBe(15_000n);
    // A top-up is not profit.
    expect(distributableProfitUnits(60_000_000n, 15_000n, 0n)).toBe(15_000n);
    expect(distributableProfitUnits(60_000_000n, 0n, 0n)).toBe(0n);
    // Profit already sent is not sent twice, and profit still tied up below 5,000 waits.
    expect(distributableProfitUnits(60_000_000n, 15_000n, 15_000n)).toBe(0n);
    expect(distributableProfitUnits(50_000_000n, 15_000n, 0n)).toBe(0n);
    expect(distributableProfitUnits(50_005_000n, 15_000n, 0n)).toBe(5_000n);
    expect(distributableProfitUnits(60_000_000n, -15_000n, 0n)).toBe(0n);
  });

  test('a topped-up wallet is left alone and flagged', async () => {
    const report = await run(createInitialState(ACCOUNT), { wallet: ['9349.7058 CHEESE'] });
    expect(report.distributionNow!.excessUnits).toBe(0n);
    expect(report.distributionNow!.transfers).toEqual([]);
    expect(report.warnings.some((line) => line.includes('4,349.7058 CHEESE') && line.includes('top-up'))).toBe(true);
  });

  test('realised profit above working capital splits 50/50 with the odd unit nulled', async () => {
    let state = buy(createInitialState(ACCOUNT), 1, HEAD_MS - 200 * HOUR, 1_000_000n, 340_000n);
    state = applyConfirmedSale(state, { txId: tx(2), blockTimeMs: HEAD_MS - 100 * HOUR, irreversible: true, bytes: 340_000n, payoutUnits: 1_015_001n });
    const report = await run(state, { wallet: ['5001.5001 CHEESE'] });
    expect(report.distributionNow).toMatchObject({ excessUnits: 15_001n, nulledUnits: 7_501n, xcheeseUnits: 7_500n });

    const paid = applyConfirmedDistribution(state, { txId: tx(3), blockTimeMs: HEAD_MS - 99 * HOUR, irreversible: true, nulledUnits: 7_501n, xcheeseUnits: 7_500n });
    expect((await run(paid, { wallet: ['5001.5001 CHEESE'] })).distributionNow!.excessUnits).toBe(0n);
  });

  test('a planned sale shows the split its estimated profit would allow', async () => {
    const state = buy(createInitialState(ACCOUNT), 1, HEAD_MS - 100 * HOUR, 900_000n, 340_000n);
    const report = await run(state, { wallet: ['4910.0000 CHEESE'] });
    if (report.sale?.action !== 'sell') throw new Error('expected a sale');
    expect(report.distributionNow!.excessUnits).toBe(0n);
    const expected = 49_100_000n + report.sale.payoutUnits - 50_000_000n;
    expect(report.distributionAfterSale!.excessUnits).toBe(expected < report.sale.profitUnits ? expected : report.sale.profitUnits);
  });
});

describe('stops and the report', () => {
  test('an unresolved transaction stops every decision', async () => {
    const pending = beginPending(createInitialState(ACCOUNT), { kind: 'buy', txId: tx(9), createdAtMs: HEAD_MS - 60_000, expiresAtMs: HEAD_MS + 60_000 });
    const report = await run(pending);
    expect(report.blocker?.kind).toBe('pending');
    expect(report.sale).toBeNull();
    expect(report.buy).toBeNull();
    expect(report.distributionNow).toBeNull();
    expect(formatReport(report)).toContain('STOP');
  });

  test('a rate beyond the contract\'s allowed drift stops every decision', async () => {
    const drifted = { ...fakeChain().pool, tokenB: { quantity: '250000.00000000 WAX', contract: 'eosio.token' } };
    const report = await run(createInitialState(ACCOUNT), { pool: drifted });
    expect(report.rateDeviationBps).toBeGreaterThan(2_500n);
    expect(report.blocker?.kind).toBe('rate');
    expect(report.buy).toBeNull();
  });

  test('a ledger for another account is refused', async () => {
    const snapshot = await snapshotOf();
    expect(() => inspect({ state: createInitialState('other.chz'), ledgerSource: 'file', snapshot })).toThrow('belongs to other.chz');
  });

  test('low CPU plans a CHEESEUp top-up only when a transaction is planned', async () => {
    const due = await run(createInitialState(ACCOUNT), { cpuAvailableUs: 800 });
    expect(due.powerup).toEqual({ action: 'powerup', cheeseUnits: 100n });
    expect(plansTransaction(due)).toBe(true);
    expect(formatReport(due)).toContain('0. TOP UP CPU first — send 0.0100 CHEESE to CHEESEUp (cheesepowerz) for trader.chz');

    // Bought an hour ago: nothing to sign, so low CPU costs nothing.
    const idle = await run(buy(createInitialState(ACCOUNT), 1, HEAD_MS - HOUR, 1_000_000n, 340_000n), { cpuAvailableUs: 800 });
    expect(idle.powerup).toEqual({ action: 'powerup', cheeseUnits: 100n });
    expect(plansTransaction(idle)).toBe(false);
    expect(formatReport(idle)).not.toContain('TOP UP CPU');

    const healthy = await run(createInitialState(ACCOUNT));
    expect(healthy.powerup).toEqual({ action: 'none', reason: 'cpu-ok' });
    expect(formatReport(healthy)).toContain('545,000 µs');
    expect(formatReport(healthy)).not.toContain('TOP UP CPU');
  });

  test('a top-up confirmed under 6 hours ago is not repeated', async () => {
    const state = applyConfirmedPowerup(createInitialState(ACCOUNT), { txId: tx(9), blockTimeMs: HEAD_MS - 5 * HOUR, irreversible: true, cheeseUnits: 100n });
    const report = await run(state, { cpuAvailableUs: 800 });
    expect(report.powerup).toEqual({ action: 'none', reason: 'cooldown', nextAllowedAtMs: HEAD_MS + HOUR });
    expect(formatReport(report)).toContain('CPU IS LOW, but the last top-up was under 6 hours ago');
  });

  test('inspecting never changes the ledger and the report states nothing is sent', async () => {
    const state = buy(createInitialState(ACCOUNT), 1, HEAD_MS - 100 * HOUR, 900_000n, 340_000n);
    const before = serializeState(state);
    const text = formatReport(await run(state));
    expect(serializeState(state)).toBe(before);
    expect(text).toContain('DRY RUN. Nothing is signed, sent or saved.');
    expect(text).toContain('SELL 340,000 bytes');
    expect(text).toContain('BUY 100.0000 CHEESE of RAM');
  });
});
