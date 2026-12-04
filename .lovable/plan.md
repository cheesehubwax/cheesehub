# Quantum Shield: steps 2–4 plus the existing-user upgrade prompt

Step 1 (the post-quantum building block, `src/lib/cryptPqc.ts` with tests) is done. This plan covers everything left, including the reseal prompt for people who made their key before the upgrade.

## What users will experience

**New users (key made after the upgrade)**
- Key setup works as today (500 CHEESE, two Anchor signatures). The quantum key is made in the same step and sealed into the same locked file. Nothing extra to do.

**Existing users (key made before the upgrade)**
- They don't pay again or register again, and their WAX identity and chats stay the same.
- After unlocking, a slim, non-blocking banner shows: "⚛️ Quantum Shield: reseal your key with Anchor to finish the upgrade." with `Upgrade now` and `Later` buttons. `Later` hides it for this device for 7 days.
- Menu → Privacy shows a status line: "Post-quantum key: not sealed — Seal key with Anchor" (or "Sealed").
- If a contact starts a quantum handshake first, the chat shows: "This contact wants to turn on Quantum Shield. Reseal your key to accept." Normal messaging keeps working in the meantime.
- Reseal flow: a short dialog explains it is free and puts nothing on-chain → `Seal with Anchor` → the same fixed, never-broadcast signatures used today → the updated locked file is saved, with an optional `Download updated backup`. A toast confirms it and the banner goes away for good.
- Old backup files still open; opening one just shows the prompt again.

**Turning Quantum Shield on with a contact**
- When both people have a sealed quantum key, the chat header shows `⚛️ Turn on Quantum Shield`. It sends a one-time handshake (about 8 message parts each way, normal per-part fees and nothing extra), shown before sending.
- Once both sides finish, the header shows a ⚛️ badge, and every later message uses the combined key at no added cost per message.
- If either side lacks the quantum key, or the handshake didn't finish, chats stay on today's encryption. Nothing breaks.

## Build steps

1. **Locked-file format v3**: optional sealed quantum key next to the classical key, under the same Anchor-derived seal. v2 files still open read-only, and the upgrade rewrites them as v3. New setup writes v3. Mobile setup checkpoints carry the quantum key sealed and never in plain form.
2. **Reseal flow and prompts**: upgrade detection, banner, Privacy status line, handshake-triggered notice, reseal dialog, backup refresh (only a verified matching backup is overwritten, otherwise it downloads, as today).
3. **Publish the quantum public key**: a new key-file/profile field `pq` (1184 bytes), so contacts know you can do Quantum Shield. Older clients ignore it.
4. **Handshake wire format**: a CG2-style authenticated multi-part control in padded `CRYPT2:` memos (looks like ordinary traffic). Init carries the ML-KEM ciphertext plus a transcript hash, and the reply confirms it. It is bound to both accounts, both classical keys and both quantum keys, plus a handshake id. Duplicates, replays and partial batches are rejected, and both people starting at once is settled by the lower transaction id.
5. **Hybrid sending**: per contact, after a completed handshake, message keys come from `deriveHybridRootKey`. Hybrid state is stored only inside the locked file. A key rotation resets Quantum Shield, so a new handshake is needed.
6. **UI**: header ⚛️ badge and start button, handshake progress, fee preview, About section in the existing concise style.
7. **Tests**: v2→v3 migration, reseal keeps the classical key byte-for-byte, prompt and dismiss logic, handshake encode/decode, tamper, replay, both starting at once, partial batches, and fallback to classical.

## Out of scope for this round
- Shared room keys and private groups stay classical. A later round can seal room keys through the hybrid channel.
- No contract change.

## Risks to flag
- The design hasn't been reviewed by an outside cryptographer. I recommend a review before calling it production-ready.
- Messages already on-chain under classical-only keys stay "harvest now, decrypt later" exposed. The upgrade protects future messages only, and the About copy will say so plainly.
- No legal grey area: everything stays client-side, with no custody and no relay.

## Technical details
- Files: `src/lib/cryptPqc.ts` (exists), new `src/lib/cryptPqcHandshake.ts`, `src/lib/cryptPqcState.ts`; changes to the key-file seal/open module, `cryptKeySetupRecovery.ts`, `CheeseCrypt.tsx`, `CryptChatHeader.tsx`, `CryptPrivacyDialog.tsx`, `CryptAbout.tsx`; new `CryptQuantumUpgrade.tsx`.
- Storage writes go through `cryptStorage` (quota-safe). Plaintext quantum secrets are never persisted.
- AGENTS.md rule added for the v3 format and the handshake binding.
