/**
 * Read-only view of the chain for the RAM/CHEESE trader. No keys, no signing,
 * no writes: every request is a `/v1/chain/get_*` read.
 *
 * Parsers are strict. A field that is missing or malformed stops the dry run
 * instead of being read as zero, because a guessed balance or rate would
 * produce a confident but wrong decision.
 */

import {
  CONTRACT_CHEESE_FLOOR_UNITS, DEFAULT_POLICY, MAX_BUY_UNITS, VOTE_CLAIM_INTERVAL_MS,
  parseAssetUnits, parseWaxPerCheese, type PolicyConfig, type RamMarket,
} from './policy';

export const CHAIN_ID = '1064487b3cd1a897ce03ae5b6a865651747e2e152090f99c1d19d44e01aea5a4';
export const RAM_CONTRACT = 'ram.chz';
export const CHEESE_CONTRACT = 'cheeseburger';
export const WAX_CONTRACT = 'eosio.token';
export const ALCOR_SWAP_CONTRACT = 'swap.alcor';
/** A node whose head block is older than this is treated as stale. */
export const MAX_HEAD_AGE_MS = 120_000;
/** The head block may advance at most this far while one snapshot is read. */
export const MAX_SNAPSHOT_SPAN_MS = 30_000;

export class ChainError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ChainError';
  }
}

/** POST to `/v1/chain/<path>` on one fixed node and return the decoded JSON. */
export type ChainPost = (path: string, body: unknown) => Promise<unknown>;

export interface ContractConfig {
  enabled: boolean;
  sellEnabled: boolean;
  minCheeseUnits: bigint;
  maxCheeseUnits: bigint;
  alcorMarketId: bigint;
  /** Admin-set WAX per CHEESE, in WAX base units per whole CHEESE. */
  referenceRateE8: bigint;
  /** Allowed drift of the live rate from the reference, rounded down to whole basis points. */
  maxDeviationBps: bigint;
  minLiquidReserveWaxE8: bigint;
  minSellBytes: bigint;
  maxSellBytes: bigint;
  minCheesePoolUnits: bigint;
  reserveBufferBps: bigint;
  buySlippageBps: bigint;
  poolBufferBps: bigint;
  sellHaircutBps: bigint;
  buySpreadBps: bigint;
  sellSpreadBps: bigint;
  autoClaimEnabled: boolean;
  claimCooldownSecs: number;
}

export interface LiveRate {
  poolId: bigint;
  reserveCheeseUnits: bigint;
  reserveWaxE8: bigint;
  /** Pool WAX reserve / CHEESE reserve, rounded up: the rate ram.chz prices with. */
  waxPerCheeseE8: bigint;
}

export interface VoteStatus {
  /** Latest of the system voter record and the contract's own claim attempt. */
  lastClaimAtMs: number | null;
  claimPending: boolean;
  /** Display-only floating-point estimate; never used for a decision. */
  claimableWaxApprox: number | null;
}

export interface ChainSnapshot {
  headBlockNum: number;
  headBlockTimeMs: number;
  lastIrreversibleBlockNum: number;
  account: string;
  walletCheeseUnits: bigint;
  /** RAM bytes the account holds beyond what it uses, i.e. what it could transfer. */
  accountFreeRamBytes: bigint;
  /** Microseconds of CPU the account can use right now. */
  cpuAvailableUs: bigint;
  contract: ContractConfig;
  liquidWaxE8: bigint;
  cheesePoolUnits: bigint;
  market: RamMarket;
  rate: LiveRate;
  votes: VoteStatus;
}

function fail(message: string): never {
  throw new ChainError(message);
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(`${label} is not an object`);
  return value as Record<string, unknown>;
}

function field(row: Record<string, unknown>, key: string, label: string): unknown {
  if (!Object.prototype.hasOwnProperty.call(row, key) || row[key] === null || row[key] === undefined) {
    fail(`${label} is missing "${key}"`);
  }
  return row[key];
}

function text(row: Record<string, unknown>, key: string, label: string): string {
  const value = field(row, key, label);
  if (typeof value !== 'string') fail(`${label} "${key}" is not text`);
  return value;
}

