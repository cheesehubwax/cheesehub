// Protocol reserves: what the CHEESE protocol accounts hold right now, valued
// in WAX. Admin-only view (see /admin → Reserves).
//
// Rules:
//  - WAX, CHEESE, stakes and RAM come straight from chain nodes; other token
//    balances come from the history indexer's token list.
//  - Alcor names the pools an account is in; the position amounts come from the
//    chain, sized at each pool's current price (uncollected fees not included).
//  - A token counts toward a total only when Alcor publishes a trusted price
//    for it (`safe_system_price`); everything else is listed, never valued.
//  - A read that fails is reported in `failed` and leaves its part out of the
//    sums, which are then flagged incomplete. It is never treated as zero.
//  - eosio.null (nulled CHEESE) is reported separately and never added in.
import { fetchTableRows, waxRpcCall, fetchAllTokenBalances } from '@/lib/waxRpcFallback';
import { fetchAllAmmPools, type AnyAmmPool } from '@/lib/lpVenues';
import { positionRawAmounts, rangeState, type RangeState } from '@/lib/alcorV3Amounts';
import { withRetry, ALCOR_POOL_CONCURRENCY, TACO_SHARE_CONTRACT, DEFIBOX_SHARE_CONTRACT } from '@/lib/folio/pooled';
import { fetchRamPricePerByte } from '@/lib/cheeseRam';
import { mapLimit } from '@/lib/chainRequest';

export const PROTOCOL_ACCOUNTS = [
  'liquidcheese', 'cheesepromoz', 'cheesefarmzz', 'cheesereserv', 'ram.chz',
  'cheesenftwax', 'cheeseairdrp', 'cheesebuildr', 'cheeseburner', 'cheesepowerz',
  'crypt.cheese', 'hole.cheese', 'xcheeseliqst',
] as const;

export const NULL_ACCOUNT = 'eosio.null';
export const WAX_KEY = 'eosio.token:WAX';
export const CHEESE_KEY = 'cheeseburger:CHEESE';
export const RAM_KEY = 'eosio:RAM';
/** Accounts read at once, so 13 accounts don't burst every node together. */
export const ACCOUNT_CONCURRENCY = 3;

export const tokenKey = (contract: string, symbol: string) => `${contract}:${symbol.toUpperCase()}`;

/* ------------------------------------------------------------------ prices */

export interface ReservePrices {
  /** WAX per whole token, keyed `contract:SYMBOL`. Only trusted prices. */
  waxPer: Map<string, number>;
  /** USD per WAX through the WAXUSDC bridge, or null when unavailable. */
  waxUsd: number | null;
}

interface AlcorTokenRow { symbol?: string; contract?: string; safe_system_price?: number | string }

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

export interface RamInfo { quota: number; usage: number; wax: number | null }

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
  tokens: { list: RawToken[]; stale: boolean } | null;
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

/* --------------------------------------------------------- pure valuation */

function line(prices: ReservePrices, contract: string, symbol: string, qty: number): TokenLine {
  const key = tokenKey(contract, symbol);
  return { key, contract, symbol: symbol.toUpperCase(), qty, wax: waxValue(prices, key, qty) };
}

function position(prices: ReservePrices, base: Omit<LpPosition, 'a' | 'b' | 'wax'>, a: TokenLine, b: TokenLine): LpPosition {
  const wax = a.wax == null && b.wax == null ? null : (a.wax ?? 0) + (b.wax ?? 0);
  return { ...base, a, b, wax };
}

