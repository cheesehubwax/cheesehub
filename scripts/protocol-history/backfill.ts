/**
 * Protocol reserves: rebuild past days the daily logger never recorded.
 *
 * Run by hand (.github/workflows/protocol-history-backfill.yml). For each UTC
 * day it takes the moment CHEESEAnal recorded that day's liquidity snapshot (for
 * days before the first snapshot: 00:00 UTC, without positions, marked `noLp` so
 * the tab says liquidity was not recorded then instead of showing zero) and
 * rebuilds what the protocol accounts held then:
 *   - liquidity positions from that snapshot (lp-history-data);
 *   - balances, stake, unstaking WAX and RAM size from history-node table
 *     changes, merged across every node, trusted only when a node holding the
 *     account's whole history answered in full;
 *   - prices from the saved daily price files, for tokens Alcor vouches for;
 *     where a day's file has no price for a held token (the files hold only
 *     CHEESE before mid-October 2026), the previous day's close of that token's
 *     main Alcor WAX pool, used only when those closes reproduce the prices
 *     that were saved later.
 * Before writing anything it rebuilds "now" the same way and compares it with a
 * live chain reading; a part that does not match is flagged on every day.
 *
 * Like the logger it writes amounts and prices only, never a combined value.
 * Rebuilt days carry `src: "backfill"`. Existing days are never overwritten.
 *
 * Env:
 *   PROTOCOL_HISTORY_DIR  data branch checkout (required unless VERIFY_ONLY=1)
 *   FROM, TO              YYYY-MM-DD, inclusive (default: the day the first protocol
 *                         account was created → yesterday)
 *   VERIFY_ONLY=1         run the comparison with live data and write nothing
 *   DATA_BASE             override for https://raw.githubusercontent.com/<owner>/<repo>
 */

import {
  CHEESE_KEY,
  WAX_KEY,
  tokenKey,
  NULL_ACCOUNT,
  PROTOCOL_ACCOUNTS,
  isCompleteSnapshot,
  mergeHistoryIndex,
  readReserves,
  type ReservePart,
  type ReservesHistoryIndex,
  type StoredSnapshot,
} from "../../src/lib/protocolReserves";
import {
  LP_UNRECORDED,
  candlePricesByDay,
  candlesAgree,
  compareWithLive,
  coversAccount,
  dayPrices,
  derivedPrices,
  holdingsFromRows,
  isWritableRebuild,
  mergeDeltas,
  parseDelta,
  positionsFromLp,
  ramPriceAt,
  rebuildDay,
  rebuildMoment,
  rowsAsOf,
  waxPoolFor,
  type AlcorPool,
  type DayCandle,
  type Delta,
  type LpSlot,
  type LpSnapDay,
  type RamSample,
} from "../../src/lib/protocolReservesBackfill";
import { HYPERION, io, prepareHosts, sleep } from "./io";

const PAGE = 1000;
const HOST_GAP_MS = 1_200;
const TIMEOUT_MS = 40_000;
const TRIES = 6;
const LIVE_ATTEMPTS = 3;
/** Instants around the live reading at which the rebuild is compared (the reading takes a while). */
const CHECK_OFFSETS_MS = [-180_000, -120_000, -60_000, -30_000, 0, 30_000];
/** An account's first resource record is written when it is created; allow this much slack. */
const START_SLACK_MS = 48 * 3_600_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ALCOR_API = "https://wax.alcor.exchange/api/v2";
/** Recent days whose saved prices a pool's daily closes must reproduce before they are used. */
const PRICE_CHECK_DAYS = 45;

const repo = process.env.GITHUB_REPOSITORY || "cheesehubwax/cheesehub";
const DATA_BASE = (process.env.DATA_BASE || `https://raw.githubusercontent.com/${repo}`).replace(/\/$/, "");

/* ------------------------------------------------------------------- http */

