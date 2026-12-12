# Protocol reserves logger

Records, once per UTC day, what the CHEESE protocol accounts hold: liquid tokens,
staked WAX, RAM and open liquidity positions (Alcor, Taco, Defibox), plus that
moment's market prices (WAX per token, WAX/USD, RAM price).

**It writes amounts and prices only, never a combined value or total.** The data
branch is public; the owner chose to keep the sums inside the admin-only
Reserves tab (`/admin?tab=reserves`), which values these files itself.

- Accounts and maths: `src/lib/protocolReserves.ts` (shared with the app).
- Runner: `.github/workflows/protocol-history.yml` (daily crons + manual run).
- Output branch: `protocol-history-data`
  - `data/index.json` — the list of recorded days
  - `data/days/YYYY-MM-DD.json` — that day's amounts and prices

Local run:

```sh
mkdir -p /tmp/protocol-data/days
PROTOCOL_HISTORY_DIR=/tmp/protocol-data bun run sample.ts
```

A day is written only when every reading succeeded (three attempts). Otherwise
the run fails without writing, and the next scheduled run tries again.
`FORCE=1` re-records the current day. Counted token amounts are read from each
token's contract on chain; the indexers (all hosts merged) only suggest which
extra contracts to look at.

## Rebuilding earlier days

`backfill.ts` (workflow **Protocol Reserves History Rebuild**, manual) fills in
days before the logger started, back to the first day CHEESEAnal recorded
liquidity snapshots (12 Sep 2026). Logic: `src/lib/protocolReservesBackfill.ts`.

- **Positions** come from CHEESEAnal's snapshot for that day
  (`lp-history-data`), and that snapshot's moment is the "as of" time.
- **Balances, stake, unstaking WAX and RAM size** come from history-node table
  changes. Nodes miss changes, so every node's answer is merged; a series is
  used only when a node holding the account's whole history answered in full,
  otherwise the run stops without writing.
- **Prices** come from the saved daily files (`token-price-data`,
  `ram-price-data`), only for tokens Alcor vouches for today.
- Before writing, it rebuilds "now" the same way and compares it with a live
  chain reading. A part that differs is flagged in `failed` on every rebuilt
  day, and the admin chart leaves such days off the combined line.
- Rebuilt days carry `src: "backfill"` and `omitted` (what could not be
  rebuilt: Alcor positions in pools CHEESEAnal does not track, and any share
  pool without a snapshot row). RAM in use is not recorded (`usage: null`).
- Existing days are never overwritten; it is safe to run again.

```sh
VERIFY_ONLY=1 bun run backfill.ts                       # only the check, writes nothing
PROTOCOL_HISTORY_DIR=/tmp/protocol-data FROM=2026-09-12 bun run backfill.ts
```

