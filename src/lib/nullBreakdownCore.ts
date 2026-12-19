// Pure rules for the "Nulled by contract" table, shared by the site
// (cheeseNullBreakdown.ts) and the monthly checkpoint builder
// (scripts/null-breakdown). No imports: the builder runs under Bun without the
// app's dependencies installed.
//
// Two facts about the indexers shape everything here (measured Dec 2026):
//  1. Hyperion stores identical transfers inside one transaction as ONE record
//     whose `receipts` list every execution. Summing records undercounts
//     (cheesepowerz batches: 2,357 CHEESE hidden this way), so each record is
//     expanded into its executions, keyed by the execution's global sequence.
//     That key is also what makes the cross-provider union exact, whether or
//     not a provider merged the record.
//  2. Chain history is immutable, so a verified total up to a cutoff never
//     changes. The checkpoint stores those totals; readers add only newer
//     executions.

export const CHEESE_CONTRACT = 'cheeseburger';
export const NULL_ACCOUNT = 'eosio.null';
export const CHEESE_SYMBOL = 'CHEESE';
export const CHEESE_PRECISION = 4;
/** Base units per CHEESE. All checkpoint amounts are integers in these units. */
export const CHEESE_UNITS = 10 ** CHEESE_PRECISION;
export const CRYPT_ROUTER = 'crypt.cheese';
export const DAY_MS = 24 * 60 * 60 * 1000;

export const NULL_CONTRACTS = [
  { account: 'cheeseburner', displayName: 'cheeseburner' },
  { account: 'cheesefeefee', displayName: 'cheesefeefee' },
  { account: 'cheesepowerz', displayName: 'cheesepowerz' },
  { account: 'ram.chz', displayName: 'ram.chz' },
  { account: 'rambo.chz', displayName: 'RAMbot' },
  { account: 'xcheeseliqst', displayName: 'xCHEESE' },
  { account: 'cheesebannad', displayName: 'cheesebannad' },
  { account: 'cheesenftwax', displayName: 'cheesenftwax' },
  { account: CRYPT_ROUTER, displayName: 'CHEESECrypt' },
  { account: 'liquidcheese', displayName: 'Liquidity Fees' },
] as const;

export const NULL_CONTRACT_ACCOUNTS: readonly string[] = NULL_CONTRACTS.map(({ account }) => account);
const CONTRACT_SET = new Set<string>(NULL_CONTRACT_ACCOUNTS);

// Memo labels of CHEESECrypt fee legs users pay straight to eosio.null. These
// mirror the constants in cheeseCrypt.ts, cryptRooms.ts, cryptRoomDenylist.ts
// and cryptRoomReports.ts; nullBreakdownCore.test.ts fails if they drift.
export const CRYPT_MEMO_EXACT: readonly string[] = [
  'CHEESECrypt messaging fee',
  'CHEESECrypt key creation fee',
  'GPK messaging fee',
];
export const CRYPT_MEMO_PREFIXES: readonly string[] = [
  'CRYPTKEY1:',
  'GPKMKEY1:',
  'CRYPTROOM1:',
  'CRYPTHIDE1:',
  'CRYPTREPORT1:',
];

/** True when a user's direct eosio.null transfer is a CHEESECrypt fee leg (pre-contract or non-routed). */
export function isCryptNullMemo(memo: unknown): boolean {
  if (typeof memo !== 'string' || !memo) return false;
  return CRYPT_MEMO_EXACT.includes(memo) || CRYPT_MEMO_PREFIXES.some((p) => memo.startsWith(p));
}

export interface NullActionRecord {
  trx_id?: string;
  action_ordinal?: number;
  global_sequence?: number | string;
  '@timestamp'?: string;
  timestamp?: string;
  act?: { account?: string; name?: string; data?: Record<string, unknown> };
  receipts?: { receiver?: string; global_sequence?: number | string }[];
  [key: string]: unknown;
}

/** One executed CHEESE transfer into eosio.null. */
export interface NullExecution {
  /** Chain-wide identity of the execution; equal across providers. */
  key: string;
  timeMs: number;
  from: string;
  memo: string;
  /** Integer CHEESE base units. */
  units: number;
}

