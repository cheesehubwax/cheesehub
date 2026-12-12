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
days before the logger started, back to the day the first protocol account was
created (late Dec 2024). Logic: `src/lib/protocolReservesBackfill.ts`.

- **Before the first liquidity snapshot** (CHEESEAnal started on 12 Sep 2026)
  no positions can be rebuilt. Those days are taken as of 00:00 UTC, written
  with empty `positions`, `noLp: true` and `omitted: ["liquidity:not-recorded"]`.
  The admin tab draws them from liquid tokens, staked WAX and RAM, shows pooled
  liquidity as unknown (never zero) and says so under the chart.
- A day **after** the first snapshot that has no snapshot is still skipped: its
  positions existed and would be silently missing.
- A day with no RAM price recorded within a day of it is skipped.

- **Positions** come from CHEESEAnal's snapshot for that day
  (`lp-history-data`), and that snapshot's moment is the "as of" time.
- **Balances, stake, unstaking WAX and RAM size** come from history-node table
  changes. Nodes miss changes, so every node's answer is merged; a series is
  used only when a node holding the account's whole history answered in full,
  otherwise the run stops without writing.
- **Prices** come from the saved daily files (`token-price-data`,
  `ram-price-data`), only for tokens Alcor vouches for today. Those files hold
  only CHEESE before mid-October 2026, so where a day's file has no price for a
  held token (WAXUSDC, WAXWBTC, WAXWETH, LSWAX and the like) the previous day's
  close of that token's largest Alcor WAX pool is used: the saved files record
  the start of the UTC day, and Alcor's own price follows that pool. A pool's
  closes are used only when they reproduce the prices saved over the last 45
  days (median difference within 2%, at least 10 shared days) and only from the
  pool's first trade; otherwise the token stays unvalued. An unreadable Alcor
  answer stops the run before anything is written, because written days are
  never repriced.
- Before writing, it rebuilds "now" the same way and compares it with a live
  chain reading. A part that differs is flagged in `failed` on every rebuilt
  day, and the admin chart leaves such days off the combined line.
- Rebuilt days carry `src: "backfill"` and `omitted` (what could not be
  rebuilt: Alcor positions in pools CHEESEAnal does not track, and any share
  pool without a snapshot row). RAM in use is not recorded (`usage: null`).
- Existing days are never overwritten; it is safe to run again.

```sh
VERIFY_ONLY=1 bun run backfill.ts                       # only the check, writes nothing
PROTOCOL_HISTORY_DIR=/tmp/protocol-data bun run backfill.ts                   # everything
PROTOCOL_HISTORY_DIR=/tmp/protocol-data FROM=2026-09-12 bun run backfill.ts   # from one day on
```

