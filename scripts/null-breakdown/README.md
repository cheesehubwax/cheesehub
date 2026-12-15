# Null breakdown checkpoint

Monthly checkpoint for the "Nulled by contract" table (home page stats banner).

Chain history is immutable, so each contract's total nulled CHEESE up to the
start of a UTC month is recorded once in `data/checkpoint.json` on the
`null-breakdown-data` branch. The site (`src/lib/cheeseNullBreakdown.ts`) adds
only what happened after that cutoff and reads at most the last ~2 months of
history. If the file is missing or fails validation, the site reads the full
history instead.

Run by `.github/workflows/null-breakdown-checkpoint.yml`. Runs are no-ops once
the current month is recorded.

## What is stored

- Per table row: total base units (4 decimals) before the cutoff and the first
  null's time.
- Per UTC month: units added per row, units from all senders, execution count.
- An audit block: eosio.null's on-chain CHEESE balance, what the indexers
  hold, and the difference.

Only aggregates of public transfers. Direct CHEESECrypt fee legs paid by users
are one combined figure; no user account appears in the file.

## Rules (nothing is written unless all hold)

1. Every history host listed in `checkpoint.ts` completes its read, returns as
   many rows as it says exist, and has indexed past the cutoff.
2. Two back-to-back reads agree on the span being recorded.
3. Indexed nulls never exceed eosio.null's balance (that would mean double
   counting), nor a contract's own on-chain counter.
4. The unindexed remainder (balance − indexed) never grows. It is old history
   the indexers lost (28.2921 CHEESE from Dec 2025–Feb 2026 at the first
   build). Growth means this month's read is missing a record, so the run
   stops and a later one retries.
5. Totals only grow; a damaged stored file is never overwritten.

Identical transfers inside one transaction are stored by Hyperion as a single
record with several receipts. Each record is expanded into its executions
(`explodeExecutions`), otherwise batched cheesepowerz nulls are undercounted.

## Manual options (workflow_dispatch)

- `full_rebuild=1`: re-reads everything up to the stored cutoff and prints any
  difference. Writes nothing; the run fails when they differ.
- `accept_gap=1`: allows rule 4 to be broken once. Use only after confirming
  that every indexer permanently lacks a record.

## Local run

```
NULL_BREAKDOWN_DIR=/tmp/null-data bun run checkpoint.ts
```
