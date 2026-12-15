// Per-contract null breakdown.
//
// A monthly checkpoint (scripts/null-breakdown → null-breakdown-data branch)
// holds each contract's verified total up to a cutoff. This module adds only
// what happened since: lifetime = checkpoint + newer nulls, and the 24h/7d/30d
// columns come from the same recent read. Without a usable checkpoint it reads
// the whole history instead, so the table never depends on that file.
//
// Coverage note: single Hyperion providers regularly hold only a fraction of a
// contract's transfer history (measured: 3 vs 52 records for the same query on
// two providers), and a freshness probe cannot detect that. Every history read
// is therefore a UNION across providers, keyed by on-chain execution identity.
// Counting rules (merged duplicate transfers, memo attribution) live in
// nullBreakdownCore.ts, shared with the checkpoint builder.

import { fetchContractStats, parseAssetAmount } from './cheeseNullApi';
import { fetchActionsUnion, DEFAULT_HYPERION_ENDPOINTS } from './hyperionHistory';
import { readActionsSince } from './hyperionCursor';
import { STATIC_ENDPOINTS, resolveEndpoints, benchEndpoint, clearBench, BENCH_MS } from './endpointHealth';
import { chainPost, MAX_CONCURRENT } from './chainRequest';
import { loadNullCheckpoint } from './nullCheckpoint';
import {
  NULL_CONTRACTS,
  CRYPT_ROUTER,
  CRYPT_MEMO_EXACT,
  collectExecutions,
  computeRowFigures,
  liveReadStartMs,
  timestampMs,
  type NullActionRecord,
  type NullExecution,
} from './nullBreakdownCore';

export { isCryptNullMemo } from './nullBreakdownCore';

const PAGE_SIZE = 1000;

const WAX_RPC_FALLBACK = STATIC_ENDPOINTS['chain-api'];

export interface NullBreakdownEntry {
  contract: string;
  displayName: string;
  amount: number;
  percent: number;
  amount24h: number;
  percent24h: number;
  amount7d: number;
  percent7d: number;
  amount30d: number;
  percent30d: number;
  /** Days between the contract's earliest recorded null and now (min 1). Null when no history was observed. */
  trackedDays: number | null;
  /** Lifetime total ÷ tracked days. Null when no history was observed. */
  avg24h: number | null;
  /** Lifetime total ÷ tracked weeks (trackedDays / 7). */
  avg7d: number | null;
  /** Lifetime total ÷ tracked months (trackedDays / 30). */
  avg30d: number | null;
}

export interface NullBreakdownResult {
  entries: NullBreakdownEntry[];
  /** True when provider coverage was thin, so totals may understate reality. */
  isPartial: boolean;
}

function parseAsset(str: string): number {
  if (!str) return 0;
  return parseFloat(str.split(' ')[0]) || 0;
}

// cheesepowerz stores its own stats on-chain (authoritative)
async function fetchCheesepowerzNulled(): Promise<number | null> {
  try {
    const data = await chainPost<{ rows: { total_cheese_received: string }[] }>(
      '/v1/chain/get_table_rows',
      { code: 'cheesepowerz', scope: 'cheesepowerz', table: 'stats', json: true, limit: 1 },
      { feature: 'chain-api', fallback: WAX_RPC_FALLBACK },
    );
    if (data.rows && data.rows.length > 0) {
      return parseAsset(data.rows[0].total_cheese_received);
    }
    return 0;
  } catch {
    return null;
  }
}

const FIRST_SEEN_KEY = 'cheesenull-first-seen-v1';
const READ_TIMEOUT_MS = 20000;
const BROAD_QUERY = 'act.account=cheeseburger&act.name=transfer&transfer.to=eosio.null';
const contractQuery = (account: string) =>
  `act.account=cheeseburger&act.name=transfer&transfer.from=${account}&transfer.to=eosio.null`;
/** Exact memos for CHEESECrypt legs paid directly by users; their earliest record starts the Crypt span. */
const CRYPT_DIRECT_START_MEMOS = CRYPT_MEMO_EXACT;

