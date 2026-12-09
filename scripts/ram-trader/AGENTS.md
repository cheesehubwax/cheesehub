# RAM trader rules

- Keep this runner isolated, manually started and self-hosted; never add signing to the frontend or custody/automation hosted by CHEESEHub.
- Use integer CHEESE/WAX base units for every amount and rate. Chain-confirmed receipts override estimates; never persist a quote as an execution result.
- Preserve the 72-hour successful-buy interval, 24-hour deferred retry, reserve tiers and independent post-quote floor checks. Claim vote rewards only on an eligible buy cycle, then refresh all inputs before planning again.
- Sales are FIFO and must clear the configured profit hurdle after fees. Partial sales preserve remaining bytes and cost basis and never reduce the contract below the policy's 100 CHEESE floor.
- Distribute only the wallet excess above 5,000 CHEESE: half to eosio.null and half to xcheeseliqst, with an odd base unit going to eosio.null.
- Stage 1 is pure policy only. Later signing stages require a dedicated action-linked permission (never owner/active), confirmed transaction IDs and no retry after an ambiguous broadcast.
