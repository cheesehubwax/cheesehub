/**
 * Protocol reserves logger.
 *
 * Once per UTC day, reads what the CHEESE protocol accounts hold (liquid
 * tokens, staked WAX, RAM, open liquidity positions) and writes the AMOUNTS
 * plus that moment's market prices. By the owner's decision it writes no
 * combined value or total: the data branch is public, and the admin Reserves
 * tab does the sums from these files.
 * Run by .github/workflows/protocol-history.yml.
 *
 * Env:
 *   PROTOCOL_HISTORY_DIR  directory of the data branch checkout (required);
 *                         writes <dir>/index.json and <dir>/days/YYYY-MM-DD.json
 *   FORCE=1               re-record even when today already has a snapshot
 *
 * A day is written only when every reading succeeded. Otherwise the run fails
 * and writes nothing, and a later scheduled run tries again.
 */

import {
  PROTOCOL_ACCOUNTS,
  isCompleteSnapshot,
  pricesFromAlcor,
  readReserves,
  mergeHistoryIndex,
  type AlcorTokenRow,
  type RawAccount,
  type RawToken,
  type ReservesHistoryIndex,
  type ReservesIO,
  type StoredSnapshot,
} from "../../src/lib/protocolReserves";
import { fetchAllAmmPools } from "../../src/lib/lpVenues";
import { applyHealthOrder } from "../shared/herdcheck";

const ALCOR_API = "https://wax.alcor.exchange/api/v2";
const CHAIN = [
  "https://api.waxsweden.org",
  "https://wax.eosphere.io",
  "https://wax.eosusa.io",
  "https://api.wax.alohaeos.com",
  "https://wax.greymass.com",
];
const HYPERION = ["https://wax.eosphere.io", "https://api.waxsweden.org", "https://wax.eosusa.io", "https://wax.cryptolions.io"];
const TIMEOUT_MS = 20_000;
const ATTEMPTS = 3;
const ATTEMPT_PAUSE_MS = 20_000;
/** The indexer's token list is trusted for discovery only when this fresh. */
const STALE_MS = 60 * 60_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class HttpError extends Error {
  constructor(public status: number, url: string) { super(`HTTP ${status} from ${url}`); }
}

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) throw new HttpError(res.status, url);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

/** Tries each host in order; the last failure is rethrown. */
async function failover<T>(hosts: string[], call: (host: string) => Promise<T>): Promise<T> {
  let last: unknown = new Error("No hosts configured");
  for (const host of hosts) {
    try { return await call(host); } catch (error) { last = error; }
  }
  throw last;
}

const chainPost = <T>(path: string, body: Record<string, unknown>) =>
  failover(CHAIN, (host) => getJson<T>(`${host}${path}`, { method: "POST", body: JSON.stringify(body) }));

const amountOf = (asset: string | undefined): number => {
  const n = parseFloat(String(asset ?? "").split(" ")[0] ?? "");
  return Number.isFinite(n) ? n : 0;
};

interface HyperionTokens {
  tokens?: { symbol: string; contract: string; amount: number }[];
  last_indexed_block_time?: string;
}

/**
 * Which tokens the indexers list for an account, merged across every host that
 * answers: hosts differ, and one was seen omitting a whole contract. Used for
 * discovery only; the shared reader takes counted amounts from the chain.
 */
async function indexedTokens(account: string): Promise<{ list: RawToken[]; stale: boolean }> {
  const seen = new Map<string, RawToken>();
  let answered = 0;
  let fresh = false;
  for (const host of HYPERION) {
    try {
      const data = await getJson<HyperionTokens>(`${host}/v2/state/get_tokens?account=${account}`);
      if (!Array.isArray(data.tokens)) continue;
      answered++;
      const indexed = data.last_indexed_block_time ? Date.parse(`${data.last_indexed_block_time.replace(/Z$/, "")}Z`) : NaN;
      if (!Number.isFinite(indexed) || Date.now() - indexed <= STALE_MS) fresh = true;
      for (const t of data.tokens) {
        if (!t.contract || !t.symbol) continue;
        const key = `${t.contract}:${t.symbol.toUpperCase()}`;
        const amount = Number(t.amount) || 0;
        const prev = seen.get(key);
        if (!prev || amount > prev.amount) seen.set(key, { contract: t.contract, symbol: t.symbol.toUpperCase(), amount });
      }
    } catch {
      // another host may still answer
    }
  }
  if (answered === 0) throw new Error("No indexer answered");
  return { list: [...seen.values()], stale: !fresh };
}

