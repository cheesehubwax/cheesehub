// Protocol reserves: rebuilding past days the daily logger never recorded.
//
// Sources, and why each is trusted:
//  - Liquidity positions: the snapshots CHEESEAnal recorded at the time
//    (lp-history-data). Positions in pools it does not track cannot be rebuilt
//    and are named in `omitted`, never guessed.
//  - Balances, stake, unstaking WAX and RAM size: table changes ("deltas") from
//    history nodes. Nodes were seen missing changes, so every node's answer is
//    merged, and a series counts only when a node holding the account's whole
//    history answered in full.
//  - Prices: the saved daily price files, limited to tokens Alcor vouches for
//    today. Days from before those files held a token use the daily close of
//    that token's main Alcor WAX pool (the market the saved prices follow),
//    and only when that close reproduces the prices that were later saved.
//    A token with neither stays unvalued, never zero or today's price.
//  - A part that cannot be established is named in `failed`, so the tab drops
//    that day from the combined line instead of drawing it low.
//  - Days before the first liquidity snapshot are rebuilt without positions and
//    marked `noLp`: the tab draws them, says pooled liquidity was not recorded
//    then, and never shows pooled as zero.
//
// Pure functions only, relative imports only: scripts/protocol-history/backfill.ts
// runs this file under Bun and does the network reads itself.
import {
  CHEESE_KEY, DEFIBOX_SHARE_CONTRACT, TACO_SHARE_CONTRACT, WAX_KEY, tokenKey,
  type ReservePart, type StoredAccount, type StoredPosition, type StoredSnapshot, type StoredToken,
} from './protocolReserves';

/** WAX gives every account this much RAM; get_account's quota includes it, the userres row does not. */
export const GIFTED_RAM_BYTES = 1400;
/** Alcor positions outside the pools CHEESEAnal tracks: present today, not rebuildable. */
export const OMITTED_ALCOR = 'alcor:pools-outside-cheeseanal';
/** Days before the first liquidity snapshot: no position of any venue can be rebuilt. */
export const OMITTED_ALL_LP = 'liquidity:not-recorded';
/** Passed instead of positions for a day before liquidity snapshots began. */
export const LP_UNRECORDED = 'unrecorded' as const;

/* ------------------------------------------------------------------ deltas */

/** One recorded change of one table row. */
export interface Delta {
  ts: number;
  block: number;
  code: string;
  table: string;
  pk: string;
  /** False when the row was removed at this block. */
  present: boolean;
  data: Record<string, unknown>;
}

/** Reads one Hyperion delta. Returns null when it is not usable. */
export function parseDelta(raw: unknown): Delta | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  const stamp = typeof r.timestamp === 'string' ? r.timestamp : typeof r['@timestamp'] === 'string' ? (r['@timestamp'] as string) : '';
  const ts = Date.parse(/Z$|[+-]\d\d:\d\d$/.test(stamp) ? stamp : `${stamp}Z`);
  const block = Number(r.block_num);
  if (!Number.isFinite(ts) || !Number.isInteger(block) || block <= 0) return null;
  if (typeof r.code !== 'string' || typeof r.table !== 'string' || r.primary_key == null) return null;
  const data = r.data && typeof r.data === 'object' ? (r.data as Record<string, unknown>) : {};
  return { ts, block, code: r.code, table: r.table, pk: String(r.primary_key), present: !(r.present === 0 || r.present === false), data };
}