// Hyperion timestamps (`2026-09-11T21:44:52.000`) carry no zone marker and
// Date.parse would read them as local time. They are UTC.
export function timestampMs(action: { '@timestamp'?: string; timestamp?: string }): number {
  const value = action['@timestamp'] || action.timestamp;
  if (!value) return 0;
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** `"1.2500 CHEESE"` → 12500. Anything that is not a well-formed CHEESE amount is 0. */
export function cheeseUnits(quantity: unknown): number {
  if (typeof quantity !== 'string') return 0;
  const match = /^(\d+)(?:\.(\d+))? ([A-Z]{1,7})$/.exec(quantity.trim());
  if (!match || match[3] !== CHEESE_SYMBOL) return 0;
  const fraction = match[2] ?? '';
  if (fraction.length > CHEESE_PRECISION) return 0;
  const units = Number(match[1]) * CHEESE_UNITS + Number(fraction.padEnd(CHEESE_PRECISION, '0') || '0');
  return Number.isSafeInteger(units) ? units : 0;
}

export const unitsToCheese = (units: number): number => units / CHEESE_UNITS;

let anonymous = 0;

/**
 * Expands one indexed record into the executions it stands for. A record that
 * is not a CHEESE transfer into eosio.null yields nothing.
 */
export function explodeExecutions(action: NullActionRecord): NullExecution[] {
  const act = action.act;
  const data = act?.data;
  if (!data) return [];
  if (act?.account !== undefined && act.account !== CHEESE_CONTRACT) return [];
  if (act?.name !== undefined && act.name !== 'transfer') return [];
  if (data.to !== NULL_ACCOUNT || typeof data.from !== 'string' || !data.from) return [];
  const units = cheeseUnits(data.quantity);
  if (units <= 0) return [];
  const timeMs = timestampMs(action);
  const memo = typeof data.memo === 'string' ? data.memo : '';
  const base = { timeMs, from: data.from, memo, units };

  // The token contract's own receipts are the executions; the other receipts
  // are the notifications each execution sent to `from` and `to`.
  const own = (Array.isArray(action.receipts) ? action.receipts : []).filter(
    (r) => r && r.receiver === CHEESE_CONTRACT && r.global_sequence !== undefined && r.global_sequence !== null,
  );
  if (own.length > 0) return own.map((r) => ({ ...base, key: `gs:${r.global_sequence}` }));
  if (action.global_sequence !== undefined && action.global_sequence !== null) {
    return [{ ...base, key: `gs:${action.global_sequence}` }];
  }
  if (action.trx_id) return [{ ...base, key: `tx:${action.trx_id}:${action.action_ordinal ?? 0}` }];
  // No identity at all: cannot be matched across providers, so count it once.
  anonymous += 1;
  return [{ ...base, key: `anon:${anonymous}` }];
}

/** Adds every execution in `actions` to `into`; an execution already present is never counted twice. */
export function collectExecutions(
  actions: readonly NullActionRecord[],
  into: Map<string, NullExecution> = new Map(),
): Map<string, NullExecution> {
  for (const action of actions) {
    for (const execution of explodeExecutions(action)) {
      if (!into.has(execution.key)) into.set(execution.key, execution);
    }
  }
  return into;
}

/** Which table row an execution belongs to, or null for unrelated user nulls. */
export function attributeExecution(execution: Pick<NullExecution, 'from' | 'memo'>): string | null {
  if (CONTRACT_SET.has(execution.from)) return execution.from;
  return isCryptNullMemo(execution.memo) ? CRYPT_ROUTER : null;
}

// ---------------------------------------------------------------------------
// Checkpoint
// ---------------------------------------------------------------------------

export const CHECKPOINT_VERSION = 1;

export interface CheckpointMonth {
  /** Inclusive start, ISO UTC. */
  from: string;
  /** Exclusive end, ISO UTC. */
  to: string;
  /** Units added per table row in this span. Rows with nothing are omitted. */
  added: Record<string, number>;
  /** Units sent to eosio.null by anyone in this span (aggregate, no accounts). */
  allSenders: number;
  /** Executions counted in this span. */
  executions: number;
}

export interface CheckpointAudit {
  /** eosio.null's CHEESE balance read from the chain after the history read. */
  chainBalanceUnits: number;
  /** Every execution the indexers hold up to that moment. */
  indexedUnits: number;
  /** chainBalanceUnits − indexedUnits: history the indexers do not hold. Never allowed to grow. */
  unindexedUnits: number;
  /** When the chain balance was read, ISO UTC. */
  readAt: string;
}

export interface NullCheckpoint {
  version: number;
  /** Totals cover executions strictly before this instant, ISO UTC (start of a UTC month). */
  cutoff: string;
  builtAt: string;
  contracts: Record<string, { total: number; firstSeen: string | null }>;
  /** Units sent to eosio.null by anyone before the cutoff. */
  allSenders: number;
  months: CheckpointMonth[];
  audit: CheckpointAudit;
}

export const monthStartMs = (ms: number): number => {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};
const nextMonthMs = (ms: number): number => {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
};
const iso = (ms: number): string => new Date(ms).toISOString();
const isUnits = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isoMs = (v: unknown): number | null => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(v)) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? ms : null;
};

