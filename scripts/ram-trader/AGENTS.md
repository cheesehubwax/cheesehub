# RAM trader rules

- Keep this runner isolated, manually started and self-hosted; never add signing to the frontend or custody/automation hosted by CHEESEHub.
- Use integer CHEESE/WAX base units for every amount and rate. Chain-confirmed receipts override estimates; never persist a quote as an execution result.
- Preserve the 72-hour successful-buy interval, 24-hour deferred retry, reserve tiers and independent post-quote floor checks. Claim vote rewards only on an eligible buy cycle, then refresh all inputs before planning again.
- Sales are FIFO and must clear the configured profit hurdle after fees. Partial sales preserve remaining bytes and cost basis and never reduce the contract below the policy's 100 CHEESE floor.
- Distribute only the wallet excess above 5,000 CHEESE: half to eosio.null and half to xcheeseliqst, with an odd base unit going to eosio.null.
- The ledger (`state.ts` pure, `stateStore.ts` disk) changes only through reducers fed irreversible receipts, validates its balance identities on every change, and fails closed on any unreadable file; never auto-create, auto-repair, restore the backup or take over a lock, because each could silently forget inventory or double-act.
- Save a pending marker before any broadcast and resolve it (own receipt, or expiry proven irreversible) before anything else; cost basis for partial sales comes only from `costBasisForBytes` so plans and ledger agree.
- Stages 1–2 have no network or signing. Later signing stages require a dedicated action-linked permission (never owner/active), confirmed transaction IDs and no retry after an ambiguous broadcast.
