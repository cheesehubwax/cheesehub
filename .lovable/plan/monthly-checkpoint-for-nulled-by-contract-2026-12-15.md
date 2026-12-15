# Monthly checkpoint for "Nulled by contract"

## Goal

Opening the Null Breakdown by Contract table should stop re-reading every contract's whole history. A verified checkpoint is recorded once a month; the site then reads only recent activity and adds it to the checkpoint.

## What you will notice

- The table opens faster and keeps working when public history servers drop old records.
- Lifetime totals, the 24h / 7d / 30d columns and the averages show the same figures as today.
- If the checkpoint cannot be loaded or fails its checks, the table falls back to today's full read, so it never shows a wrong or empty figure because of the new file.
- The "figures may be incomplete" marker keeps working as it does now.

## How it works

```text
Monthly job (1st of month, UTC)          Site, when the table opens
--------------------------------         ----------------------------------
read last checkpoint                     load checkpoint file
read that month's nulls (all servers)    read nulls since the earlier of:
verify the read is complete                - the checkpoint date
add month to each contract's total         - 30 days ago
save new checkpoint                      lifetime = checkpoint + newer nulls
                                         24h/7d/30d = from the recent read
```

The site never asks for more than about two months of history, however old the contracts get.

## Steps

1. Checkpoint builder (new script, same pattern as the Protocol Reserves logger)
   - First run builds the baseline from full history up to the start of the current UTC month.
   - Later runs add only the month between the previous checkpoint and the new one.
   - Records, per contract: total nulled up to the checkpoint, the first-ever null date, and a per-month list of what was added (so any month can be audited later).
   - The direct CHEESECrypt fee legs paid by users are stored as one combined figure only; no user account names go into the file.

2. Safety rules in the builder (nothing is written unless all pass)
   - Every history server queried must answer and return its full page set; a thin or cut-off read writes nothing and the next scheduled attempt retries.
   - Two back-to-back reads must agree.
   - Totals may only stay the same or grow; a lower figure is rejected.
   - Completeness cross-check: the sum of all nulls found is compared with the CHEESE actually held by eosio.null on chain. A mismatch stops the run and reports the gap. (First step of the build is to confirm this comparison holds on real data; if it does not, it is reported to you and left out rather than weakened.)
   - A manual "full rebuild" option rescans from the start and reports any difference from the stored checkpoint without silently replacing it.

3. Monthly schedule
   - Runs on the 1st of each month, a few hours after midnight UTC so the month's blocks are final and indexed, with several retry times that day and the following days (the shared scheduler often drops runs). Extra runs do nothing once the month is recorded.
   - Can also be started by hand.
   - Saves to its own data-only branch, like the reserves and liquidity snapshots.

4. Site change
   - The breakdown loads the checkpoint, validates it (version, dates, non-negative totals, every expected contract present), then reads only recent nulls.
   - cheeseburner and cheesepowerz keep using their own on-chain counters for lifetime totals, as now.
   - First-ever dates come from the checkpoint, so the extra "earliest record" lookups go away; the browser's saved copy stays as a fallback.
   - If a checkpoint is older than expected (missed months), the site simply reads further back to it; nothing breaks.

5. Tests
   - Checkpoint + recent nulls equals a full read on the same sample data.
   - A null exactly on the checkpoint second is counted once, never twice or zero times.
   - Rolling windows are correct when the 30-day window starts before the checkpoint and when it starts after.
   - Invalid or missing checkpoint falls back to the full read.
   - Builder refuses thin reads, disagreeing reads and decreasing totals.

6. Admin guide entry describing the new monthly job, next to the existing snapshot jobs.

## Technical details

- New: `scripts/null-breakdown/` (`checkpoint.ts`, `io.ts`), `.github/workflows/null-breakdown-checkpoint.yml`, data branch `null-breakdown-data` with `data/checkpoint.json`, read through `raw.githubusercontent.com` like `protocolReservesHistory.ts`.
- Shared pure logic (contract list, memo attribution via `isCryptNullMemo`, timestamp normalisation, bucketing, merge) is extracted so the script and `src/lib/cheeseNullBreakdown.ts` use one implementation.
- Boundary: checkpoint is a UTC instant; baseline counts actions with timestamp `< cutoff`, the live read counts `>= cutoff`. Queries use Hyperion `after=` with a small overlap margin and filter client-side, de-duplicated by `global_sequence`, so provider differences in boundary inclusivity cannot double-count or drop a record.
- Live read start = `min(checkpoint, now - 30d)`; queries stay per-contract plus the broad sweep for direct Crypt legs, as today, via `fetchActionsUnion`.
- File shape: `{ version, cutoff, builtAt, contracts: { [account]: { total, firstSeen } }, months: [{ from, to, added: {...} }] }`; amounts stored as integer base units (CHEESE precision) to avoid float drift across months.
- `useNullBreakdown` keeps its 5-minute stale time and on-open fetch; checkpoint fetch cached for the session.
- AGENTS.md gets one rule recording the checkpoint contract (immutable baseline, monotonic totals, full-read fallback).

## Notes

- No legal or liability concerns: the file holds only public, aggregated on-chain totals for protocol contracts; no user accounts, keys or message data.
- Nothing in CHEESECrypt changes.
