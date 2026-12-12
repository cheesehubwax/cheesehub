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
History starts on the first recorded day; earlier days cannot be rebuilt.