const stable = (v: unknown): string =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? `{${Object.keys(v as object).sort().map((k) => `${k}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`
    : JSON.stringify(v) ?? 'null';

const rowKey = (d: Delta) => `${d.code}|${d.table}|${d.pk}`;

/**
 * Union of several nodes' answers, oldest first. Nodes can each miss changes,
 * so the union is the most complete series. Two nodes reporting different
 * contents for the same row in the same block is a conflict and is reported.
 */
export function mergeDeltas(lists: Delta[][]): { deltas: Delta[]; conflicts: string[] } {
  const seen = new Map<string, Delta>();
  const conflicts: string[] = [];
  for (const list of lists) {
    for (const d of list) {
      const key = `${d.block}|${rowKey(d)}`;
      const prev = seen.get(key);
      if (!prev) { seen.set(key, d); continue; }
      // A removed row carries its last contents; only compare rows both nodes say exist.
      if (prev.present !== d.present || (d.present && stable(prev.data) !== stable(d.data))) conflicts.push(key);
    }
  }
  const deltas = [...seen.values()].sort((a, b) => a.block - b.block || a.ts - b.ts);
  return { deltas, conflicts: [...new Set(conflicts)] };
}

/** The rows that existed at `at`: the newest change per row at or before it, removed rows dropped. */
export function rowsAsOf(sorted: Delta[], at: number): Delta[] {
  const rows = new Map<string, Delta>();
  for (const d of sorted) {
    if (d.ts > at) break;
    if (d.present) rows.set(rowKey(d), d); else rows.delete(rowKey(d));
  }
  return [...rows.values()];
}

/**
 * True when a node's history reaches back to the account's creation, so "no
 * change recorded" really means "the row did not exist".
 */
export function coversAccount(firstIndexedBlock: number | null, createdBlock: number | null): boolean {
  if (firstIndexedBlock == null || !(firstIndexedBlock > 0)) return false;
  if (firstIndexedBlock <= 2) return true; // from the start of the chain
  return createdBlock != null && createdBlock > 0 && firstIndexedBlock <= createdBlock;
}

/* --------------------------------------------------- holdings from deltas */

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').trim().split(' ')[0] ?? '');
  return Number.isFinite(n) ? n : 0;
};

export interface ShareHolding { venue: 'taco' | 'defibox'; symbol: string; qty: number }

/** What the chain history says an account held, apart from Alcor positions. */
export interface HeldAt {
  liquid: StoredToken[];
  stake: StoredAccount['stake'];
  ram: StoredAccount['ram'];
  /** Pool share tokens held; their underlying amounts come from the LP snapshots. */
  shares: ShareHolding[];
}

/** Turns the rows that existed at one moment into holdings. Pure. */
export function holdingsFromRows(account: string, rows: Delta[]): HeldAt {
  const liquid: StoredToken[] = [];
  const shares: ShareHolding[] = [];
  let cpu = 0, net = 0, toOthers = 0, unstaking = 0, staked = false;
  let ram: StoredAccount['ram'] = null;
  for (const d of rows) {
    if (d.code === 'eosio') {
      if (d.table === 'delband' && d.data.from === account) {
        const c = num(d.data.cpu_weight), n = num(d.data.net_weight);
        cpu += c; net += n; staked = true;
        if (d.data.to !== account) toOthers += c + n;
      } else if (d.table === 'refunds' && d.data.owner === account) {
        unstaking += num(d.data.cpu_amount) + num(d.data.net_amount);
      } else if (d.table === 'userres' && d.data.owner === account) {
        const bytes = Number(d.data.ram_bytes);
        if (Number.isFinite(bytes) && bytes >= 0) ram = { quota: bytes + GIFTED_RAM_BYTES, usage: null };
      }
      continue;
    }
    if (d.table !== 'accounts' || typeof d.data.symbol !== 'string' || typeof d.data.amount !== 'number') continue;
    const qty = d.data.amount, symbol = d.data.symbol.toUpperCase();
    if (!(qty > 0)) continue;
    if (d.code === TACO_SHARE_CONTRACT) shares.push({ venue: 'taco', symbol, qty });
    else if (d.code === DEFIBOX_SHARE_CONTRACT) shares.push({ venue: 'defibox', symbol, qty });
    else liquid.push({ contract: d.code, symbol, qty });
  }
  const rank = (t: StoredToken) => { const k = tokenKey(t.contract, t.symbol); return k === WAX_KEY ? 0 : k === CHEESE_KEY ? 1 : 2; };
  liquid.sort((a, b) => rank(a) - rank(b) || a.contract.localeCompare(b.contract) || a.symbol.localeCompare(b.symbol));
  // The userres row exists from the account's first resource change; without it nothing here is established.
  return { liquid, stake: ram ? { cpu: staked ? cpu : 0, net: staked ? net : 0, toOthers, unstaking } : null, ram, shares };
}

/* -------------------------------------------- CHEESEAnal liquidity snapshots */

export interface LpSnapProvider { a?: string; cheese?: number; paired?: number }
export interface LpSnapPool {
  venue?: string;
  /** The paired token (the other side from the file's own token). */
  symbol?: string;
  contract?: string;
  poolIds?: (number | string)[];
  /** Paired tokens per one of the file's own token. */
  priceInPaired?: number;
  providers?: LpSnapProvider[];
}
/** `partial` names venues CHEESEAnal could not read for that snapshot. */
export interface LpSnapDay { date?: string; t?: number; pools?: LpSnapPool[]; partial?: string[] }
export interface LpSlot { date: string; t: number }

/** The snapshot to use for a UTC day: midnight's, else the day's first, else noon's. */
export function pickLpSlot(slots: LpSlot[], day: string): LpSlot | null {
  for (const name of [`${day}T00`, day, `${day}T12`]) {
    const hit = slots.find((s) => s.date === name && Number.isFinite(s.t) && s.t > 0);
    if (hit) return hit;
  }
  return null;
}

/**
 * The moment to rebuild a UTC day at. With a liquidity snapshot it is that
 * snapshot's moment. Before the first snapshot day it is the start of the day,
 * with no positions (`slot: null`). A later day without a snapshot is not
 * rebuilt at all (null): its positions existed and would be silently missing.
 */
export function rebuildMoment(slots: LpSlot[], day: string, firstSnapshotDay: string): { at: number; slot: LpSlot | null } | null {
  const slot = pickLpSlot(slots, day);
  if (slot) return { at: slot.t, slot };
  const at = Date.parse(`${day}T00:00:00Z`);
  return day < firstSnapshotDay && Number.isFinite(at) ? { at, slot: null } : null;
}

const VENUES = ['alcor', 'taco', 'defibox'] as const;
type Venue = (typeof VENUES)[number];
const isVenue = (v: unknown): v is Venue => (VENUES as readonly string[]).includes(v as string);

export interface LpPositions {
  byAccount: Map<string, StoredPosition[]>;
  /** `venue:SHARESYMBOL` of the share pools each account's snapshot rows cover. */
  coveredShares: Map<string, Set<string>>;
  /** Venues the snapshot itself says it could not read: unknown that day, not empty. */
  unread: ('alcor' | 'taco' | 'defibox')[];
}

function addPools(
  out: LpPositions, day: LpSnapDay | null, own: { contract: string; symbol: string }, accounts: ReadonlySet<string>, skipPairedKey?: string,
): void {
  for (const pool of day?.pools ?? []) {
    if (!isVenue(pool.venue) || !pool.symbol || !pool.contract) continue;
    if (skipPairedKey && tokenKey(pool.contract, pool.symbol) === skipPairedKey) continue;
    const ids = pool.poolIds ?? [];
    for (const p of pool.providers ?? []) {
      if (!p.a || !accounts.has(p.a)) continue;
      const a = Number(p.cheese), b = Number(p.paired);
      if (!Number.isFinite(a) || !Number.isFinite(b) || (!(a > 0) && !(b > 0))) continue;
      const position: StoredPosition = {
        venue: pool.venue,
        a: { contract: own.contract, symbol: own.symbol, qty: a },
        b: { contract: pool.contract, symbol: pool.symbol.toUpperCase(), qty: b },
      };
      if (pool.venue === 'alcor' && ids.length === 1 && Number.isInteger(Number(ids[0]))) position.poolId = Number(ids[0]);
      const list = out.byAccount.get(p.a) ?? [];
      list.push(position);
      out.byAccount.set(p.a, list);
      if (pool.venue !== 'alcor') {
        const covered = out.coveredShares.get(p.a) ?? new Set<string>();
        for (const id of ids) covered.add(`${pool.venue}:${String(id).toUpperCase()}`);
        out.coveredShares.set(p.a, covered);
      }
    }
  }
}

/**
 * The protocol accounts' positions from one moment's snapshots. The CHEESE/HOLE
 * pools appear in both files and are taken from the CHEESE file only.
 */
export function positionsFromLp(cheeseDay: LpSnapDay, holeDay: LpSnapDay | null, accounts: readonly string[]): LpPositions {
  const unread = VENUES.filter((v) => [...(cheeseDay.partial ?? []), ...(holeDay?.partial ?? [])].includes(v));
  const out: LpPositions = { byAccount: new Map(), coveredShares: new Map(), unread };
  const set = new Set(accounts);
  addPools(out, cheeseDay, { contract: 'cheeseburger', symbol: 'CHEESE' }, set);
  addPools(out, holeDay, { contract: 'hole.cheese', symbol: 'HOLE' }, set, CHEESE_KEY);
  return out;
}

/** WAX price of each paired token implied by the snapshot's pools (Alcor first). */
export function derivedPrices(day: LpSnapDay | null, ownWaxPrice: number | null): Record<string, number> {
  const out: Record<string, number> = {};
  if (!(ownWaxPrice! > 0)) return out;
  const pools = [...(day?.pools ?? [])].sort((x, y) => VENUES.indexOf(x.venue as Venue) - VENUES.indexOf(y.venue as Venue));
  for (const pool of pools) {
    const rate = Number(pool.priceInPaired);
    if (!isVenue(pool.venue) || !pool.symbol || !pool.contract || !(rate > 0) || !Number.isFinite(rate)) continue;
    const key = tokenKey(pool.contract, pool.symbol);
    if (key !== WAX_KEY && out[key] == null) out[key] = ownWaxPrice! / rate;
  }
  return out;
}

/**
 * That day's price table: only tokens in `trusted` (Alcor's vetted list), from
 * the saved daily prices first and the snapshot-implied price second. A token
 * with neither stays unpriced.
 */
export function dayPrices(trusted: ReadonlySet<string>, saved: Record<string, number> | null, derived: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of [...trusted].sort()) {
    if (key === WAX_KEY) continue;
    const price = Number(saved?.[key]) > 0 ? Number(saved![key]) : derived[key];
    if (price > 0 && Number.isFinite(price)) out[key] = price;
  }
  return out;
}

/* ------------------------------------------------ Alcor daily market prices */

export interface AlcorPool {
  id?: number;
  tokenA?: { contract?: string; symbol?: string };
  tokenB?: { contract?: string; symbol?: string };
  tvlUSD?: number;
}
/** One daily candle of an Alcor pool: `close` is tokenB per tokenA at the end of the UTC day starting at `time`. */
export interface DayCandle { time?: number; close?: string | number; volume?: number }

const DAY_MS = 86_400_000;

/** The WAX pool holding the most value for `key` today: the market Alcor's own price for it follows. */
export function waxPoolFor(pools: AlcorPool[], key: string): { id: number; waxIsA: boolean } | null {
  let best: { id: number; waxIsA: boolean } | null = null;
  let bestTvl = 0;
  for (const p of pools) {
    const id = Number(p?.id), tvl = Number(p?.tvlUSD);
    if (!Number.isInteger(id) || id < 0 || !(tvl > bestTvl) || !Number.isFinite(tvl)) continue;
    const a = tokenKey(p.tokenA?.contract ?? '', p.tokenA?.symbol ?? '');
    const b = tokenKey(p.tokenB?.contract ?? '', p.tokenB?.symbol ?? '');
    const waxIsA = a === WAX_KEY && b === key;
    if (!waxIsA && !(a === key && b === WAX_KEY)) continue;
    best = { id, waxIsA };
    bestTvl = tvl;
  }
  return best;
}

/**
 * WAX per token at the start of each UTC day, keyed by that day: the close of
 * the day before, which is the moment the saved daily price files record.
 * Days before the pool's first trade are left out, because until then the
 * "price" is only the number its creator typed in.
 */
export function candlePricesByDay(candles: DayCandle[], waxIsA: boolean): Record<string, number> {
  const sorted = candles.filter((c) => Number.isFinite(Number(c?.time))).sort((x, y) => Number(x.time) - Number(y.time));
  const first = sorted.findIndex((c) => Number(c.volume) > 0);
  const out: Record<string, number> = {};
  if (first < 0) return out;
  for (const c of sorted.slice(first)) {
    const time = Number(c.time), close = Number(c.close);
    if (time % DAY_MS !== 0 || !(close > 0) || !Number.isFinite(close)) continue;
    const wax = waxIsA ? 1 / close : close;
    if (wax > 0 && Number.isFinite(wax)) out[new Date(time + DAY_MS).toISOString().slice(0, 10)] = Number(wax.toPrecision(8));
  }
  return out;
}

/**
 * Whether a pool's daily closes reproduce the prices that were actually saved
 * for the token on the days both exist. `ok` needs at least `minDays` shared
 * days and a median difference within `maxMedian`; otherwise the closes are
 * not used at all.
 */
export function candlesAgree(
  byDay: Record<string, number>, saved: Record<string, number>, minDays = 10, maxMedian = 0.02,
): { ok: boolean; days: number; median: number | null } {
  const diffs: number[] = [];
  for (const [day, price] of Object.entries(saved)) {
    const candle = byDay[day];
    if (price > 0 && Number.isFinite(price) && candle > 0) diffs.push(Math.abs(candle / price - 1));
  }
  if (diffs.length === 0) return { ok: false, days: 0, median: null };
  diffs.sort((x, y) => x - y);
  const mid = diffs.length >> 1;
  const median = diffs.length % 2 ? diffs[mid] : (diffs[mid - 1] + diffs[mid]) / 2;
  return { ok: diffs.length >= minDays && median <= maxMedian, days: diffs.length, median };
}

export interface RamSample { t: number; waxPerKb: number }

/** RAM price per byte from the recorded sample nearest `at`, or null when none is within a day. */
export function ramPriceAt(samples: RamSample[], at: number, maxGapMs = 24 * 3_600_000): number | null {
  let best: RamSample | null = null;
  for (const s of samples) {
    if (!(s?.waxPerKb > 0) || !Number.isFinite(s.t)) continue;
    if (!best || Math.abs(s.t - at) < Math.abs(best.t - at)) best = s;
  }
  return best && Math.abs(best.t - at) <= maxGapMs ? best.waxPerKb / 1024 : null;
}

/* --------------------------------------------------------- one rebuilt day */

export interface RebuildAccountInput {
  account: string;
  /** Merged deltas for this account, oldest first; null when no full-history node answered. */
  deltas: Delta[] | null;
  /** Block time the account was created, when known. */
  createdAt: number | null;
  /** Parts the check against a live reading found unreliable for this account. */
  unreliable: ReservePart[];
}

/** One account on one past day. Pure. */
export function rebuildAccount(
  input: RebuildAccountInput, at: number, lp: LpPositions | typeof LP_UNRECORDED | null,
): { stored: StoredAccount; omitted: string[] } | null {
  const { account } = input;
  if (input.createdAt != null && at < input.createdAt) return null; // did not exist yet
  const failed = new Set<ReservePart>(input.unreliable);
  const omitted: string[] = [];
  let held: HeldAt = { liquid: [], stake: null, ram: null, shares: [] };
  if (!input.deltas) {
    for (const part of ['account', 'cheese', 'tokens'] as const) failed.add(part);
  } else {
    held = holdingsFromRows(account, rowsAsOf(input.deltas, at));
    if (!held.ram || !held.stake) failed.add('account');
  }
  if (lp === LP_UNRECORDED) {
    // Nothing was recorded for any account then; the day says so once (`noLp`).
  } else if (!lp) {
    for (const part of ['alcor', 'taco', 'defibox'] as const) failed.add(part);
  } else {
    for (const venue of lp.unread) failed.add(venue);
    const covered = lp.coveredShares.get(account) ?? new Set<string>();
    for (const s of held.shares) if (!covered.has(`${s.venue}:${s.symbol}`)) omitted.push(`${account} ${s.venue}:${s.symbol}`);
  }
  return {
    stored: {
      account, failed: [...failed], staleTokens: false,
      liquid: held.liquid, stake: held.stake, ram: held.ram,
      positions: lp && lp !== LP_UNRECORDED ? lp.byAccount.get(account) ?? [] : [],
    },
    omitted,
  };
}

export interface RebuildDayInput {
  at: number;
  accounts: RebuildAccountInput[];
  /** `LP_UNRECORDED` for a day before liquidity snapshots began; null when a snapshot should exist but could not be used. */
  lp: LpPositions | typeof LP_UNRECORDED | null;
  prices: Record<string, number>;
  waxUsd: number | null;
  ramPricePerByte: number | null;
  nulledCheese: number | null;
}

/** A whole rebuilt day in the logger's stored form: amounts and prices, no sums. Pure. */
export function rebuildDay(input: RebuildDayInput): StoredSnapshot {
  const accounts: StoredAccount[] = [];
  const noLp = input.lp === LP_UNRECORDED;
  const omitted = new Set<string>([noLp ? OMITTED_ALL_LP : OMITTED_ALCOR]);
  for (const a of input.accounts) {
    const built = rebuildAccount(a, input.at, input.lp);
    if (!built) continue;
    accounts.push(built.stored);
    for (const o of built.omitted) omitted.add(o);
  }
  // Keep only the prices of tokens actually held (plus CHEESE for the nulled line).
  const held = new Set<string>([CHEESE_KEY]);
  for (const a of accounts) {
    for (const t of a.liquid) held.add(tokenKey(t.contract, t.symbol));
    for (const p of a.positions) { held.add(tokenKey(p.a.contract, p.a.symbol)); held.add(tokenKey(p.b.contract, p.b.symbol)); }
  }
  const prices: Record<string, number> = {};
  for (const key of Object.keys(input.prices).sort()) if (held.has(key) && key !== WAX_KEY) prices[key] = input.prices[key];
  return {
    v: 1, at: input.at, accounts, prices, waxUsd: input.waxUsd,
    ramPricePerByte: input.ramPricePerByte, nulledCheese: input.nulledCheese,
    src: 'backfill', omitted: [...omitted].sort(), ...(noLp ? { noLp: true as const } : {}),
  };
}

/** A rebuilt day is worth writing only with accounts and a CHEESE price. */
export function isWritableRebuild(day: StoredSnapshot): boolean {
  return day.src === 'backfill' && day.accounts.length > 0 && day.prices[CHEESE_KEY] > 0;
}

/* ------------------------------------------------- check against live data */

const close = (a: number, b: number) => Math.abs(a - b) <= 1e-7 * Math.max(1, Math.abs(a), Math.abs(b));

export interface LiveMismatch { account: string; part: ReservePart; what: string; rebuilt: number; live: number }

/**
 * Compares holdings rebuilt from history with a live chain reading of the same
 * moment. `candidates` are the rebuild at a few instants around the reading
 * (it takes a while, and balances can move meanwhile): a figure passes when any
 * candidate matches. Only tokens in `counted` (those with a trusted price) are
 * compared; RAM in use is not part of history and is ignored.
 */
export function compareWithLive(candidates: HeldAt[], live: StoredAccount, counted: ReadonlySet<string>): LiveMismatch[] {
  const out: LiveMismatch[] = [];
  const check = (part: ReservePart, what: string, liveValue: number, pick: (h: HeldAt) => number) => {
    const values = candidates.map(pick);
    if (!values.some((v) => close(v, liveValue))) out.push({ account: live.account, part, what, rebuilt: values[Math.floor(values.length / 2)] ?? NaN, live: liveValue });
  };
  if (live.stake) {
    for (const k of ['cpu', 'net', 'toOthers', 'unstaking'] as const) check('account', `stake.${k}`, live.stake[k], (h) => h.stake?.[k] ?? NaN);
  }
  if (live.ram) check('account', 'ram.quota', live.ram.quota, (h) => h.ram?.quota ?? NaN);
  const qty = (list: StoredToken[], key: string) => list.find((t) => tokenKey(t.contract, t.symbol) === key)?.qty ?? 0;
  const keys = new Set<string>([WAX_KEY, CHEESE_KEY]);
  for (const t of live.liquid) keys.add(tokenKey(t.contract, t.symbol));
  for (const h of candidates) for (const t of h.liquid) keys.add(tokenKey(t.contract, t.symbol));
  for (const key of keys) {
    if (key !== WAX_KEY && !counted.has(key)) continue;
    const part: ReservePart = key === WAX_KEY ? 'account' : key === CHEESE_KEY ? 'cheese' : 'tokens';
    check(part, key, qty(live.liquid, key), (h) => qty(h.liquid, key));
  }
  return out;
}