/** Earliest null per contract, confirmed by oldest-first reads. Contract starts never move later, so the cache only ever shrinks a value. */
function readFirstSeenCache(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(FIRST_SEEN_KEY) || '{}');
    const out: Record<string, number> = {};
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeFirstSeenCache(value: Record<string, number>): void {
  try {
    localStorage.setItem(FIRST_SEEN_KEY, JSON.stringify(value));
  } catch {
    // Cache is an optimisation; a full or blocked store just means re-reading next time.
  }
}

/** Oldest matching action's time across providers (sort=asc, one row each), or null when unknown. */
async function fetchEarliest(query: string): Promise<number | null> {
  try {
    const read = await fetchActionsUnion(`${query}&sort=asc`, {
      batchSize: 1, maxActions: 1, paginate: false, timeoutMs: READ_TIMEOUT_MS,
    });
    let earliest: number | null = null;
    for (const action of read.actions) {
      const t = timestampMs(action);
      if (t && (earliest === null || t < earliest)) earliest = t;
    }
    return earliest;
  } catch {
    return null;
  }
}

interface HistoryRead {
  actions: NullActionRecord[];
  /** Providers whose read of this query was complete. */
  complete: number;
  /** A provider ran out of time part-way, so its older rows may be missing. */
  cutShort: boolean;
}

/** One query read from `fromMs` on every provider. Null when no provider completed it. */
async function readSince(hosts: string[], query: string, fromMs: number): Promise<HistoryRead | null> {
  const reads = await readActionsSince<NullActionRecord>({
    hosts, query, fromMs, pageSize: PAGE_SIZE, timeoutMs: READ_TIMEOUT_MS, concurrency: MAX_CONCURRENT,
  });
  const actions: NullActionRecord[] = [];
  let complete = 0;
  let cutShort = false;
  for (const read of reads) {
    if (read.timedOut) cutShort = true;
    // Rows from a provider that failed part-way are kept: a union keyed by
    // execution identity can only gain from them.
    actions.push(...read.actions);
    if (read.complete) {
      complete += 1;
      clearBench(read.host);
    } else if (!read.timedOut) {
      // A provider that just failed is sidelined briefly; one that merely ran
      // out of time on a long read may still be the best host for short ones.
      benchEndpoint(read.host, BENCH_MS.error);
      console.warn(`Hyperion history read failed for ${read.host}:`, read.error);
    }
  }
  return complete > 0 ? { actions, complete, cutShort } : null;
}

