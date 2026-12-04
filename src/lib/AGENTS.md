# Connection rules

- Room pins use encrypted pairwise CG2 controls and cryptPins resolution against original digests; moderation replay checks authority at send time, while snippets use current edited, moderation-filtered messages. A bounded per-account/privacy-mode ciphertext target archive retains final originals/edits (never Maximum), so pins survive history paging without storing plaintext.

- Crypt reaction replacement/removal uses one encrypted R2 set/clear through existing send paths, with legacy R1 decoding and the target message's inclusive edit window enforced during replay; one control avoids partial replacement and duplicate broadcasts.

- Room-stream sender subkeys are reused only within one decode call, never persisted; this reduces repeated hashing without retaining secrets across locks or key/roster changes.

- Crypt device stores use cryptStorage with tab-local failed-write overlays and visible persistence warnings; recovery clears only allowlisted reconstructible lookups, never keys, contacts, decisions, receipts or authenticated controls. Instant secrets stay in sessionStorage and fail closed on failed persistence.

- Crypt history shape validation precedes merge/decode and unread/profile derivation; skip invalid rows without mutating surviving identities or relaxing authenticated control parsing, so malformed legacy history cannot poison the conversation.
- Render diagnostics use cryptDiagnostics for allowlisted messages and source-only stacks, never raw exceptions, because exception strings can contain decrypted content.

- Nightcrawler setup exports only verified isolated sendfree keys from mounted form state; never replace existing permission/links or overwrite local files. Static bundles mirror the standalone runner; the website never starts or stops its local process.

- Wallet RPC fallback belongs in SessionKit's shared fetch transport, inherited by login/restore; retry only allowlisted read requests, never restart transact or rebroadcast, so wallet prompts, signed bytes and Fuel semantics stay intact. On /crypt, an exclusive loopback Tor helper is the sole signed-broadcast transport: preserve exact bytes, make one attempt and never fall back directly.
- Use centralized health-ordered endpoints and bounded whole-response timeouts for chain reads; remote monitor health does not establish browser reachability.
- Homepage AMM TVL values contract-qualified reserves using live WAXUSDC-bridged prices, never raw Alcor TVL or doubled one-sided amounts; bounded complete table reads and partial flags prevent silent undercounts. Spot/Nefty estimates stay separate.
- Crypt custom history reads use one whole-response deadline covering the Tor helper's bounded upstream retries; testing and actual history must share this transport so slow Tor connections do not falsely appear empty.
- Crypt restart history stores only field-whitelisted ciphertext in account/privacy-mode IndexedDB snapshots after unlock; rows and complete-only cursors commit atomically behind a five-minute reversible overlap. Restart deltas include legacy traffic in Standard, but Maximum and live polls remain account-blind; retain authenticated controls and rederive all decrypted state.
- Crypt owner recovery requires authenticated outgoing invites/admissions, never a listing-only roster; carried request keys are hints scoped to room controls. Folder group backups are account/key-bound authenticated ciphertext, retain encrypted controls and local decisions, merge without replacing held keys, and read before serialized staged writes to prevent reset overwrite.
- Crypt member recovery searches the existing bounded history when listings accompany an empty roster or a missing requested room; complete each depth before advancing and retain Maximum's account-blind transport, because listings are discovery hints, not membership authority.
- Crypt founder rosters only grow: owner `founder` controls and superset relists add non-banned members (capped at MAX_FOUNDERS for fixed-size room controls); nothing removes a founder.
- Crypt: getTransactPlugins returns no Greymass Fuel on /crypt and Instant sends use none; Fuel preflight leaks account/actions/IP.
- Crypt account-named chain reads use cryptChainRead (helper v1.4+, public without/older helper, fail closed when down); wallet prep reads on /crypt go only to a v1.6 helper, never mixed with broadcast retries.

- Crypt YouTube title and thumbnail lookups use capability-gated local helper routing; a saved old/down helper blocks them, and fixed video-ID paths with bounded JSON/raster responses prevent a general-purpose proxy. Playback remains separate with explicit Google consent.

- Crypt shared room keys: owner-only pairwise CG2 `roomkey`/`roomkey-off` epoch controls; off restores pairwise sending without deleting historical keys, and re-enable uses a fresh key above every held epoch (including off). Admissions carry current off state to prevent stale readmission keys. Text/reactions go once to eosio.null as padded CRYPT2 secretbox under a per-sender subkey derived from the chain-authorized sender, so members can't impersonate and nothing names the room. Read via the account-blind crypt.cheese stream; one normal part fee (never per-member: it would reveal room size); bans rotate the key in-transaction; voice stays pairwise.
- CHEESENull breakdown reads each contract's eosio.null history on its own filtered query (broad sweep only for direct user Crypt legs) and takes tracked spans from cached oldest-first (sort=asc) starts, because one busy sender truncating a shared read made averages explode.
- Crypt room stream persists account-blind, field-whitelisted final CRYPT2 eosio.null ciphertext (bounded, never in Maximum) and retries reads with backoff, because eosio.null room traffic is absent from account history and one slow node otherwise blanks rooms after reload.
- Alcor pool reads (Respect liquidity, Folio) run at most 3 pools at once and retry each read up to 3 times, failing only if a pool still can't be read, because accounts in many pools tripped rate limits and left the whole signal unknown.
- Crypt post-quantum (cryptPqc): hybrid root key is HKDF-SHA256 over Curve25519 ∥ ML-KEM-768 secrets, CRYPTPQ1 domain label, sorted accounts in salt and a hash of PQ public key ∥ ciphertext in info; pure functions that throw on malformed input. Contacts without a completed handshake stay classical, so binding prevents key swapping/replay without breaking existing chats.

- Quantum Shield stores only a sealed optional PQ block in backwards-compatible wallet envelopes and requires two verified Anchor signatures on upgrade; direct-chat handshakes are experimental per-contact opt-ins with warnings on offer and accept, because tests alone do not establish protocol security. Rooms, groups and voice remain classical; independent review and signed two-device verification are still required before recommending sensitive use.
