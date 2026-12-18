# RAM/CHEESE Trader

A **self-hosted, non-custodial** RAM/CHEESE trader you start yourself on your own computer. It buys RAM from `ram.chz` with CHEESE every 72 hours or immediately after a confirmed profitable sale, sells RAM back when a lot clears the 1% profit hurdle, and splits trading profit above 5,000 CHEESE 50/50 between `eosio.null` and `xcheeseliqst` before buying again.

It signs only with a dedicated permission (default `ramtrader`) that is linked to exactly `cheeseburger::transfer`, `eosio::ramtransfer` and `ram.chz::claimvotes`. It refuses owner/active, a key that is on any other permission, and any extra or missing link. CHEESEHub does not host, run or hold anything for it.

## Running it (Stage 4)

```sh
cd scripts/ram-trader
bun install
bun run dry-run --account rambo.chz          # read-only: what it would do now
bun run init --account rambo.chz             # once: creates state.local/state.json
# put ONLY the ramtrader private key in key.local, then:
chmod 600 key.local                          # macOS/Linux
bun run live --account rambo.chz --once      # one cycle, then exit
bun run live --account rambo.chz             # one cycle now, then every hour; Ctrl+C to stop
```

`key.local` and `state.local/` are git-ignored. Instead of a key file you can set `RAM_TRADER_KEY` for the session. Back up `state.local/` — it is the only record of the RAM lots and their cost.

Each cycle, from fresh chain reads:

1. Settles any transaction an earlier run left unresolved. Nothing else happens until it is proven executed (and recorded) or proven unable to execute.
2. Checks the key and permission on chain.
   - If something below is about to be signed and the account has under 6,000 µs of CPU, it first rents CPU through CHEESEUp (see "CPU top-up").
3. Sells every profitable RAM lot, oldest first, each from a fresh read, with no limit on how many in one cycle. It stops when the oldest remaining lot is not yet profitable or when `ram.chz` is down to its 100 CHEESE floor (the last sale is then a partial one). A sale that does not go through pauses sales for 6 hours in that run.
4. Splits recorded trading profit held above 5,000 CHEESE. CHEESE you top up is never split. A failed or unresolved distribution blocks the buy until the distribution confirms and no split remains due.
5. When a buy is due (including immediately after a confirmed sale): claims `ram.chz` vote rewards first if eligible, reads again, then buys at the reserve tier, up to 100 CHEESE. At most one buy per cycle, even after multiple sales. The 72-hour timer starts from the confirmed buy. A buy that cannot happen is retried in 24 hours.

### Windows launcher

After the steps above have worked once, double-click `start-trader.bat` instead of typing the last command. It opens a window, runs `--live` for the account named at its top (`rambo.chz`; edit that line or pass another account), installs the locked dependencies if they are missing, and keeps the window open when the trader stops so the reason stays readable. It never creates a ledger or a key: without `state.local/state.json` or a key it explains what is missing and stops. Stop the trader with Ctrl+C and let it finish its step; closing the window with the X mid-transaction leaves the lock file behind, and the next start then asks you to check the pending transaction and delete the lock by hand.

### CPU top-up

With a small CPU stake the account can run short when WAX is busy. Before trading, the trader then sends **0.0100 CHEESE** to `cheesepowerz` with the trading account as the memo, which rents about a day of CPU for it. This is an ordinary CHEESE transfer, so `ramtrader` needs no extra link.

- **Only when needed:** CPU below 6,000 µs *and* a sale, profit split, vote claim or buy planned in this cycle. An idle trader never pays for CPU. 6,000 µs covers about three sales, a split, a claim and a buy: a sale used 1,255 µs, a buy 337 µs and a vote claim 250 µs in real transactions. When many lots sell in one cycle, CPU is checked again between sales.
- **At most one confirmed top-up every 6 hours**, counted from the ledger, so a restart cannot repeat it. One that did not go through is not retried for 6 hours in that run.
- **Same send rules as a trade:** ID saved first, sent once, recorded only when irreversible. The ledger records it as a running cost (count and CHEESE); it changes no RAM lot, cost basis or profit figure.
- **It needs a little CPU itself** (about 400 µs). If the account has none at all, the top-up is refused, the trader says so, and you power the account up by hand; nothing is lost.
- The cost comes out of the wallet, so it slightly lowers what is above 5,000 CHEESE; it is never added to a lot's cost.

How a transaction is sent:

- Signed locally with a 60-second expiry, after checking the live contract's action layout matches what the trader was built for.
- Its ID is saved to the ledger **before** it is sent. It is sent once, to one node, and never resent.
- It counts as done only when a history node supplies its actions and a chain node shows it in an irreversible block. It counts as failed only when its expiry is irreversible and every block it could have entered was read without it. Until one of those is proven, the trader keeps checking and signs nothing else — also after a restart.
- Amounts recorded are the chain's: CHEESE paid, bytes credited by the system's RAM purchase record, CHEESE received from `ram.chz`. A transaction that executed but cannot be read safely stops the trader for a person to check.

