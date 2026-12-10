# RAM/CHEESE Trader — Stages 1–2

Tested policy and local ledger for a future **self-hosted, non-custodial** RAM/CHEESE companion. Nothing here has a chain connection, wallet keys, scheduler or signing code, and it cannot place a trade.

## Implemented rules

- CHEESE uses integer 0.0001 units and WAX uses integer 0.00000001 units; no floating-point token math.
- Equal-weight Bancor RAM buy estimates, with conservative spread, slippage and network-fee deductions.
- 72-hour spacing after successful buys. Deferred buys retry after 24 hours without resetting the successful-buy timer.
- Vote rewards are claimed only when a buy is due. The live contract cooldown must be supplied when it exceeds 24 hours; after a claim, the caller must refresh reserves and plan again.
- Reserve tiers: 100 / 50 / 25 / 15 CHEESE at 300 / 200 / 150 / 115 WAX. Every quote also has to preserve the contract's 100 WAX floor and reserve buffer, so a tier can safely defer.
- FIFO tranche accounting with a 1% minimum profit hurdle and confirmed transaction IDs.
- Partial sales cap payout at `contract CHEESE balance - 100 CHEESE`, respect byte limits and preserve remaining cost basis.
- Wallet balances above 5,000 CHEESE split 50/50 between `eosio.null` and `xcheeseliqst`; an odd base unit goes to `eosio.null`.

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

## Test

```sh
bun install
bun test
bun run typecheck
```

## Later stages

1. **Stage 3:** read-only live inspection and `--dry-run` decisions.
2. **Stage 4:** manually started runner using a dedicated action-linked permission, never owner/active keys. No automatic retries after an ambiguous broadcast.

This software is not hosted or operated by CHEESEHub. Automated trading can lose funds through price movement, contract faults, stale quotes or operational errors; start with dry runs and small dedicated balances.
