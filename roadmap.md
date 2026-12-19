# CHEESEHub roadmap

Open tasks only. Completed work lives in git history.

## Planned features

- [ ] CHEESECrypt privacy Stage 14 — an encryption upgrade is being considered. Keep TweetNaCl for now; no replacement libraries, algorithms, implementation details or schedule are specified. Planned consideration only, not an encryption change.

- [ ] CHEESECrypt privacy Stage 13 — display-shield hardening and print suppression: when the existing optional Tab shield is enabled, replace its blur with an opaque cover hiding conversation text, contact names, avatars and previews while the document is hidden; preserve drafts, current chats and existing lock behaviour. Evaluate visibilitychange/pagehide handling and restoration without treating ordinary window blur as departure (wallet prompts and embedded players take focus). Add scoped print styles that omit decrypted conversations, drafts and sensitive dialogs from normal browser print/PDF output. Test desktop/mobile tab changes, restored pages, dialogs and print preview. Browser/OS snapshot timing can capture the previous frame before the cover appears: this reduces accidental exposure but cannot guarantee blank task-switcher/tab thumbnails or block screenshots, recording, external cameras, developer tools or deliberate export. Print styles do not control OS screenshot shortcuts. Planned only; no messenger behaviour changed.

- [ ] CHEESECrypt privacy Stage 12 — optional click-to-load/play media switch in Privacy settings: users can turn it on or off; default off to preserve current behaviour. When on, show local placeholders for externally hosted NFT media/remote avatars and defer their media, thumbnail and associated metadata requests until an explicit click; suppress sound-effect NFT autoplay while enabled. Locally available pixel avatars need no gate. When off, retain existing playback behaviour, including once-only SFX autoplay; never weaken YouTube's existing explicit-play and per-play Google consent requirements. Preserve Tor helper routing and no-direct-fallback rules after a click. Explain that clicking may expose timing/content identifiers to a gateway, and an IP address on direct connections; Tor does not remove all tracking risk. Verify no gated external requests occur on opening/scrolling chats or background prefetch. This gates existing third-party NFT/link media only, not uploads or file sharing; planned, not implemented.

- [ ] CHEESECrypt privacy Stage 11 — Windows Anchor Tor shortcut creator / launcher: provide a downloadable file in the downloads folder that locates Anchor (with a user-selected path fallback) and creates a clearly named Anchor (Tor) desktop shortcut or launches it with verified Tor proxy settings. Users open and connect Tor themselves; never install or manage Tor, touch wallet keys, or silently fall back to a direct connection. Handle an already-running Anchor instance explicitly so an ordinary tray instance cannot silently ignore the launch settings. First verify the supported Anchor version's relay, RPC, DNS and non-Chromium network paths, including failure behaviour when Tor stops; Chromium proxy flags alone are not proof that all Anchor traffic is protected.