It stops (exit code 1) on: a wrong or shared key, wrong links, a damaged or missing ledger, a second copy running, RAM in the ledger that the account no longer holds, or an executed transaction it cannot read. Short chain outages only delay the next check.

### Dropped connections

Socket disconnects, timeouts, HTTP failures and interrupted/unreadable JSON during chain reads are reported without printing raw exceptions or request data. In continuous live mode, the trader waits **5 minutes**, then starts node selection after the failed node in the current HerdCheck-ordered list. If no node answers, it waits another 5 minutes. Each snapshot still comes from one node, and pending transactions are settled before any new signing. A broadcast is still attempted exactly once and is never retried. With `--once`, a delayed check is reported and the program exits; use the launcher or live mode without `--once` for automatic retries.

### First live check (still to do)

Run `bun run live --account rambo.chz --once` and check the buy transaction it prints on the explorer: 100 CHEESE from `rambo.chz` to `ram.chz`, RAM credited to `rambo.chz`, and the same bytes in the ledger (`bun run dry-run --account rambo.chz`).

Tested policy, local ledger and read-only dry run (Stages 1–3) are described below.

## Implemented rules

- CHEESE uses integer 0.0001 units and WAX uses integer 0.00000001 units; no floating-point token math.
- Equal-weight Bancor RAM buy estimates, with conservative spread, slippage and network-fee deductions.
- Normal buys have 72-hour spacing; confirmed sales make a replacement buy due immediately, after confirmed due profit distribution. Deferred buys retry after 24 hours without resetting the successful-buy timer.
- Vote rewards are claimed only when a buy is due. The live contract cooldown must be supplied when it exceeds 24 hours; after a claim, the caller must refresh reserves and plan again.
- Reserve tiers: 100 / 50 / 25 / 15 CHEESE at 300 / 200 / 150 / 115 WAX. Every quote also has to preserve the contract's 100 WAX floor and reserve buffer, so a tier can safely defer.
- FIFO tranche accounting with a 1% minimum profit hurdle and confirmed transaction IDs.
- Partial sales cap payout at `contract CHEESE balance - 100 CHEESE`, respect byte limits and preserve remaining cost basis. The cap uses the highest payout a sale could make, so the floor holds even when the contract pays more than the cautious estimate.
- Recorded trading profit held above 5,000 CHEESE splits 50/50 between `eosio.null` and `xcheeseliqst`; an odd base unit goes to `eosio.null`. CHEESE above 5,000 that the ledger did not earn (a top-up) is never distributed.

All prices and payouts are estimates until a transaction is confirmed. The on-chain contract is authoritative and may reject a quote if prices or reserves move.

## Local ledger (Stage 2)

`state.ts` is the ledger and `stateStore.ts` stores it on disk (default `state.local/state.json`, which git ignores).

- **What it records:** open RAM tranches oldest-first (confirmed bytes, remaining CHEESE cost basis, buy transaction ID and block time), the last successful buy, the next buy check, lifetime CHEESE bought/sold, lifetime CHEESE sent to `eosio.null` and `xcheeseliqst`, and CPU top-ups (count, CHEESE paid, time of the last one).
- **Format version 2:** a ledger written before CPU top-ups existed (version 1) is still read, after passing its own checksum, and is saved as version 2 from then on. An older copy of the trader refuses a version 2 file.
- **Confirmed transactions only:** the ledger changes through receipts for transactions that are already irreversible. Amounts come from the receipt, never from a quote. A transaction ID can be recorded once.
- **Timers:** a confirmed buy sets the next check to its block time + 72 hours. A deferral sets it to now + 24 hours and leaves the last successful buy alone. A confirmed sale sets the next check to its block time, bypassing the prior buy cooldown; this eligibility survives restarts in the existing ledger format.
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

## Limits of the key restriction

Action links limit *which* actions the key can sign, not their amounts or recipients: a stolen `ramtrader` key could still transfer the account's CHEESE anywhere or send its RAM to `ram.chz`. The 0.0100 CHEESE top-up size and its 6-hour gap are rules of this program, not limits on chain. Keep only the working balance on the trading account, and the key file on a machine only you use. To revoke: `unlinkauth` the three links and `deleteauth` `ramtrader` from Waxblock with the active key.

This software is not hosted or operated by CHEESEHub. Automated trading can lose funds through price movement, contract faults, stale quotes or operational errors; start with dry runs and small dedicated balances.