/**
 * Splits the executions in [fromMs, toMs) into UTC calendar months, oldest
 * first. Months with no execution are still listed so the list has no holes.
 */
export function bucketByMonth(
  executions: Iterable<NullExecution>,
  fromMs: number,
  toMs: number,
): CheckpointMonth[] {
  if (!(toMs > fromMs)) return [];
  const inRange: NullExecution[] = [];
  let earliest = Infinity;
  for (const e of executions) {
    if (e.timeMs >= fromMs && e.timeMs < toMs && e.timeMs > 0) {
      inRange.push(e);
      if (e.timeMs < earliest) earliest = e.timeMs;
    }
  }
  // A first build starts at 0; begin the list at the first month with data.
  let start = fromMs;
  if (fromMs <= 0) {
    if (inRange.length === 0) return [];
    start = monthStartMs(earliest);
  }
  const months: CheckpointMonth[] = [];
  const index = new Map<number, CheckpointMonth>();
  for (let cursor = start; cursor < toMs; ) {
    const end = Math.min(nextMonthMs(cursor), toMs);
    const month: CheckpointMonth = { from: iso(cursor), to: iso(end), added: {}, allSenders: 0, executions: 0 };
    months.push(month);
    index.set(monthStartMs(cursor), month);
    cursor = end;
  }
  for (const e of inRange) {
    const month = index.get(monthStartMs(e.timeMs));
    if (!month) continue;
    month.allSenders += e.units;
    month.executions += 1;
    const row = attributeExecution(e);
    if (row) month.added[row] = (month.added[row] ?? 0) + e.units;
  }
  return months;
}

/** True when two reads of the same span found exactly the same months. */
export function sameMonths(a: readonly CheckpointMonth[], b: readonly CheckpointMonth[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((m, i) => {
    const o = b[i];
    if (m.from !== o.from || m.to !== o.to || m.allSenders !== o.allSenders || m.executions !== o.executions) return false;
    const keys = new Set([...Object.keys(m.added), ...Object.keys(o.added)]);
    for (const k of keys) if ((m.added[k] ?? 0) !== (o.added[k] ?? 0)) return false;
    return true;
  });
}

/** Earliest execution per table row within [fromMs, toMs). */
export function earliestPerRow(
  executions: Iterable<NullExecution>,
  fromMs = 0,
  toMs = Infinity,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of executions) {
    if (!(e.timeMs > 0) || e.timeMs < fromMs || e.timeMs >= toMs) continue;
    const row = attributeExecution(e);
    if (row && (out[row] === undefined || e.timeMs < out[row])) out[row] = e.timeMs;
  }
  return out;
}

/**
 * Returns the checkpoint when `raw` is a complete, self-consistent one, else
 * null. Readers treat null as "no checkpoint" and fall back to a full read.
 */