/** Whole non-negative number given as a JSON number or a digit string. */
function integer(row: Record<string, unknown>, key: string, label: string): bigint {
  const value = field(row, key, label);
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value)) return BigInt(value);
  return fail(`${label} "${key}" is not a whole number`);
}

function flag(row: Record<string, unknown>, key: string, label: string): boolean {
  const value = field(row, key, label);
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  return fail(`${label} "${key}" is not a yes/no value`);
}

function bps(row: Record<string, unknown>, key: string, label: string): bigint {
  const value = integer(row, key, label);
  if (value > 10_000n) fail(`${label} "${key}" is above 100%`);
  return value;
}

function asset(row: Record<string, unknown>, key: string, label: string, symbol: string, precision: number): bigint {
  try {
    return parseAssetUnits(text(row, key, label), symbol, precision);
  } catch (error) {
    if (error instanceof ChainError) throw error;
    return fail(`${label} "${key}" is not a valid ${symbol} amount`);
  }
}

/** Chain timestamps are UTC without a zone suffix. */
export function parseChainTime(value: unknown, label: string): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?$/.test(value)) {
    fail(`${label} is not a chain timestamp`);
  }
  const ms = Date.parse(`${value}Z`);
  if (!Number.isSafeInteger(ms) || ms < 0) fail(`${label} is not a chain timestamp`);
  return ms;
}

function onlyRow(response: unknown, label: string): Record<string, unknown> {
  const rows = field(record(response, label), 'rows', label);
  if (!Array.isArray(rows) || rows.length !== 1) fail(`${label} did not return exactly one row`);
  return record(rows[0], label);
}

/** A percentage such as "25.00000000000000000", rounded down to whole basis points. */
function percentToBps(value: unknown, label: string): bigint {
  const match = typeof value === 'string' ? /^(\d+)(?:\.(\d+))?$/.exec(value) : null;
  if (!match) return fail(`${label} is not a percentage`);
  return BigInt(match[1]!) * 100n + BigInt((match[2] ?? '').slice(0, 2).padEnd(2, '0'));
}

export function parseContractConfig(response: unknown): ContractConfig {
  const label = 'ram.chz config';
  const row = onlyRow(response, label);
  let referenceRateE8: bigint;
  try {
    referenceRateE8 = parseWaxPerCheese(text(row, 'reference_rate', label));
  } catch (error) {
    if (error instanceof ChainError) throw error;
    return fail(`${label} "reference_rate" is not a positive rate`);
  }
  const claimCooldownSecs = Number(integer(row, 'claim_cooldown_secs', label));
  const config: ContractConfig = {
    enabled: flag(row, 'enabled', label),
    sellEnabled: flag(row, 'sell_enabled', label),
    minCheeseUnits: asset(row, 'min_cheese', label, 'CHEESE', 4),
    maxCheeseUnits: asset(row, 'max_cheese', label, 'CHEESE', 4),
    alcorMarketId: integer(row, 'alcor_market_id', label),
    referenceRateE8,
    maxDeviationBps: percentToBps(field(row, 'max_deviation_pct', label), `${label} "max_deviation_pct"`),
    minLiquidReserveWaxE8: asset(row, 'min_liquid_reserve', label, 'WAX', 8),
    minSellBytes: integer(row, 'min_sell_bytes', label),
    maxSellBytes: integer(row, 'max_sell_bytes', label),
    minCheesePoolUnits: asset(row, 'min_cheese_pool', label, 'CHEESE', 4),
    reserveBufferBps: bps(row, 'reserve_buffer_bps', label),
    buySlippageBps: bps(row, 'buy_slippage_bps', label),
    poolBufferBps: bps(row, 'pool_buffer_bps', label),
    sellHaircutBps: bps(row, 'sell_haircut_bps', label),
    buySpreadBps: bps(row, 'buy_spread_bps', label),
    sellSpreadBps: bps(row, 'sell_spread_bps', label),
    autoClaimEnabled: flag(row, 'auto_claim_enabled', label),
    claimCooldownSecs,
  };
  if (config.minCheeseUnits <= 0n || config.maxCheeseUnits < config.minCheeseUnits) fail(`${label} has an invalid buy range`);
  if (config.minSellBytes <= 0n || config.maxSellBytes < config.minSellBytes) fail(`${label} has an invalid sell range`);
  return config;
}

