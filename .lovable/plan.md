# Rebuild past Protocol Reserves history (12 Sep 2026 onward)

## Goal

Fill the Reserves History chart in the admin tab with the days before the daily recorder started, back to 12 September 2026, the first day CHEESEAnal saved liquidity snapshots. Rebuilt days are clearly marked as rebuilt, never mixed up with days recorded live.

## What was checked

- CHEESEAnal's saved history has 182 half-day snapshots from 12 Sep 2026 (HOLE from 19 Sep). Each one lists, per pool, the protocol accounts' CHEESE and paired-token amounts: Alcor, Taco and Defibox, about 20 protocol positions per snapshot.
- History nodes return past staked WAX, RAM size and token balances for these accounts.
- History nodes disagree with each other: asked for liquidcheese's last WAX balance change before 15 Sep, one node answered 13 Sep and another 14 Sep. One node alone cannot be trusted.
- How far back each node's records go also differs (one from Oct 2025, others from Feb and Aug 2026).

## What gets rebuilt, and how exact it is

| Part | Source | Exactness |
| --- | --- | --- |
| CHEESE and HOLE liquidity positions | CHEESEAnal snapshots | As recorded at the time |
| Staked WAX, unstaking WAX, RAM size | Chain history, all nodes compared | Exact when nodes agree |
| Liquid WAX, CHEESE and other tokens | Chain history, all nodes compared | Exact when nodes agree |
| Nulled CHEESE | Chain history of eosio.null | Exact when nodes agree |
| Prices (tokens, WAX/USD, RAM) | Existing daily price history files | Daily close, not the exact moment |
| Liquidity positions outside CHEESE/HOLE pools | Not available | Left out, day flagged |

## Steps

1. Verify first, before writing anything
   - Confirm the first date the daily token price files cover; where a token has no saved price for a day, derive it from the CHEESEAnal pool prices or leave it unknown (never zero, never today's price).
   - Rebuild today from history only and compare it with a live reading. Any account or part that differs is reported, and that part is treated as unreliable for the whole run.
2. Backfill script `scripts/protocol-history/backfill.ts`
   - Inputs: `FROM`, `TO` (defaults 2026-09-12 to the day before the first live-recorded day).
   - For each day, use the moment CHEESEAnal's midnight snapshot was taken as the "as of" time, so balances and positions line up.
   - Balances, stakes and RAM: ask every history node for the last change before that moment, keep the newest answer, and ignore nodes whose records do not reach back far enough. If no node can answer, that part is flagged missing for the day.
   - Positions: take the protocol accounts' rows from the CHEESE snapshot plus HOLE pools not already counted (the CHEESE/HOLE pool appears in both and is counted once).
   - Writes the same day-file shape the daily recorder uses (amounts and prices only, no totals), plus two new fields: a "rebuilt" marker and a list of missing parts.
   - Never overwrites a day that already exists. Safe to stop and rerun.
3. Manual job `.github/workflows/protocol-history-backfill.yml`
   - Run by hand only, with from/to dates. Commits to the same public data branch. Shares the daily recorder's lock so they cannot collide.
4. Admin chart
   - Rebuilt days drawn as a dashed/shaded stretch with a "Rebuilt from chain history" note; days with missing parts say what is missing in the tooltip.
   - A day with a missing part is excluded from the combined line rather than drawn low.
5. Tests and docs
   - Tests for: newest-answer-wins across nodes, a node with too-short history being ignored, the shared CHEESE/HOLE pool counted once, missing parts flagged not zeroed, live days never overwritten, no totals in the written file.
   - Update the recorder README (it currently says earlier days cannot be rebuilt) and the rules/memory notes.

## Limits to accept

- Starts at 12 Sep 2026; earlier liquidity positions were never saved anywhere.
- Rebuilt days are a reconstruction: uncollected pool fees, voting rewards and positions outside CHEESE/HOLE pools are not included.
- Same public-data rule as chosen before: only raw amounts and prices are published, the sums stay in the admin tab.

## Technical details

- Hyperion reads: `get_deltas` on `<token>::accounts` (scope = account), `eosio::delband`, `eosio::userres` (`ram_bytes`), `eosio::refunds`, with `before=<as-of>`; hosts from `resolveEndpoints()`; newest by `block_num` across hosts; token contracts from `ALWAYS_READ` plus those in the latest live snapshot.
- Reuse `StoredSnapshot` (`v: 1`) with optional `src: 'backfill'` and `gaps: string[]`; `historyPoint` passes them through; `isCompleteSnapshot` unchanged for live days.
- Pure reconstruction logic goes in `src/lib/protocolReservesBackfill.ts` (relative imports only, so the Bun script can share it); network code stays in the script.
- LP rows map to `StoredPosition { venue, a: CHEESE qty, b: paired qty }` using the pool's `contract`/`symbol`; per-pair rows are already summed per account in the snapshots.
- Prices: `token-price-data` day files, `cheese-usd-history.json`, `wax-usd-history.json`, `ram-price-data`; fallback from snapshot `priceInPaired`/`priceUsd`.
