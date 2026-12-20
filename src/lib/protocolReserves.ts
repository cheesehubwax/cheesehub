// Protocol reserves: what the CHEESE protocol accounts hold right now, valued
// in WAX. Admin-only view (see /admin → Reserves).
//
// Rules:
//  - Everything counted is read from chain nodes. The history indexer only
//    suggests which other token contracts to look at: indexers differ and one
//    was seen omitting a whole contract, so the contracts in ALWAYS_READ are
//    read from the chain for every account regardless.
//  - Alcor names the pools an account is in; the position amounts come from the
//    chain, sized at each pool's current price (uncollected fees not included).
//  - A token counts toward a total only when Alcor publishes a trusted price
//    for it (`safe_system_price`); everything else is listed, never valued.
//  - A read that fails is reported in `failed` and leaves its part out of the
//    sums, which are then flagged incomplete. It is never treated as zero.
//  - eosio.null (nulled CHEESE) is reported separately and never added in.
//
// Relative imports of self-contained modules only: the daily logger
// (scripts/protocol-history) runs this same file under Bun. The browser's
// reads live in protocolReservesLive.ts.
import type { AnyAmmPool } from './lpVenues';
import { positionRawAmounts, rangeState, type RangeState } from './alcorV3Amounts';

export const TACO_SHARE_CONTRACT = 'swap.taco';
export const DEFIBOX_SHARE_CONTRACT = 'lptoken.box';
/** Pool reads at once and attempts per read (same limits as the Folio pool reader). */
const ALCOR_POOL_CONCURRENCY = 3;
const READ_ATTEMPTS = 3;

