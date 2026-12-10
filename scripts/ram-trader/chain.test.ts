import { describe, expect, test } from 'bun:test';
import {
  ChainError, parseAccountResources, parseAlcorRate, parseBalance, parseContractConfig, parseRamMarket, rateDeviationBps,
  readSnapshot, toPolicyConfig, voteClaimCooldownMs,
} from './chain';
import { CONFIG_ROW, fakeChain, fakePost, HEAD_MS, POOL_ROW, RAMMARKET_ROW } from './fixtures';
import { DEFAULT_POLICY, quoteBuy } from './policy';

const one = (row: unknown) => ({ rows: [row] });
const now = () => HEAD_MS + 2_000;

describe('reading the live contract settings', () => {
  test('the live ram.chz settings become trader policy without loosening it', () => {
    const contract = parseContractConfig(one(CONFIG_ROW));
    expect(contract.referenceRateE8).toBe(133_330_000n);
    expect(contract.maxDeviationBps).toBe(2_500n);
    expect(toPolicyConfig(contract)).toEqual(DEFAULT_POLICY);
    // The contract's own floor is 10 CHEESE; the trader keeps its stricter 100.
    expect(toPolicyConfig(contract).contractCheeseFloorUnits).toBe(1_000_000n);
    // A looser contract limit never raises the trader's 100 CHEESE buy.
    const loose = parseContractConfig(one({ ...CONFIG_ROW, max_cheese: '500.0000 CHEESE', min_cheese_pool: '250.0000 CHEESE' }));
    expect(toPolicyConfig(loose).maxBuyUnits).toBe(1_000_000n);
    expect(toPolicyConfig(loose).contractCheeseFloorUnits).toBe(2_500_000n);
    // A tighter one is followed.
    const tight = parseContractConfig(one({ ...CONFIG_ROW, max_cheese: '40.0000 CHEESE', enabled: 0, sell_enabled: false }));
    expect(toPolicyConfig(tight)).toMatchObject({ maxBuyUnits: 400_000n, buysEnabled: false, sellsEnabled: false });
  });

  test('the vote-claim cooldown follows the contract when it is longer than 24 hours', () => {
    expect(voteClaimCooldownMs(parseContractConfig(one(CONFIG_ROW)))).toBe(87_000_000);
    expect(voteClaimCooldownMs(parseContractConfig(one({ ...CONFIG_ROW, claim_cooldown_secs: 3600 })))).toBe(86_400_000);
  });

  test('missing or malformed settings stop the read instead of becoming zero', () => {
    const { sell_haircut_bps: _removed, ...withoutHaircut } = CONFIG_ROW;
    expect(() => parseContractConfig(one(withoutHaircut))).toThrow(ChainError);
    expect(() => parseContractConfig(one({ ...CONFIG_ROW, buy_spread_bps: '0.5' }))).toThrow(ChainError);
    expect(() => parseContractConfig(one({ ...CONFIG_ROW, buy_spread_bps: 10_001 }))).toThrow(ChainError);
    expect(() => parseContractConfig(one({ ...CONFIG_ROW, min_cheese: '1.00 CHEESE' }))).toThrow(ChainError);
    expect(() => parseContractConfig(one({ ...CONFIG_ROW, reference_rate: '0' }))).toThrow(ChainError);
    expect(() => parseContractConfig({ rows: [] })).toThrow(ChainError);
    expect(() => parseContractConfig({ rows: [CONFIG_ROW, CONFIG_ROW] })).toThrow(ChainError);
  });
});

describe('prices', () => {
  test('the CHEESE rate is the Alcor pool WAX reserve over its CHEESE reserve, rounded up', () => {
    const rate = parseAlcorRate(one(POOL_ROW), 1252n);
    expect(rate.reserveCheeseUnits).toBe(1_469_081_748n);
    expect(rate.reserveWaxE8).toBe(21_334_273_634_942n);
    expect(rate.waxPerCheeseE8).toBe(145_221_828n); // 1.45221828 WAX per CHEESE
    expect(rate.waxPerCheeseE8 * rate.reserveCheeseUnits).toBeGreaterThanOrEqual(rate.reserveWaxE8 * 10_000n);
  });

  test('a confirmed 100 CHEESE buy cost what the rate predicts', () => {
    // Transaction 8083f2a1…8020 spent 144.97071578 WAX while pool 1252 held
    // 146,200.9784 CHEESE and 213,013.67323436 WAX: reserve ratio less the 0.5% buy spread.
    const rate = parseAlcorRate(one({
      ...POOL_ROW,
      tokenA: { quantity: '146200.9784 CHEESE', contract: 'cheeseburger' },
      tokenB: { quantity: '213013.67323436 WAX', contract: 'eosio.token' },
    }), 1252n);
    const spent = 14_497_071_578n;
    // Within a millionth of a WAX (the contract works in floating point).
    const predicted = (1_000_000n * rate.waxPerCheeseE8 * 9_950n) / 100_000_000n;
    const gap = predicted > spent ? predicted - spent : spent - predicted;
    expect(gap).toBeLessThan(100n);
    // The trader's reserve figure ignores the spread, so it never understates the WAX used.
    const quote = quoteBuy(1_000_000n, 85_403_125_068n, rate.waxPerCheeseE8, parseRamMarket(one(RAMMARKET_ROW)));
    expect(quote.grossWaxE8).toBeGreaterThanOrEqual(spent);
    expect(quote.grossWaxE8 - spent).toBeLessThan(spent / 150n);
  });

  test('a pool that is inactive, different or not CHEESE/WAX is refused', () => {
    expect(() => parseAlcorRate(one(POOL_ROW), 1253n)).toThrow('another pool');
    expect(() => parseAlcorRate(one({ ...POOL_ROW, active: 0 }), 1252n)).toThrow('not active');
    expect(() => parseAlcorRate(one({ ...POOL_ROW, tokenA: POOL_ROW.tokenB, tokenB: POOL_ROW.tokenA }), 1252n)).toThrow('not the CHEESE/WAX pool');
    expect(() => parseAlcorRate(one({ ...POOL_ROW, tokenA: { quantity: '0.0000 CHEESE', contract: 'cheeseburger' } }), 1252n)).toThrow('empty reserve');
  });

  test('rate drift from the contract reference rounds up', () => {
    expect(rateDeviationBps(145_221_828n, 133_330_000n)).toBe(892n);
    expect(rateDeviationBps(100_000_000n, 133_330_000n)).toBe(2_500n);
    expect(rateDeviationBps(133_330_000n, 133_330_000n)).toBe(0n);
    expect(rateDeviationBps(133_330_001n, 133_330_000n)).toBe(1n);
  });

  test('the RAM market must be the equal-weight system market', () => {
    expect(parseRamMarket(one(RAMMARKET_ROW))).toEqual({ ramBytes: 127_527_812_810n, quoteWaxE8: 5_411_800_307_811_010n });
    const skewed = { ...RAMMARKET_ROW, quote: { ...RAMMARKET_ROW.quote, weight: '0.40000000000000000' } };
    expect(() => parseRamMarket(one(skewed))).toThrow('equal-weight');
  });

  test('an empty balance list is zero; anything else must be one exact amount', () => {
    expect(parseBalance([], 'CHEESE', 4, 'balance')).toBe(0n);
    expect(parseBalance(['12.3456 CHEESE'], 'CHEESE', 4, 'balance')).toBe(123_456n);
    expect(() => parseBalance(['12.3456 WAX'], 'CHEESE', 4, 'balance')).toThrow(ChainError);
    expect(() => parseBalance({}, 'CHEESE', 4, 'balance')).toThrow(ChainError);
    expect(() => parseBalance(['1.0000 CHEESE', '2.0000 CHEESE'], 'CHEESE', 4, 'balance')).toThrow(ChainError);
  });
});