export async function fetchNullBreakdown(): Promise<NullBreakdownResult> {
  const now = Date.now();
  const cachedStarts = readFirstSeenCache();
  const [checkpoint, hosts] = await Promise.all([
    loadNullCheckpoint(),
    resolveEndpoints('hyperion-v2', DEFAULT_HYPERION_ENDPOINTS),
  ]);
  const fromMs = liveReadStartMs(checkpoint, now);

  // Each contract is read on its own filtered query, so one busy sender (e.g.
  // cheesepowerz or tiny Crypt copies) can never push another contract's
  // history past a read deadline. The broad sweep is what finds direct user
  // CHEESECrypt fee legs, whose senders are not contracts.
  const queries = [...NULL_CONTRACTS.map(({ account }) => contractQuery(account)), BROAD_QUERY];
  const historyReads = Promise.all(
    queries.map((query) => readSince(hosts, query, fromMs).catch(() => null)),
  );

  // With a checkpoint the contract starts are already recorded. Without one
  // they come from cached oldest-first probes; confirmed starts are never
  // re-queried.
  const startKeys = [
    ...NULL_CONTRACTS.map(({ account }) => account),
    ...CRYPT_DIRECT_START_MEMOS.map((memo) => `memo:${memo}`),
  ];
  const startQueries = [
    ...NULL_CONTRACTS.map(({ account }) => contractQuery(account)),
    ...CRYPT_DIRECT_START_MEMOS.map((memo) => `${BROAD_QUERY}&transfer.memo=${encodeURIComponent(memo)}`),
  ];
  const startReads = Promise.all(
    startKeys.map((key, i) =>
      checkpoint || cachedStarts[key] !== undefined ? Promise.resolve(null) : fetchEarliest(startQueries[i]),
    ),
  );

  const [reads, burnerStats, powerTotal, starts] = await Promise.all([
    historyReads,
    fetchContractStats('cheeseburner').catch(() => null),
    fetchCheesepowerzNulled(),
    startReads,
  ]);

  const successfulReads = reads.filter((read): read is HistoryRead => read !== null);
  if (successfulReads.length === 0 && !checkpoint && !burnerStats && powerTotal === null) {
    throw new Error('All null-breakdown data sources failed');
  }

  // Merge newly confirmed starts into the cache (keeping the earlier of each).
  let cacheChanged = false;
  const rememberStart = (key: string, t: number | null | undefined) => {
    if (t && (cachedStarts[key] === undefined || t < cachedStarts[key])) {
      cachedStarts[key] = t;
      cacheChanged = true;
    }
  };
  startKeys.forEach((key, i) => rememberStart(key, starts[i]));

  const executions = new Map<string, NullExecution>();
  for (const read of successfulReads) collectExecutions(read.actions, executions);

  const knownStarts: Record<string, number> = {};
  for (const { account } of NULL_CONTRACTS) {
    if (cachedStarts[account] !== undefined) knownStarts[account] = cachedStarts[account];
  }
  for (const memo of CRYPT_DIRECT_START_MEMOS) {
    const t = cachedStarts[`memo:${memo}`];
    if (t !== undefined && (knownStarts[CRYPT_ROUTER] === undefined || t < knownStarts[CRYPT_ROUTER])) {
      knownStarts[CRYPT_ROUTER] = t;
    }
  }

  const burnerTotal = burnerStats?.total_cheese_burned
    ? parseAssetAmount(burnerStats.total_cheese_burned)
    : null;
  // Averages divide the contract's LIFETIME total by how long it has been
  // tracked: days since its earliest recorded null for the daily average,
  // those days / 7 for the weekly average, / 30 for the monthly average.
  const { rows: results } = computeRowFigures({
    checkpoint,
    executions: executions.values(),
    nowMs: now,
    burnerTotal,
    powerTotal,
    knownStarts,
  });
  // Only verified starts are remembered: the checkpoint's, or an oldest-first
  // probe's. A start merely observed in a read may be late if that read was thin.
  if (checkpoint) {
    for (const { account } of NULL_CONTRACTS) {
      const stored = checkpoint.contracts[account]?.firstSeen;
      if (stored) rememberStart(account, Date.parse(stored));
    }
  }
  if (cacheChanged) writeFirstSeenCache(cachedStarts);

  const grandTotal = results.reduce((sum, r) => sum + r.amount, 0);
  const grandTotal24h = results.reduce((sum, r) => sum + r.amount24h, 0);
  const grandTotal7d = results.reduce((sum, r) => sum + r.amount7d, 0);
  const grandTotal30d = results.reduce((sum, r) => sum + r.amount30d, 0);

  const entries = results.map((r) => ({
    ...r,
    percent: grandTotal > 0 ? (r.amount / grandTotal) * 100 : 0,
    percent24h: grandTotal24h > 0 ? (r.amount24h / grandTotal24h) * 100 : 0,
    percent7d: grandTotal7d > 0 ? (r.amount7d / grandTotal7d) * 100 : 0,
    percent30d: grandTotal30d > 0 ? (r.amount30d / grandTotal30d) * 100 : 0,
  }));

  // Fewer than two providers completing a read on average means the union is thin.
  const completed = successfulReads.reduce((sum, read) => sum + read.complete, 0);
  const avgComplete = successfulReads.length > 0 ? completed / successfulReads.length : 0;
  // Without a checkpoint the lifetime totals depend on the one provider that
  // holds the oldest history; if any provider was cut short, say so.
  const deepReadCutShort = !checkpoint && successfulReads.some((read) => read.cutShort);
  return {
    entries,
    isPartial: successfulReads.length < reads.length || avgComplete < 2 || deepReadCutShort,
  };
}