const io: ReservesIO = {
  prices: async () => {
    const rows = await getJson<AlcorTokenRow[]>(`${ALCOR_API}/tokens`);
    if (!Array.isArray(rows) || rows.length === 0) throw new Error("Alcor token list unavailable");
    return pricesFromAlcor(rows);
  },
  ramPrice: async () => {
    const data = await chainPost<{ rows?: { base: { balance: string }; quote: { balance: string } }[] }>(
      "/v1/chain/get_table_rows", { json: true, code: "eosio", scope: "eosio", table: "rammarket", limit: 1 });
    const row = data.rows?.[0];
    const base = amountOf(row?.base.balance), quote = amountOf(row?.quote.balance);
    if (!(base > 0) || !(quote > 0)) throw new Error("rammarket unavailable");
    return quote / base;
  },
  account: (account) => chainPost<RawAccount["info"]>("/v1/chain/get_account", { account_name: account }),
  tableRows: async (params) => {
    const data = await chainPost<{ rows?: unknown[]; more?: boolean | string }>("/v1/chain/get_table_rows", { json: true, ...params });
    if (!Array.isArray(data.rows)) throw new Error("Unexpected table answer");
    return data as never;
  },
  balance: async (code, account, symbol) => {
    const rows = await chainPost<string[]>("/v1/chain/get_currency_balance", { code, account, symbol });
    if (!Array.isArray(rows)) throw new Error("Unexpected balance answer");
    return amountOf(rows[0]);
  },
  tokens: indexedTokens,
  contractBalances: async (code, account) => {
    const rows = await chainPost<string[]>("/v1/chain/get_currency_balance", { code, account });
    if (!Array.isArray(rows)) throw new Error("Unexpected balance answer");
    return rows;
  },
  alcorPoolIds: async (account) => {
    const data = await getJson<{ pool?: number; closed?: boolean }[]>(`${ALCOR_API}/account/${encodeURIComponent(account)}/positions`);
    if (!Array.isArray(data)) throw new Error("Unexpected Alcor positions");
    return [...new Set(data.filter((p) => !p.closed && Number.isFinite(Number(p.pool))).map((p) => Number(p.pool)))];
  },
  ammPools: fetchAllAmmPools,
};

async function readJson<T>(path: string): Promise<T | null> {
  const file = Bun.file(path);
  if (!(await file.exists())) return null;
  return (await file.json()) as T;
}

async function main() {
  const dir = process.env.PROTOCOL_HISTORY_DIR;
  if (!dir) throw new Error("PROTOCOL_HISTORY_DIR is required");
  const date = new Date().toISOString().slice(0, 10);
  const dayFile = `${dir}/days/${date}.json`;
  const indexFile = `${dir}/index.json`;

  if (process.env.FORCE !== "1" && (await Bun.file(dayFile).exists())) {
    console.log(`${date} already recorded — nothing to do.`);
    return;
  }

  await applyHealthOrder(CHAIN, "chain-api");
  await applyHealthOrder(HYPERION, "hyperion-v2");

  let snapshot: StoredSnapshot | null = null;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const read = await readReserves(io, PROTOCOL_ACCOUNTS, 2_000);
    if (isCompleteSnapshot(read)) { snapshot = read; break; }
    const missing = read.accounts
      .filter((a) => a.failed.length > 0 || a.staleTokens)
      .map((a) => `${a.account} (${[...a.failed, ...(a.staleTokens ? ["stale token list"] : [])].join(", ")})`);
    if (read.ramPricePerByte == null) missing.push("RAM price");
    if (read.nulledCheese == null) missing.push("eosio.null balance");
    if (read.waxUsd == null) missing.push("WAX/USD price");
    console.warn(`Attempt ${attempt}/${ATTEMPTS} incomplete: ${missing.join("; ") || "CHEESE price missing"}`);
    if (attempt < ATTEMPTS) await sleep(ATTEMPT_PAUSE_MS);
  }
  if (!snapshot) throw new Error("Could not read every account — refusing to record an incomplete day");

  await Bun.write(dayFile, `${JSON.stringify({ date, ...snapshot })}\n`);
  const index = (await readJson<ReservesHistoryIndex>(indexFile)) ?? { updatedAt: 0, days: [] };
  const next = mergeHistoryIndex(index, date, snapshot.at);
  await Bun.write(indexFile, `${JSON.stringify(next)}\n`);

  const positions = snapshot.accounts.reduce((sum, a) => sum + a.positions.length, 0);
  console.log(`Recorded ${date}: ${snapshot.accounts.length} accounts, ${positions} liquidity positions (${next.days.length} days in index).`);
}

main().catch((error) => {
  console.error("Protocol reserves snapshot failed:", (error as Error).message);
  process.exit(1);
});
