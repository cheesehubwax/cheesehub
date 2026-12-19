# CHEESECrypt: Anchor through Tor

## Goal
Let people prepare and enable Anchor Tor protection **before connecting their wallet**, not only after entering Messenger. Keep it accessible on returning visits and before key creation or unlock, and also inside Privacy after sign-in.

This extends privacy Stage 11. It does not change encryption, room permissions, payments or wallet keys.

## 1. Verify the supported routing approach first
- Inspect the installed Anchor integration and the supported Anchor Desktop release to identify browser-side wallet requests, wallet relay connections, RPC requests and DNS resolution.
- Test the proposed desktop proxy launch settings rather than assuming they cover every connection. Include non-Chromium requests and what happens when Tor disconnects.
- Determine how browser-side Anchor communication can use a strictly bounded local transport, if needed. The existing helper forwards selected reads and signed broadcasts; that is not proof that Anchor's separate communication is protected.
- Do not release an “Anchor protected” claim or enable a supposedly complete protected connection if a necessary path remains direct. If the supported release cannot safely cover a path, report that limitation before proceeding with that part; do not silently substitute a weaker option.

## 2. Add setup before login
- Provide an **“🧅 Set up Anchor through Tor”** entry beside the signed-out **Connect wallet** button and in the first-run privacy screen.
- Keep the entry visible even when the person previously chose public servers or already configured the helper. Include it on the locked/key-setup screens for people whose wallet is already connected.
- Use the same setup panel inside the signed-in Privacy section so instructions and settings cannot drift.
- Explain three separate items: Tor is running; CHEESECrypt's helper is connected; Anchor and the browser's wallet connection are configured. Do not present one successful helper check as proof of all three.
- Offer an explicit device-local opt-in before wallet connection. Distinguish “enabled/requested” from “connection checked”; never label a remembered choice as live verification.
- Once enabled, prevent CHEESECrypt wallet connection, restoration and signing from silently taking an uncovered direct path. Show recovery steps if its required local transport is unavailable. Returning to ordinary connection requires an explicit IP-exposure warning and user choice.

## 3. Supply the Windows Anchor launcher
- Add the planned downloadable Windows Anchor (Tor) launcher/shortcut creator to both setup entry points.
- Locate Anchor in supported installation locations, with a user-selected path fallback.
- Require the user to open and connect Tor manually. Never install, start, stop or manage Tor.
- Detect an existing ordinary Anchor/tray instance and ask the user to close it before launching; never silently terminate it or assume new flags reached the existing process.
- Use only proxy/DNS settings confirmed in step 1. Do not touch accounts, wallet keys or security settings, and never fall back directly after a failed launch.
- Preserve existing Windows and ZIP-only Mac **helper** downloads. The planned Anchor launcher is Windows-specific; do not mislabel the Mac helper ZIP as an Anchor launcher or claim Mac Anchor coverage without testing it.

## 4. Explain the daily workflow
1. Open and connect Tor yourself.
2. Start and connect the exclusive CHEESECrypt helper.
3. Close ordinary Anchor and launch the verified Anchor (Tor) shortcut.
4. Enable the option from the signed-out CHEESECrypt screen, check the supported connections, then connect the wallet.
5. Unlock or create the messaging key normally.

Recommend Instant Messaging for supported everyday sends; its initial permission setup and other actions still need Anchor approval. Do not make Instant Messaging mandatory.

Include troubleshooting for stopped Tor, missing Anchor, an already-running wallet and unsupported versions. Explain that public WAX account/timing records, past connections, the website connection itself and unrelated external tabs are not hidden by this feature. No anonymity guarantee, remote key handling, custody or CHEESEHub-operated relay.

## Technical scope
- Compose the shared setup panel into `CheeseCrypt`, `CryptPrivacyGate`, locked/setup views and `CryptPrivacyDialog`.
- Apply transport selection before login/restore creates an Anchor connection; audit the global wallet entry points reachable on `/crypt`, not just the page's Connect wallet button.
- Keep changes confined to CHEESECrypt. Other CHEESEHub tools retain their existing wallet behaviour and Fuel rules.
- Preserve the existing helper's loopback-only binding, narrow request allowlists, certificate validation, exact signed bytes and single-attempt broadcast policy. Do not add an unrestricted HTTP/SOCKS proxy.
- If verified browser-side Anchor transport needs new helper capabilities, update the versioned helper, both helper launchers, Mac ZIP, download references and instructions together. Otherwise leave the helper release untouched.
- Update Stage 11's roadmap status only to reflect what is actually implemented versus still awaiting device verification.

## Verification and acceptance
- Automated tests: setup accessible without a wallet; available on returning signed-out visits; enable choice applied before login and restore; unavailable transport blocks rather than falls back; explicit opt-out warning; unlock/setup use the same policy; non-Crypt tools unchanged.
- Launcher checks: missing prerequisites, selected paths containing spaces, ordinary Anchor already running, failed launch, and no Tor management or key access.
- Browser checks: first visit, returning public/private visits, signed-out connection, locked key screen and signed-in Privacy using simulated wallet responses.
- Real Windows verification: supported Anchor version, relay/RPC/DNS traffic, login, key unlock, a non-sensitive signed action and Tor-down behaviour. This needs a Windows machine, running Tor and the user's wallet approval; browser tests cannot certify external Anchor traffic.
- Run focused existing transport/privacy tests and fix new build errors. Do not call the connection fully protected until the real-device routing checks pass.