async function fetchJson<T>(url: string): Promise<{ status: number; body: T | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { accept: "application/json" } });
    if (!res.ok) return { status: res.status, body: null };
    return { status: res.status, body: (await res.json()) as T };
  } finally {
    clearTimeout(timer);
  }
}

/** A saved data file; null when it does not exist. Anything else unreadable throws. */
async function dataFile<T>(path: string): Promise<T | null> {
  let last = "";
  for (let i = 0; i < 4; i++) {
    try {
      const { status, body } = await fetchJson<T>(`${DATA_BASE}/${path}`);
      if (status === 404) return null;
      if (body != null) return body;
      last = `HTTP ${status}`;
    } catch (error) { last = (error as Error).message; }
    await sleep(2_000 * (i + 1));
  }
  throw new Error(`Could not read ${path} (${last})`);
}

/** An Alcor answer; throws when it cannot be read, so a run never writes days unpriced by accident. */
async function alcorJson<T>(path: string): Promise<T> {
  let last = "";
  for (let i = 0; i < 4; i++) {
    try {
      const { status, body } = await fetchJson<T>(`${ALCOR_API}${path}`);
      if (body != null) return body;
      last = `HTTP ${status}`;
    } catch (error) { last = (error as Error).message; }
    await sleep(3_000 * (i + 1));
  }
  throw new Error(`Could not read Alcor ${path.split("?")[0]} (${last})`);
}

/** One request at a time per history node, spaced out: they rate-limit bursts. */
const hostQueue = new Map<string, Promise<unknown>>();
function hyperion<T>(host: string, path: string): Promise<T> {
  const run = async (): Promise<T> => {
    let last = "";
    for (let i = 0; i < TRIES; i++) {
      await sleep(HOST_GAP_MS + (i > 0 ? 3_000 * i : 0));
      try {
        const { status, body } = await fetchJson<T>(`${host}${path}`);
        if (body != null) return body;
        last = `HTTP ${status}`;
        if (status !== 429 && status < 500) break;
      } catch (error) { last = (error as Error).message; }
    }
    throw new Error(`${host}${path.split("?")[0]}: ${last}`);
  };
  const next = (hostQueue.get(host) ?? Promise.resolve()).then(run, run);
  hostQueue.set(host, next.catch(() => undefined));
  return next;
}

/* ----------------------------------------------------------- history reads */

interface DeltaPage { total?: { value?: number; relation?: string }; deltas?: unknown[] }

/**
 * Every change a node holds for one query, newest first, paging by time. Each
 * page starts half a second after the oldest row already seen, so the boundary
 * block is read again whichever way the node compares `before`; reading ends
 * when a page brings nothing new. Throws when the node's own count says more
 * exist than were collected.
 */
async function allDeltas(host: string, query: string): Promise<Delta[]> {
  const seen = new Map<string, Delta>();
  let before = "";
  let expected: number | null = null;
  for (;;) {
    const page = await hyperion<DeltaPage>(host, `/v2/history/get_deltas?${query}&limit=${PAGE}${before ? `&before=${before}` : ""}`);
    if (!Array.isArray(page.deltas)) throw new Error(`${host}: unexpected get_deltas answer`);
    if (expected == null && page.total?.relation === "eq" && Number.isFinite(page.total.value)) expected = Number(page.total.value);
    let added = 0;
    let oldest = Infinity;
    for (const raw of page.deltas) {
      const d = parseDelta(raw);
      if (!d) throw new Error(`${host}: unreadable change record`);
      oldest = Math.min(oldest, d.ts);
      const key = `${d.block}|${d.code}|${d.table}|${d.pk}`;
      if (!seen.has(key)) { seen.set(key, d); added++; }
    }
    if (added === 0) break;
    before = new Date(oldest + 500).toISOString();
  }
  if (expected != null && seen.size < expected) throw new Error(`${host}: got ${seen.size} of ${expected} changes for ${query}`);
  return [...seen.values()];
}

interface Health { health?: { service?: string; service_data?: { first_indexed_block?: number } }[] }