/** Turns one account's raw readings into valued holdings. Pure. */
export function buildAccount(raw: RawAccount, prices: ReservePrices, ramPricePerByte: number | null, pools: AmmPools): AccountReserves {
  const failed: ReservePart[] = [];
  const liquid: TokenLine[] = [];
  const positions: LpPosition[] = [];

  let stake: StakeInfo | null = null;
  let ram: RamInfo | null = null;
  if (!raw.info || !raw.delband) {
    failed.push('account');
  } else {
    const wax = amount(raw.info.core_liquid_balance);
    if (wax > 0) liquid.push(line(prices, 'eosio.token', 'WAX', wax));
    let cpu = 0, net = 0, toOthers = 0;
    for (const row of raw.delband) {
      if (row.from !== raw.account) continue;
      const c = amount(row.cpu_weight), n = amount(row.net_weight);
      cpu += c; net += n;
      if (row.to !== raw.account) toOthers += c + n;
    }
    const unstaking = amount(raw.info.refund_request?.cpu_amount) + amount(raw.info.refund_request?.net_amount);
    stake = { cpu, net, toOthers, unstaking, total: cpu + net + unstaking };
    const quota = Number(raw.info.ram_quota ?? 0) || 0;
    ram = { quota, usage: Number(raw.info.ram_usage ?? 0) || 0, wax: ramPricePerByte != null ? quota * ramPricePerByte : null };
  }

  if (raw.cheese == null) failed.push('cheese');
  else if (raw.cheese > 0) liquid.push(line(prices, 'cheeseburger', 'CHEESE', raw.cheese));

  if (!raw.tokens) {
    failed.push('tokens');
  } else {
    const shares = { taco: [] as RawToken[], defibox: [] as RawToken[] };
    for (const t of raw.tokens.list) {
      if (!(t.amount > 0)) continue;
      const key = tokenKey(t.contract, t.symbol);
      if (key === WAX_KEY || key === CHEESE_KEY) continue; // read from the chain above
      if (t.contract === TACO_SHARE_CONTRACT) shares.taco.push(t);
      else if (t.contract === DEFIBOX_SHARE_CONTRACT) shares.defibox.push(t);
      else liquid.push(line(prices, t.contract, t.symbol, t.amount));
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
        const a = line(prices, pool.contractA, pool.symbolA, floorTo(frac * pool.reserveA, pool.precisionA ?? 8));
        const b = line(prices, pool.contractB, pool.symbolB, floorTo(frac * pool.reserveB, pool.precisionB ?? 8));
        positions.push(position(prices, { venue, pair: `${a.symbol} / ${b.symbol}` }, a, b));
      }
    }
  }

  if (!raw.alcor) {
    failed.push('alcor');
  } else {
    for (const p of raw.alcor) {
      const a = line(prices, p.a.contract, p.a.symbol, p.a.qty);
      const b = line(prices, p.b.contract, p.b.symbol, p.b.qty);
      positions.push(position(prices, {
        venue: 'alcor', pair: `${a.symbol} / ${b.symbol}`, poolId: p.poolId, feePct: p.fee / 10_000,
        range: rangeState(p.tick, p.tickLower, p.tickUpper),
      }, a, b));
    }
  }

  const byValue = (x: { wax: number | null }, y: { wax: number | null }) => (y.wax ?? -1) - (x.wax ?? -1);
  liquid.sort(byValue);
  positions.sort(byValue);

  const sum = (xs: { wax: number | null }[]) => xs.reduce((s, x) => s + (x.wax ?? 0), 0);
  const totals: CategoryTotals = { liquid: sum(liquid), staked: stake?.total ?? 0, ram: ram?.wax ?? 0, pooled: sum(positions), total: 0 };
  totals.total = totals.liquid + totals.staked + totals.ram + totals.pooled;
  const unpriced = liquid.filter((l) => l.wax == null).length;
  return { account: raw.account, failed, staleTokens: !!raw.tokens?.stale, liquid, stake, ram, positions, totals, unpriced };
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

/** Every outside read the snapshot makes, so tests can stand in for the chain. */
export interface ReservesIO {
  prices: () => Promise<ReservePrices>;
  ramPrice: () => Promise<number>;
  account: (account: string) => Promise<RawAccount['info']>;
  tableRows: typeof fetchTableRows;
  balance: (code: string, account: string, symbol: string) => Promise<number>;
  tokens: (account: string) => Promise<{ list: RawToken[]; stale: boolean }>;
  /** Ids of the Alcor pools the account has open positions in. */
  alcorPoolIds: (account: string) => Promise<number[]>;
  ammPools: (venue: 'taco' | 'defibox') => Promise<AnyAmmPool[]>;
}

const ALCOR_API = 'https://wax.alcor.exchange/api/v2';