/**
 * The live contract settings as trader policy. The trader only ever tightens
 * them: buys stay at or below 100 CHEESE and the CHEESE floor at or above 100.
 */
export function toPolicyConfig(contract: ContractConfig): PolicyConfig {
  return {
    buysEnabled: contract.enabled,
    sellsEnabled: contract.sellEnabled,
    minBuyUnits: contract.minCheeseUnits,
    maxBuyUnits: contract.maxCheeseUnits < MAX_BUY_UNITS ? contract.maxCheeseUnits : MAX_BUY_UNITS,
    buySpreadBps: contract.buySpreadBps,
    buySlippageBps: contract.buySlippageBps,
    ramNetworkFeeBps: DEFAULT_POLICY.ramNetworkFeeBps,
    sellSpreadBps: contract.sellSpreadBps,
    sellHaircutBps: contract.sellHaircutBps,
    minLiquidReserveWaxE8: contract.minLiquidReserveWaxE8,
    reserveBufferBps: contract.reserveBufferBps,
    minSellBytes: contract.minSellBytes,
    maxSellBytes: contract.maxSellBytes,
    contractCheeseFloorUnits: contract.minCheesePoolUnits > CONTRACT_CHEESE_FLOOR_UNITS
      ? contract.minCheesePoolUnits
      : CONTRACT_CHEESE_FLOOR_UNITS,
  };
}

/** The contract's own claim cooldown, never shorter than the trader's 24 hours. */
export function voteClaimCooldownMs(contract: ContractConfig): number {
  const live = contract.claimCooldownSecs * 1000;
  return live > VOTE_CLAIM_INTERVAL_MS ? live : VOTE_CLAIM_INTERVAL_MS;
}

export function parseRamMarket(response: unknown): RamMarket {
  const label = 'eosio rammarket';
  const row = onlyRow(response, label);
  const base = record(field(row, 'base', label), `${label} base`);
  const quote = record(field(row, 'quote', label), `${label} quote`);
  // The quote formulas assume the equal-weight curve the system contract uses.
  for (const connector of [base, quote]) {
    if (Number(text(connector, 'weight', label)) !== 0.5) fail(`${label} is no longer an equal-weight market`);
  }
  const market = {
    ramBytes: asset(base, 'balance', `${label} base`, 'RAM', 0),
    quoteWaxE8: asset(quote, 'balance', `${label} quote`, 'WAX', 8),
  };
  if (market.ramBytes <= 0n || market.quoteWaxE8 <= 0n) fail(`${label} is empty`);
  return market;
}

/** ram.chz prices CHEESE at the Alcor pool's WAX reserve divided by its CHEESE reserve. */
export function parseAlcorRate(response: unknown, expectedPoolId: bigint): LiveRate {
  const label = `Alcor pool ${expectedPoolId}`;
  const row = onlyRow(response, label);
  if (integer(row, 'id', label) !== expectedPoolId) fail(`${label} lookup returned another pool`);
  if (!flag(row, 'active', label)) fail(`${label} is not active`);
  const tokenA = record(field(row, 'tokenA', label), `${label} tokenA`);
  const tokenB = record(field(row, 'tokenB', label), `${label} tokenB`);
  if (text(tokenA, 'contract', label) !== CHEESE_CONTRACT || text(tokenB, 'contract', label) !== WAX_CONTRACT) {
    fail(`${label} is not the CHEESE/WAX pool`);
  }
  const reserveCheeseUnits = asset(tokenA, 'quantity', `${label} tokenA`, 'CHEESE', 4);
  const reserveWaxE8 = asset(tokenB, 'quantity', `${label} tokenB`, 'WAX', 8);
  if (reserveCheeseUnits <= 0n || reserveWaxE8 <= 0n) fail(`${label} has an empty reserve`);
  const waxPerCheeseE8 = (reserveWaxE8 * 10_000n + reserveCheeseUnits - 1n) / reserveCheeseUnits;
  return { poolId: expectedPoolId, reserveCheeseUnits, reserveWaxE8, waxPerCheeseE8 };
}

