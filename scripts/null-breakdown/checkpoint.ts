/**
 * Monthly checkpoint for the "Nulled by contract" table.
 *
 * Chain history never changes, so each contract's total up to the start of a
 * month is recorded once and the site only reads what came after. This script
 * advances the checkpoint to the start of the current UTC month. It writes
 * NOTHING unless every check passes; the next scheduled run simply retries.
 *
 * Environment:
 *   NULL_BREAKDOWN_DIR  folder holding checkpoint.json (required)
 *   FULL_REBUILD=1      re-read everything up to the stored cutoff and report
 *                       differences. Never writes. Exits 1 when they differ.
 *   ACCEPT_GAP=1        manual only: allow the unindexed remainder to grow
 *                       (use after confirming an indexer permanently lost a record).
 *
 * All counting rules come from src/lib/nullBreakdownCore.ts, the same module
 * the site uses, so the two can never disagree about what a null is.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CHEESE_CONTRACT,
  CHEESE_SYMBOL,
  NULL_ACCOUNT,
  NULL_CONTRACT_ACCOUNTS,
  advanceCheckpoint,
  bucketByMonth,
  cheeseUnits,
  collectExecutions,
  diffMonths,
  monthStartMs,
  requireCompleteReads,
  sameMonths,
  unitsToCheese,
  validateCheckpoint,
  type NullActionRecord,
  type NullCheckpoint,
  type NullExecution,
} from "../../src/lib/nullBreakdownCore";
import { readActionsSince } from "../../src/lib/hyperionCursor";

/**
 * Every host here must complete its read, or nothing is written. They were
 * chosen because they answer unauthenticated history queries reliably; eosdac
 * is the only one holding CHEESE history back to the first null (Dec 2025)
 * and caps pages at 100 rows, which the reader adapts to.
 */
const HYPERION = ["https://wax.eosdac.io", "https://wax.eosusa.io", "https://api.waxsweden.org"];
const CHAIN = [
  "https://api.waxsweden.org",
  "https://wax.eosphere.io",
  "https://wax.eosusa.io",
  "https://api.wax.alohaeos.com",
  "https://wax.greymass.com",
];
const QUERY = `act.account=${CHEESE_CONTRACT}&act.name=transfer&transfer.to=${NULL_ACCOUNT}`;
/** Wait this long into a new month so its last blocks are final and indexed everywhere. */
const SETTLE_MS = 6 * 60 * 60_000;
/** Each host must have indexed at least this far past the cutoff. */
const INDEX_MARGIN_MS = 10 * 60_000;
const HOST_BUDGET_MS = 12 * 60_000;
const FILE = "checkpoint.json";

const log = (message: string) => console.log(message);