describe('one snapshot from one node', () => {
  test('reads every figure and makes read requests only', async () => {
    const { post, paths } = fakePost(fakeChain());
    const snapshot = await readSnapshot(post, 'trader.chz', now);
    expect(snapshot).toMatchObject({
      account: 'trader.chz',
      headBlockTimeMs: HEAD_MS,
      walletCheeseUnits: 50_000_000n,
      accountFreeRamBytes: 6_293_620n,
      liquidWaxE8: 85_403_125_068n,
      cheesePoolUnits: 12_780_336n,
    });
    expect(snapshot.votes.lastClaimAtMs).toBe(Date.parse('2026-12-09T10:10:07.000Z'));
    expect(snapshot.votes.claimPending).toBe(false);
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.every((path) => /^get_(info|table_rows|currency_balance|account)$/.test(path))).toBe(true);
  });

  test('the later of the system claim time and the contract claim attempt counts', async () => {
    const { post } = fakePost(fakeChain({ stats: { last_claim_attempt: 1_796_850_000, claim_pending: 1 } }));
    const snapshot = await readSnapshot(post, 'trader.chz', now);
    expect(snapshot.votes.lastClaimAtMs).toBe(1_796_850_000_000);
    expect(snapshot.votes.claimPending).toBe(true);
    const never = fakePost(fakeChain({
      stats: { last_claim_attempt: 0, claim_pending: 0 },
      voter: { ...fakeChain().voter, last_claim_time: '1970-01-01T00:00:00.000' },
    }));
    expect((await readSnapshot(never.post, 'trader.chz', now)).votes.lastClaimAtMs).toBeNull();
  });

  test('another chain, a stale node or a chain that moved mid-read is refused', async () => {
    await expect(readSnapshot(fakePost(fakeChain({ chainId: 'f'.repeat(64) })).post, 'trader.chz', now)).rejects.toThrow('not on WAX mainnet');
    await expect(readSnapshot(fakePost(fakeChain()).post, 'trader.chz', () => HEAD_MS + 121_000)).rejects.toThrow('behind the chain');
    const moved = fakeChain({ headTimes: ['2026-12-10T06:00:08.500', '2026-12-10T06:00:39.000'] });
    await expect(readSnapshot(fakePost(moved).post, 'trader.chz', now)).rejects.toThrow('moved too far');
  });

  test('available CPU is read from the account, and an account without it stops the snapshot', async () => {
    const snapshot = await readSnapshot(fakePost(fakeChain({ cpuAvailableUs: 1_234 })).post, 'trader.chz', now);
    expect(snapshot.cpuAvailableUs).toBe(1_234n);
    const account = { account_name: 'trader.chz', ram_quota: 10, ram_usage: 4 };
    expect(parseAccountResources({ ...account, cpu_limit: { available: '7000000000' } }, 'trader.chz')).toEqual({ freeRamBytes: 6n, cpuAvailableUs: 7_000_000_000n });
    expect(() => parseAccountResources(account, 'trader.chz')).toThrow('missing "cpu_limit"');
    expect(() => parseAccountResources({ ...account, cpu_limit: { available: -1 } }, 'trader.chz')).toThrow('not a whole number');
    expect(() => parseAccountResources({ ...account, cpu_limit: {} }, 'trader.chz')).toThrow(ChainError);
  });

  test('an unreadable balance stops the snapshot', async () => {
    const { post } = fakePost(fakeChain({ liquidWax: ['854.03 WAX'] }));
    await expect(readSnapshot(post, 'trader.chz', now)).rejects.toThrow(ChainError);
  });
});