/** Drift of the live rate from the contract's reference, rounded up to whole basis points. */
export function rateDeviationBps(waxPerCheeseE8: bigint, referenceRateE8: bigint): bigint {
  if (waxPerCheeseE8 <= 0n || referenceRateE8 <= 0n) fail('rates must be positive');
  const gap = waxPerCheeseE8 > referenceRateE8 ? waxPerCheeseE8 - referenceRateE8 : referenceRateE8 - waxPerCheeseE8;
  return (gap * 10_000n + referenceRateE8 - 1n) / referenceRateE8;
}

/** `get_currency_balance`: an empty list is a genuine zero balance. */
export function parseBalance(response: unknown, symbol: string, precision: number, label: string): bigint {
  if (!Array.isArray(response)) fail(`${label} is not a balance list`);
  if (response.length === 0) return 0n;
  if (response.length !== 1 || typeof response[0] !== 'string') fail(`${label} returned an unexpected balance list`);
  try {
    return parseAssetUnits(response[0], symbol, precision);
  } catch {
    return fail(`${label} is not a valid ${symbol} amount`);
  }
}

function optionalClaimTime(value: unknown, label: string): number | null {
  const ms = parseChainTime(value, label);
  // The system contract writes the epoch (or 2000-01-01) for "never claimed".
  return ms <= Date.UTC(2000, 0, 2) ? null : ms;
}

function approximateVoteRewards(voter: Record<string, unknown>, globalRow: Record<string, unknown>, nowMs: number): number | null {
  const bucket = Number(globalRow.voters_bucket) / 1e8;
  const total = Number(globalRow.total_unpaid_voteshare);
  const unpaid = Number(voter.unpaid_voteshare);
  const rate = Number(voter.unpaid_voteshare_change_rate);
  if (![bucket, total, unpaid, rate].every(Number.isFinite) || total <= 0 || bucket < 0) return null;
  let updatedAtMs: number;
  try {
    updatedAtMs = parseChainTime(voter.unpaid_voteshare_last_updated, 'vote share update time');
  } catch {
    return null;
  }
  const elapsedSecs = Math.max(0, (nowMs - updatedAtMs) / 1000);
  const estimate = ((unpaid + rate * elapsedSecs) / total) * bucket;
  return Number.isFinite(estimate) && estimate >= 0 ? estimate : null;
}

export function parseVoteStatus(voterResponse: unknown, statsResponse: unknown, globalResponse: unknown, nowMs: number): VoteStatus {
  const voter = onlyRow(voterResponse, 'ram.chz voter record');
  if (text(voter, 'owner', 'ram.chz voter record') !== RAM_CONTRACT) fail('voter lookup returned another account');
  const stats = onlyRow(statsResponse, 'ram.chz stats');
  const systemClaimAtMs = optionalClaimTime(field(voter, 'last_claim_time', 'ram.chz voter record'), 'last vote claim');
  const attemptSecs = integer(stats, 'last_claim_attempt', 'ram.chz stats');
  const attemptAtMs = attemptSecs === 0n ? null : Number(attemptSecs) * 1000;
  const lastClaimAtMs = systemClaimAtMs === null
    ? attemptAtMs
    : attemptAtMs === null ? systemClaimAtMs : Math.max(systemClaimAtMs, attemptAtMs);
  let claimableWaxApprox: number | null = null;
  try {
    claimableWaxApprox = approximateVoteRewards(voter, onlyRow(globalResponse, 'eosio global'), nowMs);
  } catch {
    // Display only: an unreadable estimate is shown as unknown.
  }
  return { lastClaimAtMs, claimPending: flag(stats, 'claim_pending', 'ram.chz stats'), claimableWaxApprox };
}

interface Info {
  headBlockNum: number;
  headBlockTimeMs: number;
  lastIrreversibleBlockNum: number;
}

