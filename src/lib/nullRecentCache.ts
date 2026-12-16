// Device cache of the recent nulls the "Nulled by contract" table has already
// read, so reopening it only reads what happened since.
//
// Why it exists: the 30-day column needs every null of the last 30 days, about
// 5,000 records at roughly 1 KB each from every history provider (tens of MB
// per open). Executions are immutable once final, so the ones already read
// are kept here and only the newest stretch is read again.
//
// What keeps it exact:
// - only executions that count towards a table row are stored, as
//   (chain identity, row, integer units, time); no sender names or memos;
// - coverage only advances after a read that was not flagged partial, and
//   stops SETTLE_MS short of the newest indexed block so a forked block is
//   never remembered;
// - every open re-reads the last OVERLAP_MS before the covered point, so a
//   provider that was briefly behind is caught up by the union;
// - a cache written under different counting rules, or that does not reach
//   back to the start the table needs, is ignored and a full read replaces it;
// - nothing is ever truncated: a set too large or without stable identities
//   is simply not stored.

import {
  NULL_CONTRACT_ACCOUNTS,
  CRYPT_MEMO_EXACT,
  CRYPT_MEMO_PREFIXES,
  attributeExecution,
  type NullExecution,
} from './nullBreakdownCore';

export const RECENT_CACHE_VERSION = 1;
/** Re-read this far behind the covered point on every open. */
export const OVERLAP_MS = 6 * 60 * 60 * 1000;
/** Executions newer than this are not final enough to remember. */
export const SETTLE_MS = 10 * 60 * 1000;
const MAX_ROWS = 50_000;

export interface RecentRow {
  key: string;
  /** Table row (contract account) the execution counts towards. */
  account: string;
  /** Integer CHEESE base units. */
  units: number;
  timeMs: number;
}

export interface RecentCache {
  version: number;
  /** Fingerprint of the counting rules the rows were attributed under. */
  rules: string;
  /** Every counted execution in [coveredFromMs, coveredToMs] is in `rows`. */
  coveredFromMs: number;
  coveredToMs: number;
  rows: RecentRow[];
}

export const RECENT_RULES = [
  NULL_CONTRACT_ACCOUNTS.join(','),
  CRYPT_MEMO_EXACT.join('\u0001'),
  CRYPT_MEMO_PREFIXES.join('\u0001'),
].join('|');

const ACCOUNT_SET = new Set<string>(NULL_CONTRACT_ACCOUNTS);
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** The cache when `raw` is a well-formed one, else null (the caller then reads in full). */
export function validateRecentCache(raw: unknown): RecentCache | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Partial<RecentCache>;
  if (c.version !== RECENT_CACHE_VERSION || typeof c.rules !== 'string') return null;
  if (!isTime(c.coveredFromMs) || !isTime(c.coveredToMs) || c.coveredToMs < c.coveredFromMs) return null;
  if (!Array.isArray(c.rows) || c.rows.length > MAX_ROWS) return null;
  const seen = new Set<string>();
  const rows: RecentRow[] = [];
  for (const row of c.rows as Partial<RecentRow>[]) {
    if (!row || typeof row !== 'object') return null;
    if (typeof row.key !== 'string' || !row.key || row.key.startsWith('anon:') || seen.has(row.key)) return null;
    if (typeof row.account !== 'string' || !ACCOUNT_SET.has(row.account)) return null;
    if (!Number.isSafeInteger(row.units) || (row.units as number) <= 0) return null;
    if (!isTime(row.timeMs) || row.timeMs <= 0) return null;
    seen.add(row.key);
    rows.push({ key: row.key, account: row.account, units: row.units as number, timeMs: row.timeMs });
  }
  return { version: c.version, rules: c.rules, coveredFromMs: c.coveredFromMs, coveredToMs: c.coveredToMs, rows };
}

/** The cache when it can stand in for the start of a read beginning at `fromMs`, else null. */
export function usableRecentCache(cache: RecentCache | null, fromMs: number, nowMs: number): RecentCache | null {
  if (!cache || cache.rules !== RECENT_RULES) return null;
  // It must reach back to the needed start, still overlap the needed window,
  // and not claim coverage from the future (a device clock that moved back).
  if (cache.coveredFromMs > fromMs || cache.coveredToMs <= fromMs || cache.coveredToMs > nowMs) return null;
  return cache;
}

/** Where the live read starts when `cache` covers the beginning of the window. */
export function resumeFromMs(cache: RecentCache, fromMs: number): number {
  return Math.max(fromMs, cache.coveredToMs - OVERLAP_MS);
}

/** Cached rows from `fromMs` on, in the shape the counting rules take (the row account stands in for the sender). */
export function cachedExecutions(cache: RecentCache, fromMs: number): NullExecution[] {
  return cache.rows
    .filter((row) => row.timeMs >= fromMs)
    .map((row) => ({ key: row.key, timeMs: row.timeMs, from: row.account, memo: '', units: row.units }));
}

export interface BuildRecentInput {
  executions: Iterable<NullExecution>;
  /** Start of the window the table needs now; older rows are dropped. */
  fromMs: number;
  /** Newest time considered final; newer rows are not remembered. */
  settledMs: number;
  /** Point up to which the stored rows are known complete (at most `settledMs`). */
  coveredToMs: number;
}

/** The cache to store, or null when this set must not be stored. */
export function buildRecentCache(input: BuildRecentInput): RecentCache | null {
  const { fromMs, settledMs } = input;
  const coveredToMs = Math.min(input.coveredToMs, settledMs);
  if (!(coveredToMs > fromMs)) return null;
  const rows: RecentRow[] = [];
  for (const e of input.executions) {
    const account = attributeExecution(e);
    if (!account) continue;
    if (!(e.timeMs >= fromMs) || e.timeMs > settledMs) continue;
    // An execution without a chain identity cannot be matched on the next read.
    if (e.key.startsWith('anon:')) return null;
    rows.push({ key: e.key, account, units: e.units, timeMs: e.timeMs });
    if (rows.length > MAX_ROWS) return null;
  }
  return { version: RECENT_CACHE_VERSION, rules: RECENT_RULES, coveredFromMs: fromMs, coveredToMs, rows };
}

// ---------------------------------------------------------------------------
// Storage (best-effort: any failure just means the next open reads in full)
// ---------------------------------------------------------------------------

const DB = 'cheesenull-recent';
const STORE = 'kv';
const KEY = 'recent';

// Kept for the page session so a browser without IndexedDB still benefits.
let memory: RecentCache | null = null;

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadRecentCache(): Promise<RecentCache | null> {
  if (memory) return memory;
  const db = await openDb();
  if (!db) return null;
  try {
    const raw = await new Promise<unknown>((resolve) => {
      try {
        const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    memory = validateRecentCache(raw);
    return memory;
  } finally {
    db.close();
  }
}

export async function saveRecentCache(cache: RecentCache): Promise<void> {
  memory = cache;
  const db = await openDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(cache, KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  } finally {
    db.close();
  }
}

/** Test hook: forgets the session copy (stored data is left to the test's own IndexedDB). */
export function resetRecentCacheMemory(): void {
  memory = null;
}
