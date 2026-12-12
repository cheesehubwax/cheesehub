# App ↔ blind router sync checklist

The contract is a blind atomic payment router, not a room/moderation authority, and it holds
no user balances (zero custody). Deployed at `crypt.cheese` (2026-10-31). The app routes every transaction that fits the exact router
shape (`routeCryptActions`). Standalone fees (key creation/publishing, listing/update/unlist) use
`payfee` (deployed and verified on mainnet; `CRYPT_PAYFEE_LIVE` is on). Turning the switch off makes them
stay direct. Fee-less profile batches and mixed admissions stay direct. History resolves router deliveries via the same-transaction `sendmsg`
(`resolveRouterRows`), requiring the sender's authorization. Update this checklist with every CHEESECrypt change, but
do not reintroduce plaintext roles to enforce client policy.

Join/rejoin requests and each voice batch already meet this shape and use the shared live adapter.
Their encrypted memos (including the request-carried key) are preserved verbatim. Integration tests
cover fees and sender/recipient decoding; live voice/join wallet checks remain pending. No recompile
or redeployment is required for these paths.

| App rule / source | Router responsibility / integration status |
|---|---|
| Free messages (`cryptSponsor.ts`, `sponsorCryptActions`) | `sendfree` + `budget` singleton (200.0000 CHEESE/24h default, chain-time windows, funder-only `sponsor_balance`, no per-sender limit). App uses it only for exact [payment, sendmsg] routes when the live budget covers parts × 0.0100; voice batches and join requests pass `paid`; tips/payfee never match. History reads `crypt.cheese:sendfree` actions (sender must authorize; one row per copy, quantity 0.0000). Budget-reached errors map to a resend-as-paid message |
| Instant Messaging (`cryptInstant.ts`) | No contract change. Users add a `cheesecrypt` permission linkauth'd to `sendfree`; `sendfree` must keep using `require_auth(sender)` (any sender permission) and must never move the sender's tokens, or the browser key's scope changes |
| Router account `crypt.cheese` (`CRYPT_ROUTER_ACCOUNT`, `cheeseCrypt.ts`) | Deploy target; contract uses `get_self()`, no hardcoded name |
| Uniform 0.0100/part for text, NFT, links and controls (`cheeseCrypt.ts`) | `config.part_fee`, `platform_fee`; no kind parameter, bounded arithmetic |
| Voice 0.0100 per encrypted part, shared across recipients, up to 30 parts/batch (`cryptVoice.ts`) | Routed by the shared adapter, including metadata/edit-target parts; each batch gets its own atomic payment + sendmsg. Automated history/fee checks; live wallet/resource checks pending |
| Recipient 0.0001 per part | `recipient_fee` per copy; exact `parts` copies per distinct recipient |
| Shared 80% eosio.null / 20% xcheeseliqst | `pay_platform` integer split; `setconfig` requires 80 |
| Key creation 500 CHEESE, publishing fee 0.0100 | `payfee` with the original memo (gated by `CRYPT_PAYFEE_LIVE`); key lookup reads payer-authorized `payfee` actions plus legacy direct legs |
| Mandatory Anchor-locked keys; legacy upgrade before use; locked-only backups | Client-only seal/unlock verification; no router changes; creation fee unchanged |
| Private 8 / public 50; only owner admits (`cryptInviteGroups.ts`) | Client-only authenticated envelopes; router bounds 49 recipients per action, not total membership |
| 35 membership parts, usual text 20 | Router hard bound 35; client keeps content-specific bounds |
| CRYPTROOM1 one-time non-refundable listing fee 100.0000 (new/re-list), updates and unlisting 0.0100 (`cryptRooms.ts`) | `payfee` (then `sendmsg` for policy copies) once live; directory reads `payfee` actions attributed to the authorizing payer, never router-sent legs; no rooms table |
| Listing optional username (`u`), presentation only; creator identity stays transfer sender | Direct listing metadata; no router change |
| Immutable first-public founder roster | Client-only encrypted policy replay |
| Owner/admin appointment, mute, ban, collapse (`cryptModeration.ts`) | Client-only authenticated CG2 authority; NO moderation actions/tables |
| Admin cannot ban; founders ban/admin-collapse immune | Client-only; do not infer role from fee kind, pending payer or recipient array |
| Mutes permanently suppress send-time traffic/quotes | Client-only presentation/filtering; malicious clients can ignore it |
| Reports member→owner+admins, admin→owner | Encrypted ordinary text controls; notifications only; no report table |
| Join/rejoin requests 0.0001 copy + 0.0100 platform = 0.0101 (`cryptRooms.ts`); no owner surcharge | Routed with the request-carried key unchanged; automated authenticated decoding/fee checks, live wallet check pending. No join action, fee kind or identifying fee memo |
| Join-request declines (`join-no`) creator→requester | One encrypted part with the normal message fee; notification only; no request table |
| Edits 24h, owner log 72h (`cryptEdits.ts`) | Client-only same-sender/conversation digest resolution; no edit receipts/table/action |
| Memo ≤256 bytes | Router checks memo byte length, not plaintext semantics |
| Authenticated original sender (`cheeseCrypt.ts`, `cryptGroups.ts`) | REQUIRED new trace adapter: verify sendmsg authority + inline transfer ancestry; normalize sender before decryption/authority replay |
| TX IDs, Greymass Fuel, success before local state | Keep existing signing requirements; verify router delivery traces and rollback on testnet |
| Account recovery and tab sync (`cryptRestore.ts`) | Client-only: outgoing authenticated DM proves friendship; matching own join/request proves room consent; listing keys remain scoped; no router change |
| Emoji reactions (`cryptReactions.ts`) | Client-only: an ordinary encrypted message (`\u0006R1:` control line) to the same recipients; alerts are local receipts; must keep working when fees move into crypt.cheese; no router change |
| Tips (`cryptTips.ts`) | `/tip` preserves one sender-authorized sender→author `cheeseburger::transfer` (fixed memo `CHEESECrypt tip`) before the exact router payment + `sendmsg` in one atomic transaction. Only message fees/copies go through crypt.cheese, never tip funds. This three-action shape stays paid and Anchor-signed; cards verify the matching direct transfer in the same tx. Paid sendmsg still makes router→recipient 0.0001 CHEESE inline deliveries; no legacy sender→recipient message transfers. No contract/ABI change |
| Zero custody: no stored user balances | Payment transfer + `sendmsg` in one atomic transaction; transient `pending` row consumed same-tx, change refunded inline; `reclaim` only for orphaned payments |

