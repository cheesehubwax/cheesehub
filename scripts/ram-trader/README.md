# RAM/CHEESE Trader — Stage 1

Pure, tested policy for a future **self-hosted, non-custodial** RAM/CHEESE companion. This stage has no chain connection, wallet keys, scheduler or signing code and cannot place a trade.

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

## Test

```sh
bun test
bun run typecheck
```

## Later stages

1. **Stage 2:** atomic local state, written only from confirmed transactions.
2. **Stage 3:** read-only live inspection and `--dry-run` decisions.
3. **Stage 4:** manually started runner using a dedicated action-linked permission, never owner/active keys. No automatic retries after an ambiguous broadcast.

This software is not hosted or operated by CHEESEHub. Automated trading can lose funds through price movement, contract faults, stale quotes or operational errors; start with dry runs and small dedicated balances.