export function validateCheckpoint(raw: unknown, nowMs = Date.now()): NullCheckpoint | null {
  if (!raw || typeof raw !== 'object') return null;
  let c = raw as Partial<NullCheckpoint>;
  if (c.version !== CHECKPOINT_VERSION) return null;
  const cutoff = isoMs(c.cutoff);
  const builtAt = isoMs(c.builtAt);
  if (cutoff === null || builtAt === null) return null;
  if (cutoff !== monthStartMs(cutoff) || cutoff > builtAt || cutoff > nowMs) return null;
  if (!isUnits(c.allSenders)) return null;
  if (!c.contracts || typeof c.contracts !== 'object') return null;
  // Chain get_account confirms rambo.chz was created at this UTC instant.
  // Older checkpoints cannot contain its transfers: extend only those with
  // a zero baseline, keeping the existing fast path without inventing history.
  if (!Object.prototype.hasOwnProperty.call(c.contracts, 'rambo.chz') &&
      cutoff <= Date.parse('2026-12-10T06:38:01.500Z')) {
    c = { ...c, contracts: { ...c.contracts, 'rambo.chz': { total: 0, firstSeen: null } } };
  }
  if (!Array.isArray(c.months)) return null;

  const sums: Record<string, number> = {};
  let allSenders = 0;
  let previousEnd: number | null = null;
  for (const m of c.months) {
    if (!m || typeof m !== 'object') return null;
    const from = isoMs(m.from);
    const to = isoMs(m.to);
    if (from === null || to === null || !(to > from)) return null;
    if (previousEnd !== null && from !== previousEnd) return null;
    previousEnd = to;
    if (!isUnits(m.allSenders) || !isUnits(m.executions)) return null;
    if (!m.added || typeof m.added !== 'object') return null;
    let attributed = 0;
    for (const [row, units] of Object.entries(m.added)) {
      if (!CONTRACT_SET.has(row) || !isUnits(units)) return null;
      sums[row] = (sums[row] ?? 0) + units;
      attributed += units;
    }
    if (attributed > m.allSenders) return null;
    allSenders += m.allSenders;
  }
  if (c.months.length > 0 && previousEnd !== cutoff) return null;
  if (allSenders !== c.allSenders) return null;

  for (const account of NULL_CONTRACT_ACCOUNTS) {
    const entry = c.contracts[account];
    if (!entry || !isUnits(entry.total) || entry.total !== (sums[account] ?? 0)) return null;
    if (entry.firstSeen !== null) {
      const first = isoMs(entry.firstSeen);
      if (first === null || first >= cutoff) return null;
    } else if (entry.total > 0) {
      return null;
    }
  }
  if (Object.keys(c.contracts).length !== NULL_CONTRACT_ACCOUNTS.length) return null;

  const a = c.audit;
  if (!a || !isUnits(a.chainBalanceUnits) || !isUnits(a.indexedUnits) || !isUnits(a.unindexedUnits)) return null;
  if (a.chainBalanceUnits - a.indexedUnits !== a.unindexedUnits || isoMs(a.readAt) === null) return null;
  return c as NullCheckpoint;
}

export interface AdvanceInput {
  previous: NullCheckpoint | null;
  /** Every execution read from `previous.cutoff` (or the beginning) up to the read time. */
  executions: Iterable<NullExecution>;
  /** New cutoff: the start of a UTC month, later than the previous one. */
  cutoffMs: number;
  builtAtMs: number;
  /** eosio.null's CHEESE balance, read from the chain AFTER the history read. */
  chainBalanceUnits: number;
  /** Permit a larger unindexed remainder than the previous checkpoint recorded. Manual runs only. */
  acceptGap?: boolean;
}

/**
 * Builds the next checkpoint. Throws rather than produce a checkpoint that
 * could be wrong: the caller writes nothing and a later run retries.
 */