Only tables: `config`, `pending` (transient, erased on use). Only explicit actions: `setconfig`,
`setpaused`, `reclaim`, `sendmsg`, `payfee`; configured-token transfer notifications record in-flight
payments. ABI breaks from old drafts.

## Integration gates (not yet verified)
- Deploy fresh testnet contract; never assume old tables/config automatically migrate.
- Exercise auth, exact same-transaction payment, underpayment rejection, overpayment change,
  orphaned-payment reclaim, exact fee split, denomination lock, paused behavior, invalid shapes,
  missing recipients and atomic failure rollback through real chain execution.
- Add trace-backed original-sender history discovery for both parties; multiple router actions
  in one transaction must not cross-attribute copies. Never trust memo-only sender fields.
- Verify legacy/new encrypted text, NFT, complete membership/admissions, edits, reports and
  send-time moderation with that adapter; preserve transaction IDs and notification deduplication.
- Keep key creation/publishing and listings on direct paths; voice and join/rejoin use the shared router, with live checks still pending.
- Measure maximum usable fanout under WAX transaction size/CPU/NET and Fuel limitations.

Native shared-rule tests cover pricing/splits/hard bounds; they are not an audit or chain tests.
Privacy is reduced explicit metadata, not hidden senders/recipients or guaranteed secret roles.
- Join notes: optional encrypted ≤60-char note on join/admission/join-no; client-only, no contract change.
- Room profile directory: owner adds one encrypted CG2 `profiles` message (≤20 parts) to the newcomer in the admission transaction; display-only, client-only, no contract change. Router must keep it in the same transaction as the admission.
- Room profile sync: any member may send one encrypted CG2 `profiles` message with a single self entry (their own name/picture) to the group's current members, priced as a normal group message; display-only, client-only, no contract change.
- Admission policy snapshot may carry optional `x` (members who left) so newcomers' member lists match; owner-signed, client-only, no contract change.
- Voluntary leavers must request owner approval (ordinary join-request fee); readmission delivers a fresh retained-key-compatible bootstrap, profiles and policy/departure snapshot. Owner-authenticated CG2 `readmit` controls authorize subsequent `joined` notices to existing members; self-joined/messages cannot undo a leave. Shared platform/delivery fees remain unchanged; no router/ABI change.
- Live owner join/rejoin counters, toast/chime and in-chat controls share the authenticated pending list; individual confirmed handling clears all matching alerts immediately. Client-only presentation/receipts; fees, envelopes and router ABI unchanged.

- Voice and join fee flattening requires no contract source/ABI update: its existing uniform `part_fee` already matches. Voice metadata/edit-target parts are charged; each signed batch pays only its own parts. Join request key suffixes, memo sizes and transaction fanout remain visible; uniform fees do not guarantee indistinguishability.
- Fixed-length padding: new memos are `CRYPT2:` with ISO/IEC 7816-4 padded plaintext (every single part is the same size; join requests pad to the size that still fits the carried key). `CRYPT1:`/`GPKM1:` stay readable. Router stays blind to memo content and charges per part: no contract source/ABI change. Delivery ticks (get_info irreversible time) and safety numbers are client-only.
- Network privacy: live polling reads the shared `account=crypt.cheese` sendfree/sendmsg stream and filters on the device (same authorization rules as account reads); optional user-chosen Hyperion server and Maximum mode are browser-only. Relies on sendfree/sendmsg keeping copies in action data: any contract change that moves message copies out of those actions must update the stream reader. No contract source/ABI change.
- Stealth private chats and size padding (`cryptStealth.ts`): a private chat may address its copies to `eosio.null` (the shape shared-key rooms already use) and may add filler parts, which are ordinary encrypted copies charged per part. Readers find stealth copies in the account-blind `sendfree`/`sendmsg` stream. Relies on the router accepting `eosio.null` as a recipient and keeping copies in action data. No contract source/ABI change.
