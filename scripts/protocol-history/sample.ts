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
  readReserves,
  mergeHistoryIndex,
  type ReservesHistoryIndex,
  type StoredSnapshot,
} from "../../src/lib/protocolReserves";
import { io, prepareHosts, sleep } from "./io";

const ATTEMPTS = 3;
const ATTEMPT_PAUSE_MS = 20_000;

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

  await prepareHosts();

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
