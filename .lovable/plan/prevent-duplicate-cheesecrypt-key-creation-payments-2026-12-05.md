# Prevent duplicate CHEESECrypt key-creation payments

## What users see
- Opening key creation automatically checks for a finalized 500 CHEESE payment by this account within the existing two-hour recovery window.
- A verified payment moves straight into the existing free key-locking step, showing its transaction ID; no second payment is requested.
- Clicking Pay performs the same check again immediately before Anchor opens. If the check cannot be completed, payment stays disabled with a clear Retry option rather than risking a duplicate charge.
- Manual transaction-ID recovery remains available as a fallback.

## Implementation
- Extend `src/lib/cryptKeySetupRecovery.ts` with a bounded recent-payment search over the account's `crypt.cheese::payfee` history. Verify each candidate through the existing full-transaction checks: authorized payer, exact 500 CHEESE amount, exact 400/100 distribution legs, matching memos, recent timestamp, and irreversible block.
- Use the existing CHEESECrypt history transport and endpoint ordering. Return a transaction ID only after full verification; treat unavailable or incomplete lookup results as unknown, never as proof that no payment exists.
- Add setup state in `src/pages/CheeseCrypt.tsx` for checking, verified payment, and lookup failure. Share one guarded recovery path between automatic and manual recovery so key generation and wallet sealing cannot run twice.
- Keep all existing payment, sealed-checkpoint, privacy, and wallet-signing behavior unchanged.

## Verification
- Unit-test recent-payment discovery, exact-shape rejection, bounded candidate checks, endpoint failure, and selection of the newest valid payment.
- Component-test automatic recovery without another payment, the final pre-payment guard, fail-closed lookup errors, and ordinary first-time creation.
- Run the focused test files and inspect the preview build log; exercise the setup UI with mocked chain responses.