async function chainPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  let last: unknown = new Error("No chain hosts");
  for (const host of CHAIN) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await fetch(`${host}${path}`, { method: "POST", body: JSON.stringify(body), signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${host}`);
      return (await res.json()) as T;
    } catch (error) {
      last = error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw last;
}

/** eosio.null's CHEESE balance in base units (a direct state read). */
async function nullBalanceUnits(): Promise<number> {
  const rows = await chainPost<string[]>("/v1/chain/get_currency_balance", {
    code: CHEESE_CONTRACT, account: NULL_ACCOUNT, symbol: CHEESE_SYMBOL,
  });
  const units = Array.isArray(rows) ? cheeseUnits(rows[0]) : 0;
  if (!(units > 0)) throw new Error("Could not read eosio.null's CHEESE balance");
  return units;
}

/** A contract's own lifetime counter in base units, or null when it cannot be read. */
async function counterUnits(code: string, field: string): Promise<number | null> {
  try {
    const data = await chainPost<{ rows?: Record<string, unknown>[] }>("/v1/chain/get_table_rows", {
      code, scope: code, table: "stats", json: true, limit: 1,
    });
    const units = cheeseUnits(data.rows?.[0]?.[field]);
    return units > 0 ? units : null;
  } catch {
    return null;
  }
}

async function readExecutions(fromMs: number, toMs: number | undefined, mustReachMs: number): Promise<Map<string, NullExecution>> {
  const reads = await readActionsSince<NullActionRecord>({
    hosts: HYPERION, query: QUERY, fromMs, toMs,
    pageSize: 1000, timeoutMs: HOST_BUDGET_MS, retries: 4, retryDelayMs: 3_000,
  });
  const executions = new Map<string, NullExecution>();
  for (const read of reads) {
    log(`  ${read.host}: ${read.actions.length} records in ${read.requests} requests${read.complete ? "" : ` — INCOMPLETE (${read.error})`}`);
  }
  requireCompleteReads(reads, mustReachMs);
  for (const read of reads) collectExecutions(read.actions, executions);
  // A host may return rows just outside the span; they are not part of it.
  for (const [key, e] of executions) {
    if (e.timeMs < fromMs || (toMs !== undefined && e.timeMs >= toMs)) executions.delete(key);
  }
  return executions;
}

async function loadStored(dir: string): Promise<NullCheckpoint | null> {
  let text: string;
  try {
    text = await readFile(join(dir, FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const checkpoint = validateCheckpoint(JSON.parse(text));
  // A damaged file is never silently replaced: a person must look at it.
  if (!checkpoint) throw new Error(`${FILE} exists but is not a valid checkpoint; refusing to overwrite it`);
  return checkpoint;
}

function report(checkpoint: NullCheckpoint): void {
  log(`Checkpoint cutoff ${checkpoint.cutoff}`);
  for (const account of NULL_CONTRACT_ACCOUNTS) {
    const c = checkpoint.contracts[account];
    log(`  ${account.padEnd(13)} ${unitsToCheese(c.total).toFixed(4).padStart(14)} CHEESE  first ${c.firstSeen ?? "—"}`);
  }
  const a = checkpoint.audit;
  log(`  eosio.null holds ${unitsToCheese(a.chainBalanceUnits).toFixed(4)}; indexers hold ${unitsToCheese(a.indexedUnits).toFixed(4)}; unindexed remainder ${unitsToCheese(a.unindexedUnits).toFixed(4)} CHEESE`);
}

async function fullRebuild(stored: NullCheckpoint): Promise<void> {
  const cutoffMs = Date.parse(stored.cutoff);
  log(`Full re-read up to ${stored.cutoff} (nothing will be written)…`);
  const executions = await readExecutions(0, cutoffMs, cutoffMs + INDEX_MARGIN_MS);
  const fresh = bucketByMonth(executions.values(), 0, cutoffMs);
  const differences = diffMonths(stored.months, fresh);
  if (differences.length === 0) {
    log("Re-read matches the stored checkpoint exactly.");
    return;
  }
  log("Re-read DIFFERS from the stored checkpoint:");
  for (const line of differences) log(`  ${line}`);
  log("The stored checkpoint was left untouched. If the re-read found MORE (an indexer filled a gap), delete the data branch and run again to rebuild from it.");
  process.exitCode = 1;
}

async function main(): Promise<void> {
  const dir = process.env.NULL_BREAKDOWN_DIR;
  if (!dir) throw new Error("NULL_BREAKDOWN_DIR is not set");
  const stored = await loadStored(dir);

  if (process.env.FULL_REBUILD === "1") {
    if (!stored) throw new Error("No stored checkpoint to compare against");
    await fullRebuild(stored);
    return;
  }

  const now = Date.now();
  const cutoffMs = monthStartMs(now);
  if (stored && Date.parse(stored.cutoff) >= cutoffMs) {
    log(`Checkpoint already covers up to ${stored.cutoff}. Nothing to do.`);
    return;
  }
  if (now < cutoffMs + SETTLE_MS) {
    log("New month has not settled yet. A later run will record it.");
    return;
  }

  const fromMs = stored ? Date.parse(stored.cutoff) : 0;
  log(`Advancing checkpoint ${stored ? `from ${stored.cutoff}` : "from the beginning"} to ${new Date(cutoffMs).toISOString()}`);

  // Read up to the present, not just to the cutoff: the audit compares
  // everything indexed with what eosio.null holds right now.
  log("Read 1:");
  const first = await readExecutions(fromMs, undefined, cutoffMs + INDEX_MARGIN_MS);
  log("Read 2:");
  const second = await readExecutions(fromMs, undefined, cutoffMs + INDEX_MARGIN_MS);
  if (!sameMonths(bucketByMonth(first.values(), fromMs, cutoffMs), bucketByMonth(second.values(), fromMs, cutoffMs))) {
    throw new Error("Two back-to-back reads disagree about the span being recorded");
  }

  // Balance AFTER the reads: it then includes everything the reads could have seen.
  const builtAtMs = Date.now();
  const chainBalanceUnits = await nullBalanceUnits();
  const next = advanceCheckpoint({
    previous: stored,
    executions: second.values(),
    cutoffMs,
    builtAtMs,
    chainBalanceUnits,
    acceptGap: process.env.ACCEPT_GAP === "1",
  });

  // The two contracts that count their own nulls on chain can never have
  // counted fewer than the indexers show. (Read after the history, like the balance.)
  const sent = (account: string) =>
    (stored?.contracts[account].total ?? 0)
    + [...second.values()].filter((e) => e.from === account).reduce((sum, e) => sum + e.units, 0);
  for (const [account, field] of [["cheeseburner", "total_cheese_burned"], ["cheesepowerz", "total_cheese_received"]] as const) {
    const counter = await counterUnits(account, field);
    if (counter === null) throw new Error(`Could not read ${account}'s on-chain counter`);
    if (sent(account) > counter) {
      throw new Error(`${account}: indexed ${unitsToCheese(sent(account))} exceeds its on-chain counter ${unitsToCheese(counter)}`);
    }
  }

  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `${FILE}.tmp`);
  await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`);
  await rename(tmp, join(dir, FILE));
  log("Checkpoint written.");
  report(next);
}

main().catch((error) => {
  console.error(`Checkpoint NOT written: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
});
