/** Test fixtures: real WAX mainnet responses captured 2026-12-10, trimmed to the fields read. */

import { CHAIN_ID, type ChainPost } from './chain';

export const HEAD_TIME = '2026-12-10T06:00:08.500';
export const HEAD_MS = Date.parse(`${HEAD_TIME}Z`);

export const CONFIG_ROW = {
  admin: 'ram.chz', min_cheese: '1.0000 CHEESE', max_cheese: '100.0000 CHEESE', enabled: 1,
  alcor_market_id: 1252, reference_rate: '1.33329999999999993', max_deviation_pct: '25.00000000000000000',
  min_liquid_reserve: '100.00000000 WAX', sell_enabled: 1, min_sell_bytes: 1024, max_sell_bytes: 10485760,
  min_cheese_pool: '10.0000 CHEESE', reserve_buffer_bps: 300, buy_slippage_bps: 25, pool_buffer_bps: 300,
  sell_haircut_bps: 100, buy_spread_bps: 50, sell_spread_bps: 50, max_pool_impact_bps: 100, xcheese_bps: 2000,
  cpu_bps: 2500, powerz_bps: 2500, burner_bps: 2500, auto_claim_enabled: 1, claim_cooldown_secs: 87000,
};

export const STATS_ROW = { total_purchases: 72, last_claim_attempt: 1796811007, claim_pending: 0 };

export const RAMMARKET_ROW = {
  supply: '10000000000.0000 RAMCORE',
  base: { balance: '127527812810 RAM', weight: '0.50000000000000000' },
  quote: { balance: '54118003.07811010 WAX', weight: '0.50000000000000000' },
};

export const POOL_ROW = {
  id: 1252, active: 1,
  tokenA: { quantity: '146908.1748 CHEESE', contract: 'cheeseburger' },
  tokenB: { quantity: '213342.73634942 WAX', contract: 'eosio.token' },
  fee: 3000,
};

export const VOTER_ROW = {
  owner: 'ram.chz', proxy: 'bigmikeproxy', staked: '4519803398652',
  unpaid_voteshare: '2794345447818044378347902610583318131951687172096.00000000000000000',
  unpaid_voteshare_last_updated: '2026-12-09T10:40:45.000',
  unpaid_voteshare_change_rate: '1547088755473071480225924251633673823051579392.00000000000000000',
  last_claim_time: '2026-12-09T10:10:07.000',
};

export interface FakeChain {
  config: Record<string, unknown>;
  stats: Record<string, unknown>;
  rammarket: unknown;
  pool: Record<string, unknown>;
  voter: Record<string, unknown>;
  liquidWax: string[];
  cheesePool: string[];
  wallet: string[];
  ramQuota: number;
  ramUsage: number;
  /** Microseconds of CPU the account can use; plenty unless a test lowers it. */
  cpuAvailableUs: number;
  chainId: string;
  headTimes: string[];
}

export function fakeChain(overrides: Partial<FakeChain> = {}): FakeChain {
  return {
    config: { ...CONFIG_ROW },
    stats: { ...STATS_ROW },
    rammarket: RAMMARKET_ROW,
    pool: { ...POOL_ROW },
    voter: { ...VOTER_ROW },
    liquidWax: ['854.03125068 WAX'],
    cheesePool: ['1278.0336 CHEESE'],
    wallet: ['5000.0000 CHEESE'],
    ramQuota: 7_000_000,
    ramUsage: 706_380,
    cpuAvailableUs: 545_000,
    chainId: CHAIN_ID,
    headTimes: [HEAD_TIME, HEAD_TIME],
    ...overrides,
  };
}

/** A fake node. Records every request path so tests can prove only reads were made. */
export function fakePost(chain: FakeChain, account = 'trader.chz'): { post: ChainPost; paths: string[] } {
  const paths: string[] = [];
  let infoCalls = 0;
  const rows = (row: unknown) => ({ rows: [row], more: false });
  const post: ChainPost = async (path, body) => {
    paths.push(path);
    const request = body as Record<string, unknown>;
    if (path === 'get_info') {
      const head = chain.headTimes[Math.min(infoCalls, chain.headTimes.length - 1)];
      infoCalls += 1;
      return { chain_id: chain.chainId, head_block_num: 470_789_149, last_irreversible_block_num: 470_788_820, head_block_time: head };
    }
    if (path === 'get_table_rows') {
      if (request.code === 'ram.chz' && request.table === 'config') return rows(chain.config);
      if (request.code === 'ram.chz' && request.table === 'stats') return rows(chain.stats);
      if (request.code === 'eosio' && request.table === 'rammarket') return rows(chain.rammarket);
      if (request.code === 'swap.alcor' && request.table === 'pools') return rows(chain.pool);
      if (request.code === 'eosio' && request.table === 'voters') return rows(chain.voter);
      if (request.code === 'eosio' && request.table === 'global') {
        return rows({ voters_bucket: '2000000000000', total_unpaid_voteshare: '1'.padEnd(54, '0') });
      }
    }
    if (path === 'get_currency_balance') {
      if (request.account === 'ram.chz') return request.symbol === 'WAX' ? chain.liquidWax : chain.cheesePool;
      if (request.account === account) return chain.wallet;
    }
    if (path === 'get_account' && request.account_name === account) {
      return {
        account_name: account, ram_quota: chain.ramQuota, ram_usage: chain.ramUsage,
        cpu_limit: { used: 545, available: chain.cpuAvailableUs, max: chain.cpuAvailableUs + 545 },
      };
    }
    throw new Error(`unexpected request ${path} ${JSON.stringify(body)}`);
  };
  return { post, paths };
}