async function withRetry<T>(read: () => Promise<T>, delayMs: number): Promise<T> {
  let last: unknown;
  for (let i = 0; i < READ_ATTEMPTS; i++) {
    try { return await read(); } catch (e) {
      last = e;
      if (i < READ_ATTEMPTS - 1 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
    }
  }
  throw last;
}

async function mapLimit<I, O>(items: I[], limit: number, fn: (item: I) => Promise<O>): Promise<O[]> {
  const out = new Array<O>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}

export const PROTOCOL_ACCOUNTS = [
  'liquidcheese', 'cheesepromoz', 'cheesefarmzz', 'cheesereserv', 'ram.chz',
  'cheesenftwax', 'cheeseairdrp', 'cheesebuildr', 'cheeseburner', 'cheesepowerz',
  'crypt.cheese', 'hole.cheese', 'xcheeseliqst', 'rambo.chz',
] as const;

export const NULL_ACCOUNT = 'eosio.null';
export const WAX_KEY = 'eosio.token:WAX';
export const CHEESE_KEY = 'cheeseburger:CHEESE';
export const XCHEESE_KEY = 'x.cheese:XCHEESE';
export const RAM_KEY = 'eosio:RAM';
/** Accounts read at once, so protocol accounts don't burst every node together. */
export const ACCOUNT_CONCURRENCY = 3;

export const tokenKey = (contract: string, symbol: string) => `${contract}:${symbol.toUpperCase()}`;

/* ------------------------------------------------------------------ prices */

export interface ReservePrices {
  /** WAX per whole token, keyed `contract:SYMBOL`. Only trusted prices. */
  waxPer: Map<string, number>;
  /** USD per WAX through the WAXUSDC bridge, or null when unavailable. */
  waxUsd: number | null;
}

export interface AlcorTokenRow { symbol?: string; contract?: string; safe_system_price?: number | string }

/** Builds the price table from Alcor's token list. Pure. */
export function pricesFromAlcor(rows: AlcorTokenRow[]): ReservePrices {
  const waxPer = new Map<string, number>();
  for (const row of rows) {
    const price = Number(row.safe_system_price ?? 0);
    if (!row.symbol || !row.contract || !(price > 0) || !Number.isFinite(price)) continue;
    waxPer.set(tokenKey(row.contract, row.symbol), price);
  }
  waxPer.set(WAX_KEY, 1);
  const waxPerUsdc = waxPer.get('eth.token:WAXUSDC') ?? 0;
  return { waxPer, waxUsd: waxPerUsdc > 0 ? 1 / waxPerUsdc : null };
}

/** WAX value of an amount, or null when the token has no trusted price. */
export function waxValue(prices: ReservePrices, key: string, qty: number): number | null {
  const price = prices.waxPer.get(key);
  return price != null && Number.isFinite(qty) ? qty * price : null;
}

/* ------------------------------------------------------------------- types */

export interface TokenLine {
  key: string;
  contract: string;
  symbol: string;
  qty: number;
  /** WAX value, or null when the token has no trusted price. */
  wax: number | null;
}

export interface LpPosition {
  venue: 'alcor' | 'taco' | 'defibox';
  pair: string;
  poolId?: number;
  /** Pool fee in percent (Alcor only). */
  feePct?: number;
  range?: RangeState;
  a: TokenLine;
  b: TokenLine;
  /** Sum of the sides with a trusted price; null when neither has one. */
  wax: number | null;
}

export interface StakeInfo {
  cpu: number;
  net: number;
  /** Part of cpu + net this account has staked to other accounts. */
  toOthers: number;
  /** WAX on its way back from an unstake. */
  unstaking: number;
  total: number;
}

/** `usage` is null for days rebuilt from chain history, which does not record it. */
export interface RamInfo { quota: number; usage: number | null; wax: number | null }

export type ReservePart = 'account' | 'cheese' | 'tokens' | 'alcor' | 'taco' | 'defibox';

export interface CategoryTotals { liquid: number; staked: number; ram: number; pooled: number; total: number }

export interface AccountReserves {
  account: string;
  /** Parts that could not be read; their value is missing from the totals. */
  failed: ReservePart[];
  /** The indexer's token list was more than an hour behind. */
  staleTokens: boolean;
  liquid: TokenLine[];
  stake: StakeInfo | null;
  ram: RamInfo | null;
  positions: LpPosition[];
  totals: CategoryTotals;
  /** Held tokens with no trusted price (not counted). */
  unpriced: number;
}

export interface AssetTotal { key: string; label: string; qty: number; wax: number }

export interface ReservesSnapshot {
  at: number;
  accounts: AccountReserves[];
  totals: CategoryTotals;
  /** Largest first; WAX includes staked WAX, RAM is its own line. */
  byAsset: AssetTotal[];
  positionCount: number;
  ramBytes: number;
  /** True when any read failed, so the totals are a lower bound. */
  partial: boolean;
  waxUsd: number | null;
  /** WAX per CHEESE, or null without a trusted price. */
  cheeseWax: number | null;
  ramPricePerByte: number | null;
  /** CHEESE in eosio.null: out of circulation, never part of the totals. */
  nulled: { cheese: number | null; wax: number | null };
}

/* ------------------------------------------------------------ raw readings */

export interface RawToken { contract: string; symbol: string; amount: number }

export interface RawAlcorPosition {
  poolId: number;
  fee: number;
  tick: number;
  tickLower: number;
  tickUpper: number;
  a: { contract: string; symbol: string; qty: number };
  b: { contract: string; symbol: string; qty: number };
}

export interface RawAccount {
  account: string;
  /** get_account result, or null when it could not be read. */
  info: {
    core_liquid_balance?: string;
    ram_quota?: number | string;
    ram_usage?: number | string;
    refund_request?: { net_amount?: string; cpu_amount?: string } | null;
  } | null;
  delband: { from: string; to: string; net_weight: string; cpu_weight: string }[] | null;
  cheese: number | null;
  /** `incomplete`: a chain read behind this list failed, so amounts may be missing. */
  tokens: { list: RawToken[]; stale: boolean; incomplete?: boolean } | null;
  alcor: RawAlcorPosition[] | null;
}

export interface AmmPools { taco: AnyAmmPool[] | null; defibox: AnyAmmPool[] | null }

const amount = (asset: string | undefined | null): number => {
  const n = parseFloat(String(asset ?? '').trim().split(' ')[0] ?? '');
  return Number.isFinite(n) ? n : 0;
};

function assetMeta(asset: string): { symbol: string; precision: number } {
  const [qty = '', symbol = ''] = String(asset ?? '').trim().split(' ');
  return { symbol: symbol.toUpperCase(), precision: qty.split('.')[1]?.length ?? 0 };
}

/** Round down to the token's precision, as the chain pays out. */
function floorTo(value: number, precision: number): number {
  const f = 10 ** precision;
  return Math.floor(value * f + 1e-9) / f;
}

/* ------------------------------------------- stored form (amounts only) */

export interface StoredToken { contract: string; symbol: string; qty: number }

export interface StoredPosition {
  venue: 'alcor' | 'taco' | 'defibox';
  poolId?: number;
  feePct?: number;
  range?: RangeState;
  a: StoredToken;
  b: StoredToken;
}

/** One account's holdings as plain amounts: no prices, values or totals. */
export interface StoredAccount {
  account: string;
  failed: ReservePart[];
  staleTokens: boolean;
  liquid: StoredToken[];
  stake: Omit<StakeInfo, 'total'> | null;
  ram: { quota: number; usage: number | null } | null;
  positions: StoredPosition[];
}

/**
 * What the daily logger writes: amounts per account plus that moment's market
 * prices. Deliberately holds no combined value; the admin tab does the sums.
 */
export interface StoredSnapshot {
  v: 1;
  at: number;
  accounts: StoredAccount[];
  /** WAX per whole token (trusted prices only) for the tokens held. */
  prices: Record<string, number>;
  waxUsd: number | null;
  ramPricePerByte: number | null;
  nulledCheese: number | null;
  /** Set on days rebuilt afterwards from chain history (see protocolReservesBackfill). */
  src?: 'backfill';
  /** Rebuilt days only: holdings known to exist but not reconstructable, so left out. */
  omitted?: string[];
  /**
   * Rebuilt days from before liquidity positions were recorded anywhere: every
   * `positions` list is empty because it is unknown, not because nothing was pooled.
   */
  noLp?: true;
}

/** Turns one account's raw readings into plain amounts. Pure. */
export function resolveAccount(raw: RawAccount, pools: AmmPools): StoredAccount {
  const failed: ReservePart[] = [];
  const liquid: StoredToken[] = [];
  const positions: StoredPosition[] = [];
  const tok = (contract: string, symbol: string, qty: number): StoredToken => ({ contract, symbol: symbol.toUpperCase(), qty });

  let stake: StoredAccount['stake'] = null;
  let ram: StoredAccount['ram'] = null;
  if (!raw.info || !raw.delband) {
    failed.push('account');
  } else {
    const wax = amount(raw.info.core_liquid_balance);
    if (wax > 0) liquid.push(tok('eosio.token', 'WAX', wax));
    let cpu = 0, net = 0, toOthers = 0;
    for (const row of raw.delband) {
      if (row.from !== raw.account) continue;
      const c = amount(row.cpu_weight), n = amount(row.net_weight);
      cpu += c; net += n;
      if (row.to !== raw.account) toOthers += c + n;
    }
    const unstaking = amount(raw.info.refund_request?.cpu_amount) + amount(raw.info.refund_request?.net_amount);
    stake = { cpu, net, toOthers, unstaking };
    ram = { quota: Number(raw.info.ram_quota ?? 0) || 0, usage: Number(raw.info.ram_usage ?? 0) || 0 };
  }

  if (raw.cheese == null) failed.push('cheese');
  else if (raw.cheese > 0) liquid.push(tok('cheeseburger', 'CHEESE', raw.cheese));

  if (!raw.tokens) {
    failed.push('tokens');
  } else {
    if (raw.tokens.incomplete) failed.push('tokens');
    const shares = { taco: [] as RawToken[], defibox: [] as RawToken[] };
    for (const t of raw.tokens.list) {
      if (!(t.amount > 0)) continue;
      const key = tokenKey(t.contract, t.symbol);
      if (key === WAX_KEY || key === CHEESE_KEY) continue; // read from the chain above
      if (t.contract === TACO_SHARE_CONTRACT) shares.taco.push(t);
      else if (t.contract === DEFIBOX_SHARE_CONTRACT) shares.defibox.push(t);
      else liquid.push(tok(t.contract, t.symbol, t.amount));
    }
    for (const venue of ['taco', 'defibox'] as const) {
      if (!shares[venue].length) continue;
      const list = pools[venue];
      if (!list) { failed.push(venue); continue; }
      const bySymbol = new Map(list.map((p) => [p.shareSymbol.toUpperCase(), p]));
      for (const s of shares[venue]) {
        const pool = bySymbol.get(s.symbol.toUpperCase());
        if (!pool || !(pool.totalShares > 0)) { if (!failed.includes(venue)) failed.push(venue); continue; }
        const frac = s.amount / pool.totalShares;
        positions.push({
          venue,
          a: tok(pool.contractA, pool.symbolA, floorTo(frac * pool.reserveA, pool.precisionA ?? 8)),
          b: tok(pool.contractB, pool.symbolB, floorTo(frac * pool.reserveB, pool.precisionB ?? 8)),
        });
      }
    }
  }

  if (!raw.alcor) {
    failed.push('alcor');
  } else {
    for (const p of raw.alcor) {
      positions.push({
        venue: 'alcor', poolId: p.poolId, feePct: p.fee / 10_000, range: rangeState(p.tick, p.tickLower, p.tickUpper),
        a: tok(p.a.contract, p.a.symbol, p.a.qty), b: tok(p.b.contract, p.b.symbol, p.b.qty),
      });
    }
  }
  return { account: raw.account, failed, staleTokens: !!raw.tokens?.stale, liquid, stake, ram, positions };
}

/* --------------------------------------------------------- pure valuation */

function line(prices: ReservePrices, t: StoredToken): TokenLine {
  const key = tokenKey(t.contract, t.symbol);
  return { key, contract: t.contract, symbol: t.symbol.toUpperCase(), qty: t.qty, wax: waxValue(prices, key, t.qty) };
}

/** Values one account's amounts at the given prices. Pure. */
export function valueAccount(stored: StoredAccount, prices: ReservePrices, ramPricePerByte: number | null): AccountReserves {
  const liquid = stored.liquid.map((t) => line(prices, t));
  const positions: LpPosition[] = stored.positions.map((p) => {
    const a = line(prices, p.a), b = line(prices, p.b);
    return {
      venue: p.venue, pair: `${a.symbol} / ${b.symbol}`, poolId: p.poolId, feePct: p.feePct, range: p.range, a, b,
      wax: a.wax == null && b.wax == null ? null : (a.wax ?? 0) + (b.wax ?? 0),
    };
  });
  const stake: StakeInfo | null = stored.stake
    ? { ...stored.stake, total: stored.stake.cpu + stored.stake.net + stored.stake.unstaking }
    : null;
  const ram: RamInfo | null = stored.ram
    ? { ...stored.ram, wax: ramPricePerByte != null ? stored.ram.quota * ramPricePerByte : null }
    : null;

  const byValue = (x: { wax: number | null }, y: { wax: number | null }) => (y.wax ?? -1) - (x.wax ?? -1);
  liquid.sort(byValue);
  positions.sort(byValue);

  const sum = (xs: { wax: number | null }[]) => xs.reduce((s, x) => s + (x.wax ?? 0), 0);
  const totals: CategoryTotals = { liquid: sum(liquid), staked: stake?.total ?? 0, ram: ram?.wax ?? 0, pooled: sum(positions), total: 0 };
  totals.total = totals.liquid + totals.staked + totals.ram + totals.pooled;
  return {
    account: stored.account, failed: [...stored.failed], staleTokens: stored.staleTokens, liquid, stake, ram, positions, totals,
    unpriced: liquid.filter((l) => l.wax == null).length,
  };
}

/** Raw readings straight to valued holdings. Pure. */
export function buildAccount(raw: RawAccount, prices: ReservePrices, ramPricePerByte: number | null, pools: AmmPools): AccountReserves {
  return valueAccount(resolveAccount(raw, pools), prices, ramPricePerByte);
}

/** Values a stored snapshot (live or logged) with the prices saved in it. Pure. */
export function valueStored(stored: StoredSnapshot): ReservesSnapshot {
  const prices: ReservePrices = { waxPer: new Map(Object.entries(stored.prices)), waxUsd: stored.waxUsd };
  prices.waxPer.set(WAX_KEY, 1);
  const ram = stored.ramPricePerByte != null && stored.ramPricePerByte > 0 ? stored.ramPricePerByte : null;
  return summarize(stored.accounts.map((a) => valueAccount(a, prices, ram)), prices, ram, stored.nulledCheese, stored.at);
}

/** True when every reading in the snapshot succeeded, so it is safe to log. */
export function isCompleteSnapshot(stored: StoredSnapshot): boolean {
  return stored.ramPricePerByte != null && stored.nulledCheese != null && stored.waxUsd != null
    && stored.prices[CHEESE_KEY] > 0
    && stored.accounts.length > 0
    && stored.accounts.every((a) => a.failed.length === 0 && !a.staleTokens);
}

/** Combines the accounts into the protocol-wide picture. Pure. */
export function summarize(
  accounts: AccountReserves[],
  prices: ReservePrices,
  ramPricePerByte: number | null,
  nulledCheese: number | null,
  at: number,
): ReservesSnapshot {
  const totals: CategoryTotals = { liquid: 0, staked: 0, ram: 0, pooled: 0, total: 0 };
  const assets = new Map<string, AssetTotal>();
  const addAsset = (key: string, label: string, qty: number, wax: number | null) => {
    if (wax == null) return;
    const row = assets.get(key) ?? { key, label, qty: 0, wax: 0 };
    row.qty += qty; row.wax += wax;
    assets.set(key, row);
  };
  let positionCount = 0, ramBytes = 0;
  for (const acc of accounts) {
    for (const k of ['liquid', 'staked', 'ram', 'pooled', 'total'] as const) totals[k] += acc.totals[k];
    for (const l of acc.liquid) addAsset(l.key, l.symbol, l.qty, l.wax);
    for (const p of acc.positions) { addAsset(p.a.key, p.a.symbol, p.a.qty, p.a.wax); addAsset(p.b.key, p.b.symbol, p.b.qty, p.b.wax); }
    if (acc.stake) addAsset(WAX_KEY, 'WAX', acc.stake.total, acc.stake.total);
    if (acc.ram) { ramBytes += acc.ram.quota; addAsset(RAM_KEY, 'RAM', acc.ram.quota, acc.ram.wax); }
    positionCount += acc.positions.length;
  }
  return {
    at,
    accounts,
    totals,
    byAsset: [...assets.values()].filter((a) => a.wax > 0).sort((a, b) => b.wax - a.wax),
    positionCount,
    ramBytes,
    partial: ramPricePerByte == null || accounts.some((a) => a.failed.length > 0),
    waxUsd: prices.waxUsd,
    cheeseWax: prices.waxPer.get(CHEESE_KEY) ?? null,
    ramPricePerByte,
    nulled: { cheese: nulledCheese, wax: nulledCheese == null ? null : waxValue(prices, CHEESE_KEY, nulledCheese) },
  };
}

/* ------------------------------------------------------------------ reads */

interface ChainPool {
  id: number;
  fee: number;
  tokenA: { contract: string; quantity: string };
  tokenB: { contract: string; quantity: string };
  currSlot: { sqrtPriceX64: string; tick: number };
}

interface ChainPosition { owner: string; liquidity: string | number; tickLower: number; tickUpper: number }

export interface TableParams {
  code: string; scope: string; table: string; limit?: number;
  lower_bound?: string; upper_bound?: string; index_position?: number; key_type?: string;
}

/** Every outside read the snapshot makes, so tests and the logger can supply their own. */
export interface ReservesIO {
  prices: () => Promise<ReservePrices>;
  ramPrice: () => Promise<number>;
  account: (account: string) => Promise<RawAccount['info']>;
  tableRows: <T>(params: TableParams) => Promise<{ rows: T[]; more?: boolean | string }>;
  balance: (code: string, account: string, symbol: string) => Promise<number>;
  /** The indexer's token list: used to discover contracts, never for counted amounts. */
  tokens: (account: string) => Promise<{ list: RawToken[]; stale: boolean }>;
  /** Every balance the account holds in one token contract, as chain assets ("1.0000 CHEESE"). */
  contractBalances: (code: string, account: string) => Promise<string[]>;
  /** Ids of the Alcor pools the account has open positions in. */
  alcorPoolIds: (account: string) => Promise<number[]>;
  ammPools: (venue: 'taco' | 'defibox') => Promise<AnyAmmPool[]>;
}

async function readAlcor(account: string, io: ReservesIO, poolCache: Map<number, Promise<ChainPool>>, delayMs: number): Promise<RawAlcorPosition[]> {
  const ids = await withRetry(() => io.alcorPoolIds(account), delayMs);
  const readPool = (id: number) => {
    let hit = poolCache.get(id);
    if (!hit) {
      hit = io.tableRows<ChainPool>({
        code: 'swap.alcor', scope: 'swap.alcor', table: 'pools', lower_bound: String(id), upper_bound: String(id), limit: 1,
      }).then((res) => {
        const pool = res?.rows?.[0];
        if (!pool || Number(pool.id) !== id) throw new Error(`Alcor pool ${id} not found`);
        return pool;
      });
      poolCache.set(id, hit);
      hit.catch(() => poolCache.delete(id));
    }
    return hit;
  };
  const perPool = await mapLimit(ids, ALCOR_POOL_CONCURRENCY, (id) => withRetry(async () => {
    const [posRes, pool] = await Promise.all([
      io.tableRows<ChainPosition>({
        code: 'swap.alcor', scope: String(id), table: 'positions',
        index_position: 3, key_type: 'name', lower_bound: account, upper_bound: account, limit: 100,
      }),
      readPool(id),
    ]);
    if (posRes?.more) throw new Error(`Alcor pool ${id} has more positions than one read returns`);
    const a = assetMeta(pool.tokenA.quantity), b = assetMeta(pool.tokenB.quantity);
    const out: RawAlcorPosition[] = [];
    for (const pos of posRes?.rows ?? []) {
      if (pos.owner !== account || !(Number(pos.liquidity) > 0)) continue;
      const raw = positionRawAmounts(Number(pos.liquidity), pos.tickLower, pos.tickUpper, pool.currSlot?.sqrtPriceX64);
      if (!raw) throw new Error(`Alcor pool ${id} has no usable price`);
      out.push({
        poolId: id, fee: Number(pool.fee) || 0, tick: Number(pool.currSlot.tick), tickLower: pos.tickLower, tickUpper: pos.tickUpper,
        a: { contract: pool.tokenA.contract, symbol: a.symbol, qty: floorTo(raw.rawA / 10 ** a.precision, a.precision) },
        b: { contract: pool.tokenB.contract, symbol: b.symbol, qty: floorTo(raw.rawB / 10 ** b.precision, b.precision) },
      });
    }
    return out;
  }, delayMs));
  return perPool.flat();
}

const orNull = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

/**
 * Token contracts read from the chain for every account, whatever the indexer
 * says: CHEESE, HOLE, xCHEESE, both pool-share contracts and the main paired tokens.
 */
export const ALWAYS_READ: readonly string[] = [
  'cheeseburger', 'hole.cheese', 'x.cheese', TACO_SHARE_CONTRACT, DEFIBOX_SHARE_CONTRACT,
  'eth.token', 'token.fusion', 'lsw.alcor', 'wrap.alcor',
];
const CONTRACT_CONCURRENCY = 4;

async function readTokens(
  account: string, io: ReservesIO, prices: ReservePrices, delayMs: number,
): Promise<{ cheese: number | null; tokens: RawAccount['tokens'] }> {
  const indexed = await orNull(io.tokens(account));
  // Also read any other contract the indexer lists a trusted-price token for.
  const contracts = new Set<string>(ALWAYS_READ);
  for (const t of indexed?.list ?? []) {
    if (t.amount > 0 && prices.waxPer.has(tokenKey(t.contract, t.symbol))) contracts.add(t.contract);
  }
  contracts.delete('eosio.token'); // liquid WAX comes from get_account
  const reads = await mapLimit([...contracts], CONTRACT_CONCURRENCY, async (code) => {
    const rows = await orNull(withRetry(async () => {
      const out = await io.contractBalances(code, account);
      if (!Array.isArray(out)) throw new Error('Unexpected balance answer');
      return out;
    }, delayMs));
    return [code, rows] as const;
  });

  const list: RawToken[] = [];
  let incomplete = !indexed;
  let cheese: number | null = null;
  const onChain = new Set<string>();
  for (const [code, rows] of reads) {
    if (!rows) { incomplete = true; continue; }
    onChain.add(code);
    for (const row of rows) {
      const meta = assetMeta(row);
      if (meta.symbol) list.push({ contract: code, symbol: meta.symbol, amount: amount(row) });
    }
    if (code === 'cheeseburger') cheese = list.find((t) => t.contract === code && t.symbol === 'CHEESE')?.amount ?? 0;
  }
  // Contracts not read from the chain (no trusted price, or the read failed) keep the indexer's amount.
  for (const t of indexed?.list ?? []) if (!onChain.has(t.contract)) list.push(t);
  return { cheese, tokens: { list, stale: !!indexed?.stale, incomplete } };
}

async function readAccount(
  account: string, io: ReservesIO, prices: ReservePrices, poolCache: Map<number, Promise<ChainPool>>, delayMs: number,
): Promise<RawAccount> {
  const [info, delband, held, alcor] = await Promise.all([
    orNull(io.account(account)),
    orNull(io.tableRows<NonNullable<RawAccount['delband']>[number]>({ code: 'eosio', scope: account, table: 'delband', limit: 200 })
      .then((res) => {
        if (res.more) throw new Error('more stake rows than one read returns');
        return res.rows;
      })),
    readTokens(account, io, prices, delayMs),
    orNull(readAlcor(account, io, poolCache, delayMs)),
  ]);
  return {
    account, info: info && typeof info === 'object' && 'ram_quota' in info ? info : null, delband,
    cheese: held.cheese, tokens: held.tokens, alcor,
  };
}

/**
 * Reads every protocol account into plain amounts plus current prices. Throws
 * only when prices cannot be read at all; every other failure is flagged.
 */
export async function readReserves(
  io: ReservesIO,
  accounts: readonly string[] = PROTOCOL_ACCOUNTS,
  retryDelayMs = 600,
): Promise<StoredSnapshot> {
  const [prices, ramPrice, nulled] = await Promise.all([
    io.prices(),
    orNull(io.ramPrice()),
    orNull(io.balance('cheeseburger', NULL_ACCOUNT, 'CHEESE')),
  ]);
  const poolCache = new Map<number, Promise<ChainPool>>();
  const raws = await mapLimit([...accounts], ACCOUNT_CONCURRENCY, (a) => readAccount(a, io, prices, poolCache, retryDelayMs));

  const holds = (contract: string) => raws.some((r) => r.tokens?.list.some((t) => t.contract === contract && t.amount > 0));
  const [taco, defibox] = await Promise.all([
    holds(TACO_SHARE_CONTRACT) ? orNull(io.ammPools('taco')) : Promise.resolve([] as AnyAmmPool[]),
    holds(DEFIBOX_SHARE_CONTRACT) ? orNull(io.ammPools('defibox')) : Promise.resolve([] as AnyAmmPool[]),
  ]);
  const stored = raws.map((r) => resolveAccount(r, { taco, defibox }));

  // Keep only the prices of tokens actually held (plus CHEESE for the nulled line).
  const held = new Set<string>([CHEESE_KEY]);
  for (const a of stored) {
    for (const t of a.liquid) held.add(tokenKey(t.contract, t.symbol));
    for (const p of a.positions) { held.add(tokenKey(p.a.contract, p.a.symbol)); held.add(tokenKey(p.b.contract, p.b.symbol)); }
  }
  const kept: Record<string, number> = {};
  for (const key of [...held].sort()) {
    const price = prices.waxPer.get(key);
    if (price != null && key !== WAX_KEY) kept[key] = price;
  }
  return {
    v: 1, at: Date.now(), accounts: stored, prices: kept, waxUsd: prices.waxUsd,
    ramPricePerByte: ramPrice != null && ramPrice > 0 ? ramPrice : null, nulledCheese: nulled,
  };
}

/** Reads every protocol account and values it. */
export async function fetchProtocolReserves(
  io: ReservesIO,
  accounts: readonly string[] = PROTOCOL_ACCOUNTS,
  retryDelayMs = 600,
): Promise<ReservesSnapshot> {
  return valueStored(await readReserves(io, accounts, retryDelayMs));
}

/** The protocol's own tokens: their value depends on the protocol itself. */
export const OWN_TOKEN_KEYS: readonly string[] = [CHEESE_KEY, 'hole.cheese:HOLE', XCHEESE_KEY];

/** Total without the protocol's own tokens (CHEESE, HOLE and xCHEESE). */
export function totalExcludingOwnTokens(snapshot: Pick<ReservesSnapshot, 'totals' | 'byAsset'>): number {
  const own = snapshot.byAsset.filter((a) => OWN_TOKEN_KEYS.includes(a.key)).reduce((s, a) => s + a.wax, 0);
  return snapshot.totals.total - own;
}

/* ---------------------------------------------------------- logged history */

/** The list of days the daily logger has recorded. */
export interface ReservesHistoryIndex { updatedAt: number; days: string[] }

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Adds a day to the index: unique, valid, oldest first. Pure. */
export function mergeHistoryIndex(index: ReservesHistoryIndex, date: string, at: number): ReservesHistoryIndex {
  const days = new Set((Array.isArray(index?.days) ? index.days : []).filter((d) => typeof d === 'string' && DAY.test(d)));
  if (DAY.test(date)) days.add(date);
  return { updatedAt: at, days: [...days].sort() };
}

/** One recorded day valued for the trend chart. */
export interface ReservesHistoryPoint {
  date: string;
  total: number;
  exOwn: number;
  liquid: number;
  staked: number;
  pooled: number;
  /** RAM market value in WAX; totals keep including this valuation. */
  ram: number;
  /** Owned RAM quantities for charts, independent of market prices. */
  ramBytes?: number;
  accountRamBytes?: Record<string, number | null>;
  waxUsd: number | null;
  /** WAX per CHEESE that day, or null when the day has no CHEESE price. */
  cheeseWax: number | null;
  /** Total per account on that day. */
  accounts: Record<string, number>;
  /** Liquid, staked, pooled, RAM and total per account on that day. */
  parts: Record<string, CategoryTotals>;
  /** True for a day rebuilt afterwards from chain history rather than recorded live. */
  rebuilt: boolean;
  /** Accounts with a part that could not be established that day; their sums are lower bounds. */
  gaps: Record<string, ReservePart[]>;
  /** Rebuilt days only: holdings left out because they cannot be reconstructed. */
  omitted: string[];
  /** True for a day from before liquidity positions were recorded: `pooled` is unknown and the totals leave it out. */
  noLp: boolean;
}

/** Values one logged day. Returns null for a file that is not a usable snapshot. Pure. */
export function historyPoint(date: string, stored: unknown): ReservesHistoryPoint | null {
  const s = stored as StoredSnapshot | null;
  if (!s || s.v !== 1 || !Array.isArray(s.accounts) || typeof s.prices !== 'object' || s.prices == null) return null;
  const snap = valueStored(s);
  return {
    date,
    total: snap.totals.total,
    exOwn: totalExcludingOwnTokens(snap),
    liquid: snap.totals.liquid,
    staked: snap.totals.staked,
    pooled: snap.totals.pooled,
    ram: snap.totals.ram,
    ramBytes: snap.ramBytes,
    accountRamBytes: Object.fromEntries(snap.accounts.map((a) => [a.account, a.ram?.quota ?? null])),
    waxUsd: snap.waxUsd,
    cheeseWax: snap.cheeseWax,
    accounts: Object.fromEntries(snap.accounts.map((a) => [a.account, a.totals.total])),
    parts: Object.fromEntries(snap.accounts.map((a) => [a.account, { ...a.totals }])),
    rebuilt: s.src === 'backfill',
    gaps: Object.fromEntries(snap.accounts.filter((a) => a.failed.length > 0).map((a) => [a.account, a.failed])),
    omitted: Array.isArray(s.omitted) ? s.omitted.filter((o) => typeof o === 'string') : [],
    noLp: s.noLp === true,
  };
}
