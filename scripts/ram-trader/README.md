# RAM/CHEESE Trader — Stages 1–3

Tested policy, local ledger and a read-only dry run for a future **self-hosted, non-custodial** RAM/CHEESE companion. Nothing here has wallet keys, a scheduler or signing code, and it cannot place a trade. The dry run only reads public chain data.

## Implemented rules

- CHEESE uses integer 0.0001 units and WAX uses integer 0.00000001 units; no floating-point token math.
- Equal-weight Bancor RAM buy estimates, with conservative spread, slippage and network-fee deductions.
- 72-hour spacing after successful buys. Deferred buys retry after 24 hours without resetting the successful-buy timer.
- Vote rewards are claimed only when a buy is due. The live contract cooldown must be supplied when it exceeds 24 hours; after a claim, the caller must refresh reserves and plan again.
- Reserve tiers: 100 / 50 / 25 / 15 CHEESE at 300 / 200 / 150 / 115 WAX. Every quote also has to preserve the contract's 100 WAX floor and reserve buffer, so a tier can safely defer.
- FIFO tranche accounting with a 1% minimum profit hurdle and confirmed transaction IDs.
- Partial sales cap payout at `contract CHEESE balance - 100 CHEESE`, respect byte limits and preserve remaining cost basis. The cap uses the highest payout a sale could make, so the floor holds even when the contract pays more than the cautious estimate.
- Recorded trading profit held above 5,000 CHEESE splits 50/50 between `eosio.null` and `xcheeseliqst`; an odd base unit goes to `eosio.null`. CHEESE above 5,000 that the ledger did not earn (a top-up) is never distributed.

All prices and payouts are estimates until a transaction is confirmed. The on-chain contract is authoritative and may reject a quote if prices or reserves move.

## Local ledger (Stage 2)

`state.ts` is the ledger and `stateStore.ts` stores it on disk (default `state.local/state.json`, which git ignores).

- **What it records:** open RAM tranches oldest-first (confirmed bytes, remaining CHEESE cost basis, buy transaction ID and block time), the last successful buy, the next buy check, lifetime CHEESE bought/sold, and lifetime CHEESE sent to `eosio.null` and `xcheeseliqst`.
- **Confirmed transactions only:** the ledger changes through receipts for transactions that are already irreversible. Amounts come from the receipt, never from a quote. A transaction ID can be recorded once.
- **Timers:** a confirmed buy sets the next check to its block time + 72 hours. A deferral sets it to now + 24 hours and leaves the last successful buy alone. Sales never move either timer.
- **Sales:** confirmed bytes are released oldest-first; a partial sale keeps the remaining bytes and cost basis on the same tranche.
- **Pending marker:** saved before any broadcast. While it exists nothing else may be recorded or signed. It clears when its own confirmed receipt is applied, or once the transaction's expiry is irreversible and it is proven absent from the chain. It is never retried automatically.
- **Safe files:** saves go to a synced temporary file, then an atomic rename, then a read-back. The previous version is kept as `state.json.bak`. Amounts are whole-number strings and the file carries a checksum.
- **Fail closed:** a missing, damaged, hand-edited, unbalanced, wrong-account or unknown-version ledger stops the program and is left untouched. A ledger is created only by an explicit first-time `initState`, never implicitly, and never over an existing file or backup.
- **One runner:** `state.json.lock` refuses a second copy. A lock left behind by a crash is not taken over; check the pending marker, then delete the lock by hand.

If the ledger is lost or damaged, do not start a fresh one while the account holds RAM: restore `state.json.bak` and compare it with the account's on-chain history first. The backup is one save behind. The checksum detects accidents, not deliberate tampering by someone with access to the machine.

## Dry run (Stage 3)

```sh
bun install
bun run dry-run --account <wax account>
```

Prints what the trader would do right now for that account: sell, split profit, claim vote rewards, buy, or wait — with the amounts and the reason. It holds no keys, sends nothing, takes no lock and writes no file. Add `--json` for the full report, or `--state <file>` for a ledger elsewhere. Without a ledger it shows a first-run view and creates nothing.

- **One moment, one node:** every figure comes from a single WAX node, with the head block checked before and after. A node on another chain, more than two minutes behind, or a read that spans more than 30 seconds is refused and the next node is tried.
- **Live contract settings:** fees, limits, on/off switches and the vote-claim cooldown are read from `ram.chz`. The trader only tightens them (buys stay at or below 100 CHEESE, the CHEESE floor at or above 100).
- **Rate:** the same one `ram.chz` uses — the Alcor pool's WAX reserve divided by its CHEESE reserve. If it drifts beyond the contract's allowed distance from its reference rate, every decision stops.
- **Nothing is guessed:** a missing or malformed field stops the run instead of counting as zero.
- **Stops:** an unresolved pending transaction in the ledger stops every decision. RAM in the ledger that the account cannot transfer is flagged.
- **Clock:** decisions use the chain's head block time, not this computer's clock.

### Checked against real transactions

- Buys: `WAX spent = CHEESE × rate × (1 − buy spread)`, matched on 8 confirmed buys. The trader counts the full `CHEESE × rate` against the reserve and quotes bytes after the slippage allowance, so it never understates WAX used or overstates RAM received.
- Sales: 2 confirmed sales paid `sellram proceeds ÷ rate × (1 − haircut)`; the configured 0.5% sell spread was not deducted. The profit hurdle still uses the cautious figure (haircut and spread), so a sale planned at +1% really earns about +1.5% today. The pool-floor cap uses the higher figure.

### Not verifiable from here

The contract source is not public. `pool_buffer_bps` (3%) may make the contract refuse a sale that takes its CHEESE pool right down to the floor; such a refusal costs nothing but has to be confirmed with a real sale in Stage 4. The contract also claims vote rewards by itself (`auto_claim_enabled`), which may make the trader's own claim unnecessary.

## Test

```sh
bun install
bun test
bun run typecheck
```

## Later stage

**Stage 4:** manually started runner using a dedicated action-linked permission, never owner/active keys. No automatic retries after an ambiguous broadcast.

This software is not hosted or operated by CHEESEHub. Automated trading can lose funds through price movement, contract faults, stale quotes or operational errors; start with dry runs and small dedicated balances.