- [ ] CHEESECrypt privacy Stage 11 — Anchor Tor guide and download button directly in CHEESECrypt's Privacy dialog: explain the preferred setup of manually connected Tor, the exclusive Tor helper, separately verified Anchor Tor routing for unlock/setup/administration, and Instant Messaging for supported everyday messages without repeated Anchor prompts. Include the Windows shortcut creator / launcher download, step-by-step startup, closing ordinary Anchor first, troubleshooting and the limits of the helper's connection test (it does not verify Anchor or the browser's wallet relay). Instant Messaging is recommended, not newly mandatory; its initial permission setup still requires wallet approval. Verify both browser-side wallet transport and Anchor Desktop independently before making IP-masking claims. Neither setup guarantees anonymity, removes public account/timing metadata, or conceals past direct connections; retain lawful-use guidance.

- [ ] CHEESECrypt privacy Stage 9 — standalone Telegram notification companion: user-run, read-only and without wallet/signing keys or a CHEESEHub relay. Send generic alerts only, never plaintext or sender identities. Review activity-timing exposure to Telegram and how blind alerts work for stealth/shared-room traffic before implementation; do not promise zero metadata leakage.

- [ ] CHEESECrypt privacy Stage 10 — Tor helper cache-policy verification and hardening: the v1.8 helper already sets `Cache-Control: no-store` globally. Verify that history, chain, broadcast, NFT, media, video-preview and error responses retain it; add compatibility headers only where justified and test response headers. Node's `writeHead` merges previously set headers unless the same header is explicitly overridden. Do not claim extra headers guarantee no disk traces or erase existing caches, swap or browser-managed storage. Update the versioned download and Windows launcher together if runtime changes are needed.

- [ ] CHEESECrypt privacy Stage 10 — best-effort clipboard cleanup: plan a 60-second cleanup after in-app chat Copy and an attempt on lock. Clear only when clipboard access is allowed and the current content still matches the copied entry; preserve newer clipboard contents. Avoid retaining a second plaintext copy for the timer (evaluate an in-memory fingerprint). Check browser focus/permission limits and the read/write race; provide honest feedback if cleanup cannot run. Never promise removal from OS clipboard history, cloud sync or another application's saved copy. No background clipboard monitoring or central service.

- [ ] CHEESECrypt on-device translation: let each reader choose a preferred language and translate decrypted messages locally (for example German or Mandarin → English, with English replies translated on the other reader's device). Send only the original encrypted message; keep the original available alongside a clearly labelled translation. Offer manual translation and optional auto-translation. Never send decrypted text to a remote translation service. First verify browser/device support, language coverage, model downloads and performance; unsupported devices keep showing the original, with no cloud fallback. Translation can be inaccurate and is not suitable as the sole basis for financial or safety decisions. This is a planned feature, not implemented.

## Existing verification and activation tasks

- [ ] CHEESECrypt Rain: verify one real Anchor-approved room rain and recipient readback on WAX. CHEESE/HOLE/xCHEESE command parsing, no-time-cutoff history search, exact splits, paid atomic transfers and balance checks pass tests; desktop/mobile Chromium uses a simulated signer and matching receipt fixtures. Requires the owner’s wallet and room keys. Drop vault remains deferred.

- [ ] Tor helper Mac ZIP launcher: verify Finder double-click startup and macOS security prompts on Intel and Apple Silicon Macs with Node.js and manually connected Tor. Seventeen focused tests pass, including single-launch/prerequisite/failure checks and exact ZIP sources/executable permissions; desktop/phone Chromium downloads match the shipped files. Real macOS/Tor execution is unavailable in this sandbox.

- [ ] CHEESECrypt automatic friend backups: verify a real friendship acceptance and physical friends-folder write in the user's browser on their PC. Folder permission, silent saving, click-only fallback, Skip and public-key download are covered by tests and a Chromium check with simulated folder handles; a real wallet and local disk are unavailable here.

- [ ] Tor helper Windows launcher: verify double-click startup on the user's Windows PC with Node.js and manually connected Tor. Download integrity, prerequisite/single-launch safeguards and privacy instructions pass seven tests plus Chromium checks; Windows execution and the user's local Tor connection are unavailable here.

- [ ] RAM/CHEESE Trader: live on rambo.chz@ramtrader; first real vote claim and 100 CHEESE buy (337,370 bytes) confirmed on chain 2026-12-10. Open: no real CPU top-up or sale has happened yet, so the top-up readback and whether the contract's 3% pool buffer refuses floor-level sales are unverified; verify the dropped-connection update on the user's Windows PC (151 tests and an offline live CLI ECONNRESET check pass with unchanged ledger and released lock). Post-sale update: 154 tests pass and the extracted ZIP starts successfully in read-only mode. Still verify one real sale → confirmed due profit split → replacement buy on the owner’s Windows PC, preserving the existing key and state.local. Unlimited-sales update (no per-cycle sale cap, CPU re-checked between sales): 159 tests pass and the extracted ZIP starts in read-only mode; verify a real multi-lot sale run on the owner's PC. Real Windows key/connection unavailable here.

- [ ] CHEESECrypt in-memory key protection (security Stage 2): verify with the user's Anchor wallet that an existing locked key file (with retired keys / Quantum Shield if present) unlocks, sends and reads as before, and that Lock now signs out cleanly. Masked keys, lock/destroy overwriting and unchanged file formats pass automated tests against the original derivations; no real wallet unlock was possible here.

- [ ] CHEESECrypt @account mentions: verify one real member-to-member mention on WAX with the user's wallet/room keys. Exact dotted identities, encrypted public-room readback, shared counters, scrolling/jumps and restored receipts pass 48 focused tests plus desktop/phone encrypted-fixture checks; no real transaction was signed.

- [ ] CHEESECrypt guided key creation: verify real Anchor Desktop and Anchor Mobile approval/return, cancellation/retry and native backup save. Four-step walkthrough, same-key free retries, sealed checkpoints and duplicate-payment guards pass 65 tests; desktop/phone browser walkthrough passes with simulated wallet returns. Requires the user's Anchor wallet and phone; no real payment was sent.

- [ ] CHEESECrypt pinned messages: verify one real owner/admin pin/unpin and member readback on WAX; permissions, encrypted controls, current/past history and target archive pass automated tests and desktop/phone browser checks. Requires the user's wallet signatures and room keys.

- [ ] CHEESECrypt mobile setup: verify real Anchor Mobile app-switch/reload and native Files save on iOS/Android; 38 tests cover sealed checkpoint recovery, finalized two-hour payment checks and locked-only sharing, with desktop/phone-width browser download checks. Requires the user's phone and wallet signatures.

- [ ] CHEESECrypt reactions: verify one real signed replacement/removal on WAX with the user's wallet; 24-hour boundary, sender-only changes and encrypted unlocked-room readback are tested, but wallet signing is unavailable here.

- [ ] Background glitch: confirm the intermittent freeze/flash on the user's original browser; global grid/blur animations removed, per-sender hashing reduced, 22 room tests and desktop/mobile background checks pass. Original device/GPU unavailable; unrelated homepage mobile overflow observed.

- [ ] CHEESECrypt shared room key: verify owner on/off/re-enable and member message readback on WAX; requires the user's test accounts and wallet signatures.

- [ ] Verify real YouTube title/picture lookups through the user’s Windows v1.8 Tor helper; 48 app/helper tests and browser title/picture readback pass with no direct fallback. Requires the user’s running local Tor connection; playback and Anchor remain separate.

- [ ] Eventhorizon: confirm the original unlocked room after updating; quota-safe device stores, a 256 KiB Respect snapshot cap and non-destructive cache recovery pass unlocked-room tests and actual Chromium quota recovery on desktop/mobile. Original user history/key remains unavailable.

- [ ] Nightcrawler Privacy setup: verify one real Anchor permission creation and folder save on the user's machine; config/ZIP downloads read back in browser with offline keys, permission and overwrite safeguards tested. Requires the user's Anchor signature and local folder permission.

- [ ] Nightcrawler: verify live activation on the user's machine with sendfree-only isolated keys and Tor helper; separation, signing, disk readback and restart safety are tested offline. No real keys or local Tor connection are available here.

- [ ] CHEESECrypt busy-room safety: confirm eventhorizon's original unlocked room; 500-reply/multiple-sender observer stress and unlocked-fixture recovery preserve drafts and receipts, but their original wallet/key and browser error are unavailable here.

- [ ] CHEESEFarm: verify one real capacity-aware stake with the user's Anchor wallet; per-rule warnings, browse-to-detail live checks and 41 capacity/action tests pass, including mixed rates, combined selections and fresh pre-sign checks. Requires the user's wallet signature.

- [ ] CHEESECrypt public-room opening: confirm eventhorizon's original room with their unlocked wallet — cross-chat render recovery, mounted-list reply tracking, safe navigation and storage-failure handling pass 80 targeted tests plus two private/legacy navigation checks; live signed-out page has no runtime errors. Original history/key unavailable here; two existing admission-test failures also reproduce against the unchanged page. Sweep coverage is recorded in `.lovable/reviews/crypt-chat-safety-sweep.md`.

- [ ] CHEESECrypt NFT picker: verify scrolling/loading beyond 100 NFTs with the user's full collection after Anchor unlock; stable single-scroll layout, shared visibility and bounded queue are implemented, but the user's unlocked wallet is unavailable here.

- [ ] CHEESECrypt: confirm restored owned room with the user's original Anchor key/folder; authenticated owner recovery and encrypted per-account backups pass reset/reopen/leave-consent tests, but the user's wallet signature and local folder are unavailable here.

- [ ] CHEESECrypt loading: verify real Anchor-unlocked restart speed through the user's Tor helper; encrypted local restore/new-message/restart readback and 63 security/history tests pass, but the user's wallet and local Tor connection are unavailable here.

- [ ] CHEESECrypt Tor helper: replace v1.1 with v1.2 and confirm one real Anchor-signed CHEESECrypt broadcast through the user's Windows Tor setup; 48 app tests plus 8 helper tests cover transport, exact bytes, no-retry and privacy, but the user's wallet/Tor connection is unavailable here. Fuel and wallet-service traffic remain separate.

- [ ] CHEESEHub node resilience: verify real Anchor unlock/power-up with the user's signatures; health-ordered wallet transport and bounded reads are implemented, outage regression tests pass, and live WAX reads/PowerUp state succeed with eosusa and greymass unavailable. Never auto-rebroadcast payments.

- [ ] CHEESECrypt tips: verify one real public-room tip with Anchor and chat readback — direct tip + paid router delivery and sender/all-recipient encrypted readback/verification pass automated tests; requires the user's wallet signature.

- [ ] CHEESEPower: activate and verify one signed reward claim / CPU stake — runner, tests and setup instructions are ready; requires the user's dedicated compound permission, GitHub secret and enable variable.

- [ ] CHEESEAir: verify one signed airdrop and chain readback — requires the user's Anchor signatures. Phases 1–3 safety/render checks pass, and live 500-row snapshot/edit/selection checks pass without sending funds; remaining audit findings are recorded in `.lovable/cheeseair-audit.md` for later stages.

- [ ] CHEESECrypt: verify routed join/rejoin requests on WAX — requires the user's Anchor signatures; check crypt.cheese payment/sendmsg, 80/20 split and decrypted sender/recipient readback.

- [ ] CHEESECrypt: verify successful public-mirror video streaming; private switching/external links/consent tests pass and browser observed no video-service requests before play or Google requests during the private attempt, but the default mirror returned “No compatible source.” Requires a functioning public proxy; no automatic Google fallback.

- [ ] CHEESECrypt: verify owner-approved readmission on WAX using the user's Anchor wallet; stale pre-departure requests no longer block fresh rejoining (chat, directory and restored-departure tests pass; 42 focused checks), but dr.cheese's real rejoin and Quantum Shield delivery require the user's wallet and private key.

- [ ] CHEESECrypt: verify mandatory creation/legacy locking with the user's Anchor wallet and local folder; automated signing-retry, sealed-backup, restart-unlock and preservation tests cover the client flow.

- [ ] CHEESECrypt: confirm recovery for bum.gpk with its original key in the user's wallet session; automatic bounded member recovery beyond the first page, account-switch readback, failed-read sequencing and Maximum privacy pass 68 targeted tests, but that private key is unavailable here.

- [ ] CHEESECrypt: verify 50-member admissions/delivery and CPU/NET feasibility, room mutes/removals, admins and message collapsing, message edits, owner edit logs, group send/reply, invite groups, public rooms, public inbox, profile notes, replies and Anchor key lock/unlock on WAX — requires connected wallets and signing approval.
- [ ] CHEESECrypt key rotation: verify one real rotation (two Anchor lock signatures, backup save, paid friend notices) and a friend switching keys — needs the user's Anchor wallet. Room owner rekey (swapping a member's pinned key) is a later step; until then rooms keep the old key.
- [ ] CHEESECrypt: verify owned-NFT avatar sharing and the OS folder picker in a real session.
- [ ] CHEESEFolio (/folio, hidden): verify live prices and portfolios with a real connected wallet.
- [ ] CHEESECrypt atomic blind router: deployed on mainnet with user-confirmed message delivery and 80/20 split; still verify underpayment rejection, change/refund/reclaim, rollback and maximum resources with the user's Anchor signatures. Authenticated sender decoding is integrated. `payfee` (key creation/publishing, listings) is written and tested; deployed on mainnet (ABI verified) and `CRYPT_PAYFEE_LIVE` is on; still verify one signed key publish and listing.
- [ ] Token registry activation: run GitHub Actions → Token Price History once after changes reach GitHub.

- [ ] CHEESEFolio tidy: Stages 1-6 done; remaining: live check with a connected wallet (sync, holdings, pool rows, file save/load) — needs the user's wallet sign-in in the preview.

- [ ] ALCORBridge (/bridge, no menu link yet by request): verify one real bridge-in with the user's EVM wallet or exchange withdrawal; page, deposit address, routes and transfers read live here.

- [ ] CHEESEWallet tidy: done (tests, live server order, image fallback, Alcor split, farm cards). Remaining: one signed farm claim/stake and stake/RAM read in a connected wallet — needs the user's Anchor sign-in.

- [ ] Quantum Shield: independently review account/key/transcript authentication, multipart retention, simultaneous-handshake ordering and downgrade policy before recommending sensitive use; requires a cryptographic protocol reviewer. Direct-chat handshakes are available for experimental opt-in testing, not audited encryption.
- [ ] Quantum Shield: verify existing-user Anchor reseal, new-user mobile creation, updated-backup restore and a real two-device handshake/message readback. Requires the user's Anchor signatures/devices; use non-sensitive test messages.

- [ ] CHEESECrypt Stage 8: view the direct-connection notice, clickable chat links and banner "don't show again" boxes inside a real unlocked chat. Link warning passes a real-browser check on /crypt and 20 tests; the unlocked chat needs the user's wallet.

- [ ] CHEESECrypt Quantum Shield rooms (security Stage 6): verify on WAX with two wallets — list a room with the box ticked, request from a second upgraded account, accept, exchange messages, change the room key, and shield an existing member. Key delivery, no-fallback rules and screens pass 25 automated tests with real encryption; no wallet signing or two-account session was possible here. Also covered by the open Quantum Shield cryptographic review.

- [ ] Protocol Reserves (admin Reserves tab): once the code reaches GitHub, run GitHub Actions → Protocol Reserves History once to create the `protocol-history-data` branch, then confirm the tab and its history chart with an admin wallet. Live figures, the logger (one real run) and the chart (with recorded files served locally) are checked here; the GitHub job and admin sign-in are not.
- [ ] Protocol Reserves past history: after the daily job has run once on GitHub, run Actions → Protocol Reserves History Rebuild (leave both dates empty) to fill 12 Sep 2026 onward; waits on the owner, since it runs in their GitHub repo.

- [ ] CHEESECrypt stealth delivery and size padding (security Stage 7): verify one real exchange between two wallets on WAX (stealth text both ways, a padded long message) and that an explorer shows only eosio.null as recipient. Resolver, padding, router/free-path shapes and the chat screen pass 25 automated tests; no real wallet signature was possible here.