export function parseInfo(response: unknown, localNowMs: number): Info {
  const row = record(response, 'chain info');
  if (text(row, 'chain_id', 'chain info') !== CHAIN_ID) fail('the node is not on WAX mainnet');
  const headBlockTimeMs = parseChainTime(field(row, 'head_block_time', 'chain info'), 'head block time');
  if (Math.abs(localNowMs - headBlockTimeMs) > MAX_HEAD_AGE_MS) {
    fail('the node is behind the chain, or this computer\'s clock is wrong');
  }
  const headBlockNum = Number(integer(row, 'head_block_num', 'chain info'));
  const lastIrreversibleBlockNum = Number(integer(row, 'last_irreversible_block_num', 'chain info'));
  if (lastIrreversibleBlockNum > headBlockNum) fail('chain info is inconsistent');
  return { headBlockNum, headBlockTimeMs, lastIrreversibleBlockNum };
}

/** Transferable RAM and available CPU from a `get_account` answer. */
export function parseAccountResources(response: unknown, account: string): { freeRamBytes: bigint; cpuAvailableUs: bigint } {
  const row = record(response, 'account');
  if (text(row, 'account_name', 'account') !== account) fail('account lookup returned another account');
  const quota = integer(row, 'ram_quota', 'account');
  const usage = integer(row, 'ram_usage', 'account');
  const cpu = record(field(row, 'cpu_limit', 'account'), 'account CPU limit');
  return {
    freeRamBytes: quota > usage ? quota - usage : 0n,
    cpuAvailableUs: integer(cpu, 'available', 'account CPU limit'),
  };
}

const tableRow = (code: string, table: string, extra: Record<string, unknown> = {}) => ({
  json: true, code, scope: code, table, limit: 1, ...extra,
});

/**
 * One consistent read of everything a decision needs, from a single node. The
 * head block is checked before and after so the figures belong together.
 */
export async function readSnapshot(
  post: ChainPost,
  account: string,
  now: () => number = Date.now,
): Promise<ChainSnapshot> {
  const before = parseInfo(await post('get_info', {}), now());
  const contract = parseContractConfig(await post('get_table_rows', tableRow(RAM_CONTRACT, 'config')));
  const poolId = contract.alcorMarketId.toString();
  const [stats, market, pool, voter, globalRow, liquidWax, cheesePool, wallet, accountInfo] = await Promise.all([
    post('get_table_rows', tableRow(RAM_CONTRACT, 'stats')),
    post('get_table_rows', tableRow('eosio', 'rammarket')),
    post('get_table_rows', tableRow(ALCOR_SWAP_CONTRACT, 'pools', { lower_bound: poolId, upper_bound: poolId })),
    post('get_table_rows', tableRow('eosio', 'voters', { lower_bound: RAM_CONTRACT, upper_bound: RAM_CONTRACT })),
    post('get_table_rows', tableRow('eosio', 'global')),
    post('get_currency_balance', { code: WAX_CONTRACT, account: RAM_CONTRACT, symbol: 'WAX' }),
    post('get_currency_balance', { code: CHEESE_CONTRACT, account: RAM_CONTRACT, symbol: 'CHEESE' }),
    post('get_currency_balance', { code: CHEESE_CONTRACT, account, symbol: 'CHEESE' }),
    post('get_account', { account_name: account }),
  ]);
  const after = parseInfo(await post('get_info', {}), now());
  if (after.headBlockTimeMs < before.headBlockTimeMs || after.headBlockTimeMs - before.headBlockTimeMs > MAX_SNAPSHOT_SPAN_MS) {
    fail('the chain moved too far while it was being read; run again');
  }
  const resources = parseAccountResources(accountInfo, account);
  return {
    ...after,
    account,
    walletCheeseUnits: parseBalance(wallet, 'CHEESE', 4, `${account} CHEESE balance`),
    accountFreeRamBytes: resources.freeRamBytes,
    cpuAvailableUs: resources.cpuAvailableUs,
    contract,
    liquidWaxE8: parseBalance(liquidWax, 'WAX', 8, 'ram.chz WAX balance'),
    cheesePoolUnits: parseBalance(cheesePool, 'CHEESE', 4, 'ram.chz CHEESE balance'),
    market: parseRamMarket(market),
    rate: parseAlcorRate(pool, contract.alcorMarketId),
    votes: parseVoteStatus(voter, stats, globalRow, after.headBlockTimeMs),
  };
}
