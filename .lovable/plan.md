# Instant Messaging: reuse existing key + longer idle window

## Goal
Stop the browser from rotating the on-chain `cheesecrypt` key every time a tab expires, so Nightcrawler (and other devices) keep working with one stable restricted key.

## What the user will see (Instant Messaging dialog)
1. **Use my existing key** – shown when the account already has a `cheesecrypt` permission linked to `crypt.cheese::sendfree`. Paste the restricted private key; it is checked against the on-chain key and, if it matches, Instant Messaging turns on with no Anchor popup and no on-chain change.
2. **Copy current key** – copies this tab's restricted key so it can be pasted into `night-config.json` or another device. Shown with a short warning: "This key can only send free CHEESECrypt messages. Keep it private."
3. **Stay unlocked for** – choice of 4 hours (default, unchanged), 12 hours or 24 hours of inactivity. Saved per browser; closing the tab still clears the key.
4. **Rotation warning** – before generating a new key when one already exists on-chain: "Creating a new key replaces the current one. Nightcrawler or other devices using the old key will stop sending until updated." Primary button becomes "Use my existing key"; "Create new key" stays available.

## Safety rules
- A pasted key is accepted only if it derives to the single on-chain key of a threshold-1 `cheesecrypt` permission linked to `sendfree` (same check as `instantReady`). Mismatch → "This key doesn't match your account's current Instant Messaging key." Nothing is stored.
- Pasted keys live only in this tab's session storage, same as generated keys; never localStorage, never sent anywhere.
- Owner/active keys are refused: if the pasted key matches the account's `owner` or `active` permission, reject with a warning (prevents a user pasting their main key into a hot browser slot).
- Idle limit is capped at 24 hours; invalid stored values fall back to 4 hours.

## Technical details
- `src/lib/cryptInstant.ts`
  - Replace constant use with `getInstantIdleLimit()` / `setInstantIdleLimit(ms)` (allowed: 4h/12h/24h, stored via `cryptStorage`), and make `instantIdleExpired` take the limit.
  - Add `importInstantKey(account, privateKeyText, status, accountPerms)` → validates WIF/PVT_K1, matches `status.keys[0]`, rejects owner/active matches, returns `InstantKey`.
- `src/hooks/useCryptInstant.ts`: add `restore(privateKeyText)` (refresh status → import → `saveInstantKey` → set key) and expose `idleLimit` / `setIdleLimit`.
- `src/components/crypt/CryptInstantDialog.tsx`: paste field (password-type with show toggle), Copy current key button, idle-limit select, rotation warning. Keep the succinct copy style.
- Tests (`src/test/cryptInstant.test.ts`): matching key accepted; wrong key, unlinked/multi-key/threshold≠1 permission, and owner/active key rejected; idle limit bounds and fallback; expiry honours the chosen limit.
- `AGENTS.md`: one rule — browser reuses a matching existing `cheesecrypt` key instead of rotating; rotation only on explicit request.

## Out of scope
- No change to Nightcrawler scripts, permission layout, fees or send path.
