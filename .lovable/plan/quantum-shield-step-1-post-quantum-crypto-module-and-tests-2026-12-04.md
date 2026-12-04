# Quantum Shield — Step 1: post-quantum crypto module and tests

## Goal
Add a standalone, fully tested building block for the one-time hybrid handshake (ML-KEM-768 + Curve25519). Nothing in the app changes yet: no new sends, fees, UI or stored keys. Steps 2–4 (wire format, storage/encryption wiring, UI) follow later.

## What gets built
1. Add the audited pure-TypeScript library `@noble/post-quantum` (ML-KEM-768, FIPS 203) and `@noble/hashes` (HKDF-SHA256). The project currently uses only `tweetnacl`.
2. New module `src/lib/cryptPqc.ts`:
   - `generatePqcKeyPair()` → 1,184-byte public key, secret key.
   - `encapsulate(publicKey)` → 1,088-byte ciphertext + 32-byte secret.
   - `decapsulate(ciphertext, secretKey)` → 32-byte secret.
   - `deriveHybridRootKey({ classicalSecret, pqSecret, initiator, responder, transcript })` → 32-byte root key via HKDF-SHA256, salt/info bound to a version label `CRYPTPQ1`, both account names in a fixed (sorted) order, and a hash of the handshake public key + ciphertext so keys cannot be swapped between contacts or replayed.
   - Strict length/type validation on every input; any malformed input throws, never returns a weaker key. Secrets are zeroed after use where possible.
   - Pure functions only: no network, storage or chain calls.
3. Tests `src/test/cryptPqc.test.ts`:
   - Round trip: both sides derive the identical root key.
   - Different classical secret, different PQ secret, swapped accounts, or altered transcript each give a different key.
   - Tampered ciphertext does not produce the sender's secret (ML-KEM implicit rejection).
   - Wrong-length keys/ciphertexts are rejected.
   - Exact sizes match the standard (1,184 / 1,088 / 32).
   - A known-answer check against a fixed HKDF vector so the formula can't drift silently.
4. Record the decision in the root AGENTS.md: hybrid root key = HKDF-SHA256 over Curve25519 ∥ ML-KEM-768 secrets, domain-separated and transcript-bound; fallback to classical only for contacts without a completed handshake.

## Technical details
- Formula: `root = HKDF-SHA256(ikm = x25519_secret ∥ mlkem_secret, salt = SHA256("CRYPTPQ1" ∥ sortedAccounts), info = "CRYPTPQ1 root" ∥ SHA256(pqPublicKey ∥ pqCiphertext), L = 32)`.
- Size estimate kept for Step 2: public key ≈ 8 memo parts, ciphertext ≈ 8 parts at the current ~145-byte payload per part.
- Bundle impact: ML-KEM code is lazy-loaded only on Crypt when the handshake is used (dynamic import), so the rest of CHEESEHub doesn't grow.

## Risk note
No legal concerns: this is standard published encryption (NIST FIPS 203), not custody or hosting. Strong encryption is lawful to distribute from most jurisdictions; open-source crypto is generally exempt from export licensing, but users in a few countries face local restrictions on encryption use.