async function alcorJson<T>(path: string): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12_000);
  try {
    const res = await fetch(`${ALCOR_API}${path}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`Alcor ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const LIVE_IO: ReservesIO = {
  prices: async () => {
    const rows = await alcorJson<AlcorTokenRow[]>('/tokens');
    if (!Array.isArray(rows) || rows.length === 0) throw new Error('Alcor token list unavailable');
    return pricesFromAlcor(rows);
  },
  ramPrice: fetchRamPricePerByte,
  account: (account) => waxRpcCall<RawAccount['info']>('/v1/chain/get_account', { account_name: account }),
  tableRows: fetchTableRows,
  balance: async (code, account, symbol) => {
    const rows = await waxRpcCall<string[]>('/v1/chain/get_currency_balance', { code, account, symbol });
    if (!Array.isArray(rows)) throw new Error('Unexpected balance answer');
    return amount(rows[0]);
  },
  tokens: async (account) => {
    const res = await fetchAllTokenBalances(account);
    return {
      list: res.tokens.map((t) => ({ contract: t.contract, symbol: t.symbol, amount: Number(t.amount) || 0 })),
      stale: res.isStale,
    };
  },
  alcorPoolIds: async (account) => {
    const data = await alcorJson<{ pool?: number; closed?: boolean }[]>(`/account/${encodeURIComponent(account)}/positions`);
    if (!Array.isArray(data)) throw new Error('Unexpected Alcor positions');
    return [...new Set(data.filter((p) => !p.closed && Number.isFinite(Number(p.pool))).map((p) => Number(p.pool)))];
  },
  ammPools: fetchAllAmmPools,
};

async function readAlcor(account: string, io: ReservesIO, poolCache: Map<number, Promise<ChainPool>>, delayMs: number): Promise<RawAlcorPosition[]> {
  const ids = await withRetry(() => io.alcorPoolIds(account), undefined, delayMs);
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
  }, undefined, delayMs));
  return perPool.flat();
}

const orNull = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

async function readAccount(account: string, io: ReservesIO, poolCache: Map<number, Promise<ChainPool>>, delayMs: number): Promise<RawAccount> {
  const [info, delband, cheese, tokens, alcor] = await Promise.all([
    orNull(io.account(account)),
    orNull(io.tableRows<NonNullable<RawAccount['delband']>[number]>({ code: 'eosio', scope: account, table: 'delband', limit: 200 })
      .then((res) => {
        if (res.more) throw new Error('more stake rows than one read returns');
        return res.rows;
      })),
    orNull(io.balance('cheeseburger', account, 'CHEESE')),
    orNull(io.tokens(account)),
    orNull(readAlcor(account, io, poolCache, delayMs)),
  ]);
  return { account, info: info && typeof info === 'object' && 'ram_quota' in info ? info : null, delband, cheese, tokens, alcor };
}

/**
 * Reads every protocol account and values it. Throws only when prices cannot
 * be read at all (nothing could be valued); every other failure is flagged.
 */
export async function fetchProtocolReserves(
  io: ReservesIO = LIVE_IO,
  accounts: readonly string[] = PROTOCOL_ACCOUNTS,
  retryDelayMs = 600,
): Promise<ReservesSnapshot> {
  const [prices, ramPrice, nulled] = await Promise.all([
    io.prices(),
    orNull(io.ramPrice()),
    orNull(io.balance('cheeseburger', NULL_ACCOUNT, 'CHEESE')),
  ]);
  const poolCache = new Map<number, Promise<ChainPool>>();
  const raws = await mapLimit([...accounts], ACCOUNT_CONCURRENCY, (a) => readAccount(a, io, poolCache, retryDelayMs));

  const holds = (contract: string) => raws.some((r) => r.tokens?.list.some((t) => t.contract === contract && t.amount > 0));
  const [taco, defibox] = await Promise.all([
    holds(TACO_SHARE_CONTRACT) ? orNull(io.ammPools('taco')) : Promise.resolve([] as AnyAmmPool[]),
    holds(DEFIBOX_SHARE_CONTRACT) ? orNull(io.ammPools('defibox')) : Promise.resolve([] as AnyAmmPool[]),
  ]);
  const ram = ramPrice != null && ramPrice > 0 ? ramPrice : null;
  const built = raws.map((r) => buildAccount(r, prices, ram, { taco, defibox }));
  return summarize(built, prices, ram, nulled, Date.now());
}

/** The protocol's own tokens: their value depends on the protocol itself. */
export const OWN_TOKEN_KEYS: readonly string[] = [CHEESE_KEY, 'hole.cheese:HOLE'];

/** Total without the protocol's own tokens (CHEESE and HOLE). */
export function totalExcludingOwnTokens(snapshot: Pick<ReservesSnapshot, 'totals' | 'byAsset'>): number {
  const own = snapshot.byAsset.filter((a) => OWN_TOKEN_KEYS.includes(a.key)).reduce((s, a) => s + a.wax, 0);
  return snapshot.totals.total - own;
}