export function advanceCheckpoint(input: AdvanceInput): NullCheckpoint {
  const { previous, cutoffMs, builtAtMs, chainBalanceUnits } = input;
  const fromMs = previous ? Date.parse(previous.cutoff) : 0;
  if (cutoffMs !== monthStartMs(cutoffMs)) throw new Error('Cutoff must be the start of a UTC month');
  if (!(cutoffMs > fromMs)) throw new Error('Cutoff must be later than the previous checkpoint');
  if (cutoffMs > builtAtMs) throw new Error('Cutoff is in the future');
  if (!isUnits(chainBalanceUnits)) throw new Error('Chain balance unavailable');

  const executions = [...input.executions];
  if (executions.some((e) => e.timeMs < fromMs)) {
    // Totals before the previous cutoff are already final; re-adding them would double count.
    throw new Error('Read contains executions from before the previous checkpoint');
  }
  const added = bucketByMonth(executions, fromMs, cutoffMs);
  if (!previous && added.length === 0) throw new Error('No history found for the first checkpoint');

  const months = [...(previous?.months ?? []), ...added];
  const firstSeenNew = earliestPerRow(executions, fromMs, cutoffMs);
  const contracts: NullCheckpoint['contracts'] = {};
  for (const account of NULL_CONTRACT_ACCOUNTS) {
    const before = previous?.contracts[account];
    const total = (before?.total ?? 0) + added.reduce((sum, m) => sum + (m.added[account] ?? 0), 0);
    const firstSeen = before?.firstSeen ?? (firstSeenNew[account] !== undefined ? iso(firstSeenNew[account]) : null);
    contracts[account] = { total, firstSeen };
  }
  const allSenders = (previous?.allSenders ?? 0) + added.reduce((sum, m) => sum + m.allSenders, 0);

  // Everything sent to eosio.null stays there, so the indexed sum can never
  // exceed the chain balance. More indexed than held means double counting.
  const indexedUnits = (previous?.allSenders ?? 0) + executions.reduce((sum, e) => sum + e.units, 0);
  if (indexedUnits > chainBalanceUnits) {
    throw new Error(
      `Indexed nulls (${unitsToCheese(indexedUnits)}) exceed eosio.null's balance (${unitsToCheese(chainBalanceUnits)})`,
    );
  }
  const unindexedUnits = chainBalanceUnits - indexedUnits;
  // The remainder the indexers do not hold is old history. If it grows, a
  // record since the last checkpoint is missing from this read.
  if (previous && unindexedUnits > previous.audit.unindexedUnits && !input.acceptGap) {
    throw new Error(
      `Unindexed remainder grew from ${unitsToCheese(previous.audit.unindexedUnits)} to ${unitsToCheese(unindexedUnits)} CHEESE: this read is missing records`,
    );
  }

  const next: NullCheckpoint = {
    version: CHECKPOINT_VERSION,
    cutoff: iso(cutoffMs),
    builtAt: iso(builtAtMs),
    contracts,
    allSenders,
    months,
    audit: { chainBalanceUnits, indexedUnits, unindexedUnits, readAt: iso(builtAtMs) },
  };
  if (!validateCheckpoint(next, builtAtMs)) throw new Error('Built checkpoint failed validation');
  if (previous) {
    for (const account of NULL_CONTRACT_ACCOUNTS) {
      if (next.contracts[account].total < previous.contracts[account].total) {
        throw new Error(`Total for ${account} would decrease`);
      }
    }
  }
  return next;
}

export interface ReadOutcome {
  host: string;
  complete: boolean;
  error?: string;
  lastIndexedMs: number | null;
}

/**
 * The builder's rule for trusting a history read: every host asked must have
 * completed it and must have indexed past `mustReachMs`. Throws otherwise.
 */
export function requireCompleteReads(reads: readonly ReadOutcome[], mustReachMs: number): void {
  if (reads.length === 0) throw new Error('No history host was read');
  for (const read of reads) {
    if (!read.complete) throw new Error(`${read.host} did not complete its read: ${read.error ?? 'unknown error'}`);
    if (read.lastIndexedMs === null || read.lastIndexedMs < mustReachMs) {
      throw new Error(`${read.host} has not indexed far enough past the cutoff yet`);
    }
  }
}

