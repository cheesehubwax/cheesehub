# Quantum Shield daily key ratchet (forward secrecy for direct chats)

## Goal
Make each Quantum Shield direct chat use a new message key every UTC day, and permanently delete keys older than 7 days. Someone who steals an unlocked device later can't decrypt older chain messages. You still see your own old messages through a wallet-locked copy kept on this device only.

## What users see
- Nothing changes when sending. Memos stay the same padded CRYPT2 size and shape, and the fee is the same.
- Messages older than 7 days still show normally on the device that read them, from its sealed local copy.
- On a new device, or after clearing the browser, Quantum Shield messages older than 7 days show "🔒 Expired — key deleted for forward secrecy". Classical chats, rooms and groups don't change.
- Privacy menu → Quantum Shield: a one-line note ("Keys roll daily; older than 7 days are deleted") and a "Delete local copies" button.
- The About page gets one concise line under Quantum Shield.

## How it works
```text
root (from handshake) ──HKDF──> chain key day 0 ──> day 1 ──> day 2 ... (one-way)
                                     │                 │
                                 msg key d0        msg key d1
Kept: chain key at (today − 7) and msg keys for days in the window.
Deleted: root and every earlier chain or msg key.
```
- The day number is the UTC day counted from the session's accept time. Senders use today's key from the device clock. Receivers pick the day from the transaction's block time and also try the day before and after, which covers clock skew and the midnight boundary.
- Sessions advance (and old keys are deleted) on unlock and once an hour while the app is open. The updated state is resealed into the locked key data.
- Existing experimental sessions migrate on first unlock. The current static key keeps reading messages sent before migration only until those messages are copied locally, then it is deleted.

## Sealed local copy
- When a Quantum Shield message decrypts, its plaintext is stored in IndexedDB per account. It is sealed under a key derived from the active messaging secret, using the same sealing as Quantum Shield state, so it can only be read once the account is unlocked with Anchor.
- It is keyed by transaction id plus part, holds at most 5,000 messages per account, and evicts the oldest first.
- Plaintext is never stored unsealed, and only Quantum Shield direct messages are copied.
- Panic lock drops it from memory; the stored copy stays sealed. "Delete local copies" erases it.

## Trade-offs to know
- Restoring an older key backup brings back the chain key that backup held. Backups taken after this change hold only the advanced chain, never the root.
- A message that reaches the chain more than 7 days late can't be decrypted. On a blockchain this is practically never the case.
- This protects past messages, not future ones: an attacker holding today's chain key can read forward until the next re-handshake. Recovery after a compromise (a DH ratchet) is out of scope.
- Legal: storing message copies locally makes the device itself sensitive. This is not hosting; nothing leaves the device.

## Technical details
- `src/lib/cryptPqcRatchet.ts` (new, pure functions):
  - `chainStart(root)` = HKDF(root, "CRYPTPQ2 chain")
  - `advance(ck)` = HKDF(ck, "CRYPTPQ2 next")
  - `msgKey(ck)` = HKDF(ck, "CRYPTPQ2 msg")
  - `dayIndex(at, t)`, `rollForward(state, today)` with wiping of replaced keys
- `PqcSession`: replace `root` with `{ v: 2, floorDay, chain }`, where `chain` is the chain key at `floorDay`. `validSession` accepts v1 (root) for migration only. `mergeSessions` on the same hid keeps the higher `floorDay`.
- `cryptPqcRegistry.ts`: per id, keep a map of day → msg key for the window. `hybridSendKey(theirPub, mySecret, nowMs)` and `hybridRecvKeys(theirPub, mySecret, blockMs)` return the keys for the day before, the day itself and the day after. Legacy v1 keys are kept separately until migration completes.
- `cheeseCrypt.ts`: pass send time and block time through `encryptDirectMemo` / `decryptMemo` callers. The wire format is unchanged.
- `src/lib/cryptPqcArchive.ts` (new): the sealed IndexedDB copy, with get, put, bounded eviction and wipe. The message pipeline consults it before trial decryption.
- `useCryptQuantum.ts`: roll forward on unlock and every hour, then reseal via the existing locked-backup save path.
- UI: a placeholder row state in the message list, the privacy-menu note and button, and the About line.
- Tests:
  - known-answer vectors for the chain
  - window and boundary days
  - deleted days fail to decrypt
  - merge keeps the advanced state
  - v1 migration
  - archive seal, round-trip and bound
  - a direct-chat round-trip across a simulated day change
- Update `src/lib/AGENTS.md` (ratchet rule), `roadmap.md`, and memory for the 7-day retention and sealed copy choice.