async function firstIndexedBlock(host: string): Promise<number | null> {
  try {
    const data = await hyperion<Health>(host, "/v2/health");
    const n = Number(data.health?.find((s) => s.service === "Elasticsearch")?.service_data?.first_indexed_block);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch { return null; }
}

interface Creator { timestamp?: string; block_num?: number }

async function created(account: string): Promise<{ block: number; at: number }> {
  let last: unknown;
  for (const host of HYPERION) {
    try {
      const c = await hyperion<Creator>(host, `/v2/history/get_creator?account=${account}`);
      const at = Date.parse(`${String(c.timestamp ?? "").replace(/Z$/, "")}Z`);
      if (Number(c.block_num) > 0 && Number.isFinite(at)) return { block: Number(c.block_num), at };
      last = new Error("no creation record");
    } catch (error) { last = error; }
  }
  throw new Error(`Could not find when ${account} was created (${(last as Error)?.message})`);
}

interface Series { deltas: Delta[] | null; conflicts: string[]; fullHosts: string[]; hosts: string[] }

/** One account's merged history. `deltas` is null when no node holding its whole history answered. */
async function readSeries(queries: string[], createdBlock: number, firstBlocks: Map<string, number | null>, startsBy = Infinity): Promise<Series> {
  // A node that could not even report its own state is left out rather than waited on.
  const perHost = await Promise.all(HYPERION.filter((host) => firstBlocks.get(host) != null).map(async (host) => {
    try {
      const lists: Delta[] = [];
      for (const q of queries) lists.push(...(await allDeltas(host, q)));
      return { host, list: lists };
    } catch (error) {
      console.warn(`  ${(error as Error).message}`);
      return { host, list: null };
    }
  }));
  const answered = perHost.filter((h): h is { host: string; list: Delta[] } => h.list != null);
  // A node's stated start is not enough (one claims an early start yet lacks whole stretches):
  // its own records must also begin as early as anyone's, and by `startsBy` when given.
  const earliest = (list: Delta[]) => list.reduce((min, d) => Math.min(min, d.ts), Infinity);
  const limit = Math.min(startsBy, Math.min(...answered.map((h) => earliest(h.list))) + START_SLACK_MS);
  const fullHosts = answered
    .filter((h) => coversAccount(firstBlocks.get(h.host) ?? null, createdBlock) && earliest(h.list) <= limit)
    .map((h) => h.host);
  const merged = mergeDeltas(answered.map((h) => h.list));
  return { deltas: fullHosts.length ? merged.deltas : null, conflicts: merged.conflicts, fullHosts, hosts: answered.map((h) => h.host) };
}

/* ------------------------------------------------------------------- main */

interface LpIndex { days?: LpSlot[] }
interface PriceDay { waxUsd?: number | null; prices?: Record<string, number> }

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDay = (day: string, n: number) => utcDay(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000);

async function liveReading(): Promise<StoredSnapshot> {
  for (let attempt = 1; attempt <= LIVE_ATTEMPTS; attempt++) {
    const read = await readReserves(io, PROTOCOL_ACCOUNTS, 2_000);
    if (isCompleteSnapshot(read)) return read;
    console.warn(`Live reading ${attempt}/${LIVE_ATTEMPTS} incomplete.`);
    if (attempt < LIVE_ATTEMPTS) await sleep(20_000);
  }
  throw new Error("Could not take a complete live reading to check the rebuild against");
}

async function main() {
  const verifyOnly = process.env.VERIFY_ONLY === "1";
  const dir = process.env.PROTOCOL_HISTORY_DIR;
  if (!dir && !verifyOnly) throw new Error("PROTOCOL_HISTORY_DIR is required");

  const cheeseIndex = await dataFile<LpIndex>("lp-history-data/data/lp-history-index.json");
  const cheeseSlots = (cheeseIndex?.days ?? []).filter((s) => typeof s?.date === "string");
  if (cheeseSlots.length === 0) throw new Error("CHEESEAnal's liquidity history is not available");
  const holeSlots = ((await dataFile<LpIndex>("lp-history-data/data/hole/lp-history-index.json"))?.days ?? []).filter((s) => typeof s?.date === "string");
  const firstDay = cheeseSlots.map((s) => s.date.slice(0, 10)).sort()[0];

  const to = process.env.TO || addDay(utcDay(Date.now()), -1);
  if ((process.env.FROM && !DAY.test(process.env.FROM)) || !DAY.test(to)) throw new Error("FROM and TO must be YYYY-MM-DD");

  await prepareHosts();
  const trustedPrices = await io.prices();
  const trusted = new Set(trustedPrices.waxPer.keys());

  console.log("Taking a live reading to check the rebuild against…");
  const live = await liveReading();

  console.log("Reading chain history…");
  const firstBlocks = new Map<string, number | null>();
  await Promise.all(HYPERION.map(async (host) => firstBlocks.set(host, await firstIndexedBlock(host))));
  for (const host of HYPERION) console.log(`  ${host}: history from block ${firstBlocks.get(host) ?? "unknown"}`);

  const series = new Map<string, Series>();
  const createdAt = new Map<string, number>();
  for (const account of PROTOCOL_ACCOUNTS) {
    const c = await created(account);
    createdAt.set(account, c.at);
    const s = await readSeries([`code=eosio&scope=${account}`, `scope=${account}&table=accounts`], c.block, firstBlocks, c.at + START_SLACK_MS);
    series.set(account, s);
    console.log(`  ${account}: ${s.deltas?.length ?? 0} changes from ${s.hosts.length} node(s), ${s.fullHosts.length} with full history${s.conflicts.length ? `, ${s.conflicts.length} CONFLICTS` : ""}`);
  }
  const cheeseCreated = await created("cheeseburger");
  const nullSeries = await readSeries([`code=cheeseburger&scope=${NULL_ACCOUNT}&table=accounts`], cheeseCreated.block, firstBlocks);

  const missing = [...series].filter(([, s]) => !s.deltas).map(([a]) => a);
  if (missing.length) {
    throw new Error(`No full-history node answered for ${missing.join(", ")} — refusing to rebuild from partial history. Run again later.`);
  }

  // Check: rebuild "now" from history and compare with the live reading.
  const unreliable = new Map<string, Set<ReservePart>>();
  const flag = (account: string, part: ReservePart) => unreliable.set(account, (unreliable.get(account) ?? new Set<ReservePart>()).add(part));
  let mismatches = 0;
  for (const acc of live.accounts) {
    const s = series.get(acc.account)!;
    if (s.conflicts.length) for (const part of ["account", "cheese", "tokens"] as const) flag(acc.account, part);
    const candidates = CHECK_OFFSETS_MS.map((offset) => holdingsFromRows(acc.account, rowsAsOf(s.deltas!, live.at + offset)));
    for (const m of compareWithLive(candidates, acc, trusted)) {
      mismatches++;
      flag(m.account, m.part);
      console.warn(`  MISMATCH ${m.account} ${m.what}: history says ${m.rebuilt}, chain says ${m.live}`);
    }
  }
  const nulledAt = (at: number): number | null => {
    if (!nullSeries.deltas || nullSeries.conflicts.length) return null;
    const row = rowsAsOf(nullSeries.deltas, at).find((d) => d.data.symbol === "CHEESE");
    return row ? Number(row.data.amount) : 0;
  };
  const nulledOk = CHECK_OFFSETS_MS.some((o) => {
    const n = nulledAt(live.at + o);
    return n != null && live.nulledCheese != null && Math.abs(n - live.nulledCheese) < 1e-6;
  });
  if (!nulledOk) { mismatches++; console.warn(`  MISMATCH nulled CHEESE: history says ${nulledAt(live.at)}, chain says ${live.nulledCheese}`); }
  console.log(mismatches === 0
    ? "Check passed: every counted balance, stake and RAM size rebuilt from history matches the chain."
    : `Check found ${mismatches} difference(s); those parts are flagged on every rebuilt day.`);
  if (verifyOnly) return;

  const ramSamples = (await dataFile<RamSample[]>("ram-price-data/data/ram-price-history.json")) ?? [];
  const indexFile = `${dir}/index.json`;
  const indexJson = Bun.file(indexFile);
  let index: ReservesHistoryIndex = (await indexJson.exists()) ? ((await indexJson.json()) as ReservesHistoryIndex) : { updatedAt: 0, days: [] };

  // Nothing existed before the first protocol account, so that is the earliest day worth trying.
  const earliest = utcDay(Math.min(...createdAt.values()));
  const from = process.env.FROM && process.env.FROM > earliest ? process.env.FROM : earliest;
  if (from < firstDay) console.log(`Liquidity snapshots start on ${firstDay}; earlier days are rebuilt without liquidity positions and marked as such.`);

  const priceDays = new Map<string, PriceDay | null>();
  const priceDayOf = async (day: string): Promise<PriceDay | null> => {
    if (!priceDays.has(day)) priceDays.set(day, await dataFile<PriceDay>(`token-price-data/data/days/${day}.json`));
    return priceDays.get(day) ?? null;
  };

  // Market prices for days whose saved file has none for a token the accounts held:
  // the daily closes of the token's main Alcor WAX pool, checked against recent saved prices.
  const heldKeys = new Set<string>();
  for (const s of series.values()) {
    for (const d of s.deltas ?? []) {
      if (d.table === "accounts" && typeof d.data.symbol === "string" && Number(d.data.amount) > 0) heldKeys.add(tokenKey(d.code, d.data.symbol));
    }
  }
  const candidates = [...heldKeys].filter((k) => trusted.has(k) && k !== WAX_KEY && k !== CHEESE_KEY).sort();
  const candlePrices = new Map<string, Record<string, number>>();
  if (candidates.length) {
    console.log(`Reading Alcor's daily market history for ${candidates.length} held token(s)…`);
    const pools = await alcorJson<AlcorPool[]>("/swap/pools");
    if (!Array.isArray(pools) || pools.length === 0) throw new Error("Alcor's pool list is unavailable");
    const checkDays: string[] = [];
    for (let i = 1; i <= PRICE_CHECK_DAYS; i++) checkDays.push(addDay(utcDay(Date.now()), -i));
    for (const day of checkDays) await priceDayOf(day);
    for (const key of candidates) {
      const pool = waxPoolFor(pools, key);
      if (!pool) { console.warn(`  ${key}: no WAX pool on Alcor — left unpriced where no price was saved.`); continue; }
      const candles = await alcorJson<DayCandle[]>(`/swap/pools/${pool.id}/candles?resolution=1D&from=0&to=${Date.now()}`);
      if (!Array.isArray(candles)) throw new Error(`Alcor pool ${pool.id}: unexpected candle answer`);
      const byDay = candlePricesByDay(candles, pool.waxIsA);
      const saved: Record<string, number> = {};
      for (const day of checkDays) {
        const price = Number(priceDays.get(day)?.prices?.[key]);
        if (price > 0) saved[day] = price;
      }
      const check = candlesAgree(byDay, saved);
      const detail = check.median == null ? "no saved price to compare with" : `median difference ${(check.median * 100).toFixed(2)}% over ${check.days} day(s)`;
      if (!check.ok) { console.warn(`  ${key}: pool ${pool.id} does not reproduce the saved prices (${detail}) — left unpriced where no price was saved.`); continue; }
      candlePrices.set(key, byDay);
      console.log(`  ${key}: pool ${pool.id}, ${Object.keys(byDay).length} day(s) from ${Object.keys(byDay).sort()[0]}; ${detail}`);
      await sleep(400);
    }
  }
  const candleDay = (day: string): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const [key, byDay] of candlePrices) if (byDay[day] > 0) out[key] = byDay[day];
    return out;
  };

  let written = 0, kept = 0, skipped = 0, flagged = 0, withoutLp = 0, extraPrices = 0;
  for (let day = from; day <= to; day = addDay(day, 1)) {
    const dayFile = `${dir}/days/${day}.json`;
    if (await Bun.file(dayFile).exists()) { kept++; continue; }
    const moment = rebuildMoment(cheeseSlots, day, firstDay);
    if (!moment) { skipped++; console.warn(`${day}: no liquidity snapshot was recorded — skipped.`); continue; }
    const slot = moment.slot;
    const cheeseDay = slot ? await dataFile<LpSnapDay>(`lp-history-data/data/days/${slot.date}.json`) : null;
    if (slot && !cheeseDay) { skipped++; console.warn(`${day}: liquidity snapshot ${slot.date} is missing — skipped.`); continue; }
    const holeDay = slot && holeSlots.some((s) => s.date === slot.date) ? await dataFile<LpSnapDay>(`lp-history-data/data/hole/days/${slot.date}.json`) : null;
    const priceDay = await priceDayOf(day);

    const saved = priceDay?.prices ?? null;
    const cheeseWax = Number(saved?.[CHEESE_KEY]) > 0 ? Number(saved![CHEESE_KEY]) : null;
    const fromCheese = derivedPrices(cheeseDay, cheeseWax);
    const holeWax = Number(saved?.["hole.cheese:HOLE"]) > 0 ? Number(saved!["hole.cheese:HOLE"]) : fromCheese["hole.cheese:HOLE"] ?? null;
    // Saved price first, then the snapshot's own pools (the exact moment), then the Alcor daily close.
    const prices = dayPrices(trusted, saved, { ...candleDay(day), ...derivedPrices(holeDay, holeWax), ...fromCheese });

    const snapshot = rebuildDay({
      at: moment.at,
      accounts: PROTOCOL_ACCOUNTS.map((account) => ({
        account, deltas: series.get(account)!.deltas, createdAt: createdAt.get(account) ?? null,
        unreliable: [...(unreliable.get(account) ?? [])],
      })),
      lp: cheeseDay ? positionsFromLp(cheeseDay, holeDay, PROTOCOL_ACCOUNTS) : LP_UNRECORDED,
      prices,
      waxUsd: Number(priceDay?.waxUsd) > 0 ? Number(priceDay!.waxUsd) : null,
      ramPricePerByte: ramPriceAt(ramSamples, moment.at),
      nulledCheese: nulledOk ? nulledAt(moment.at) : null,
    });
    if (snapshot.accounts.length === 0) { skipped++; console.log(`${day}: no protocol account existed yet at the start of the day — skipped.`); continue; }
    if (!isWritableRebuild(snapshot)) { skipped++; console.warn(`${day}: no CHEESE price saved for that day — skipped.`); continue; }
    // RAM is part of every total; without its price the day would draw low, so it is left out.
    if (snapshot.ramPricePerByte == null) { skipped++; console.warn(`${day}: no RAM price recorded within a day of it — skipped.`); continue; }
    if (snapshot.accounts.some((a) => a.failed.length > 0)) flagged++;
    if (snapshot.noLp) { withoutLp++; if (Object.keys(snapshot.prices).length > 1) extraPrices++; }

    await Bun.write(dayFile, `${JSON.stringify({ date: day, ...snapshot })}\n`);
    index = mergeHistoryIndex(index, day, Date.now());
    await Bun.write(indexFile, `${JSON.stringify(index)}\n`);
    written++;
  }
  console.log(`Rebuilt ${written} day(s) from ${from} to ${to}: ${kept} already recorded and left alone, ${skipped} skipped, ${flagged} with a flagged part, ${withoutLp} from before liquidity was recorded (${extraPrices} of those price a token besides CHEESE) (${index.days.length} days in index).`);
}

main().catch((error) => {
  console.error("Protocol reserves rebuild failed:", (error as Error).message);
  process.exit(1);
});