/** Differences between a stored checkpoint's months and a fresh re-read of the same span. */
export function diffMonths(stored: readonly CheckpointMonth[], fresh: readonly CheckpointMonth[]): string[] {
  const out: string[] = [];
  const byFrom = new Map(fresh.map((m) => [m.from, m]));
  for (const m of stored) {
    const f = byFrom.get(m.from);
    if (!f) {
      if (m.executions > 0) out.push(`${m.from.slice(0, 7)}: stored ${m.executions} executions, re-read found none`);
      continue;
    }
    byFrom.delete(m.from);
    if (m.to !== f.to) out.push(`${m.from.slice(0, 7)}: span differs`);
    const keys = new Set([...Object.keys(m.added), ...Object.keys(f.added)]);
    for (const k of keys) {
      const a = m.added[k] ?? 0;
      const b = f.added[k] ?? 0;
      if (a !== b) out.push(`${m.from.slice(0, 7)} ${k}: stored ${unitsToCheese(a)}, re-read ${unitsToCheese(b)}`);
    }
    if (m.allSenders !== f.allSenders) {
      out.push(`${m.from.slice(0, 7)} all senders: stored ${unitsToCheese(m.allSenders)}, re-read ${unitsToCheese(f.allSenders)}`);
    }
  }
  for (const f of byFrom.values()) {
    if (f.executions > 0) out.push(`${f.from.slice(0, 7)}: re-read found ${f.executions} executions not in the stored checkpoint`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Table figures
// ---------------------------------------------------------------------------

/** Where the live read must start: far enough back for the 30-day column and for everything after the checkpoint. */
export function liveReadStartMs(checkpoint: NullCheckpoint | null, nowMs: number): number {
  if (!checkpoint) return 0;
  return Math.min(Date.parse(checkpoint.cutoff), nowMs - 30 * DAY_MS);
}

export interface RowFigures {
  contract: string;
  displayName: string;
  amount: number;
  amount24h: number;
  amount7d: number;
  amount30d: number;
  trackedDays: number | null;
  avg24h: number | null;
  avg7d: number | null;
  avg30d: number | null;
}

export interface FiguresInput {
  checkpoint: NullCheckpoint | null;
  /** Executions from the live read; anything before the checkpoint cutoff only feeds the rolling columns. */
  executions: Iterable<NullExecution>;
  nowMs: number;
  /** Authoritative on-chain lifetime counters in CHEESE, when readable. */
  burnerTotal?: number | null;
  powerTotal?: number | null;
  /** Earliest nulls confirmed some other way (ms), keyed by account. */
  knownStarts?: Record<string, number>;
}

export function computeRowFigures(input: FiguresInput): { rows: RowFigures[]; firstSeen: Record<string, number> } {
  const { checkpoint, nowMs } = input;
  const cutoffMs = checkpoint ? Date.parse(checkpoint.cutoff) : -Infinity;
  const day = nowMs - DAY_MS;
  const week = nowMs - 7 * DAY_MS;
  const month = nowMs - 30 * DAY_MS;

  const totals = new Map<string, { after: number; day: number; week: number; month: number }>();
  for (const account of NULL_CONTRACT_ACCOUNTS) totals.set(account, { after: 0, day: 0, week: 0, month: 0 });
  const firstSeen: Record<string, number> = {};
  const note = (account: string, ms: number | undefined | null) => {
    if (!ms || !(ms > 0)) return;
    if (firstSeen[account] === undefined || ms < firstSeen[account]) firstSeen[account] = ms;
  };
  for (const account of NULL_CONTRACT_ACCOUNTS) {
    const stored = checkpoint?.contracts[account]?.firstSeen;
    if (stored) note(account, Date.parse(stored));
    note(account, input.knownStarts?.[account]);
  }

  for (const e of input.executions) {
    const account = attributeExecution(e);
    if (!account) continue;
    const row = totals.get(account);
    if (!row) continue;
    note(account, e.timeMs);
    // Executions before the cutoff are already inside the checkpoint total.
    if (e.timeMs >= cutoffMs) row.after += e.units;
    if (e.timeMs >= month) row.month += e.units;
    if (e.timeMs >= week) row.week += e.units;
    if (e.timeMs >= day) row.day += e.units;
  }

  const rows = NULL_CONTRACTS.map(({ account, displayName }) => {
    const row = totals.get(account)!;
    const indexed = unitsToCheese((checkpoint?.contracts[account]?.total ?? 0) + row.after);
    const amount = account === 'cheeseburner' && typeof input.burnerTotal === 'number'
      ? input.burnerTotal
      : account === 'cheesepowerz' && typeof input.powerTotal === 'number'
        ? input.powerTotal
        : indexed;
    const first = firstSeen[account];
    const trackedDays = first !== undefined ? Math.max(1, (nowMs - first) / DAY_MS) : null;
    return {
      contract: account,
      displayName,
      amount,
      amount24h: unitsToCheese(row.day),
      amount7d: unitsToCheese(row.week),
      amount30d: unitsToCheese(row.month),
      trackedDays,
      avg24h: trackedDays !== null ? amount / trackedDays : null,
      avg7d: trackedDays !== null ? amount / (trackedDays / 7) : null,
      avg30d: trackedDays !== null ? amount / (trackedDays / 30) : null,
    };
  });
  return { rows, firstSeen };
}
