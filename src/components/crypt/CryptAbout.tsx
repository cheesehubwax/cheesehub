import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { DappAbout } from '@/components/about/DappAbout';
import { CryptFaq } from '@/components/crypt/CryptFaq';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

function CryptographyDetails() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="link" className="h-auto p-0 text-sm font-semibold text-cheese underline underline-offset-2" aria-label="Read about TweetNaCl cryptography">
          TweetNaCl cryptography
        </Button>
      </DialogTrigger>
      <DialogContent className="w-[calc(100%-2rem)] max-w-2xl max-h-[85dvh] overflow-y-auto">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle className="text-cheese">CHEESECrypt cryptography</DialogTitle>
          <DialogDescription>
            TweetNaCl is an independently audited JavaScript port of NaCl, the cryptography library developed by Daniel J. Bernstein and collaborators. That library audit is not an audit of CHEESECrypt itself.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-5 text-sm leading-relaxed text-muted-foreground">
          <section className="space-y-2">
            <h3 className="font-semibold text-foreground">The cryptographic stack</h3>
            <p>CHEESECrypt uses TweetNaCl’s nacl.box: Curve25519 key agreement with XSalsa20 encryption and Poly1305 authentication. Curve25519 is also used in systems such as Signal, WireGuard and modern SSH, but those systems do not use this exact messaging protocol or necessarily the same complete cipher suite.</p>
          </section>
          <section className="space-y-2">
            <h3 className="font-semibold text-foreground">Key agreement — Curve25519 / X25519</h3>
            <p>Each account has a 32-byte public/private key pair. Curve25519 provides roughly 128-bit classical security, often compared with 3072-bit RSA. Brute-force attacks are not practical with known classical computing methods; this is not a guarantee against every possible attack or future quantum computers.</p>
          </section>
          <section className="space-y-2">
            <h3 className="font-semibold text-foreground">Encryption — XSalsa20</h3>
            <p>A 256-bit stream cipher encrypts the message content. Every message chunk, including each group recipient’s separate copy, gets a fresh random 24-byte (192-bit) nonce using nacl.randomBytes(24). The nonce is public, not a secret. Its size makes accidental collisions extraordinarily unlikely, not mathematically impossible; nonce reuse with the same shared key must be avoided.</p>
          </section>
          <section className="space-y-2">
            <h3 className="font-semibold text-foreground">Integrity and authentication — Poly1305</h3>
            <p>Each encrypted chunk carries a 16-byte (128-bit) authentication tag. Decryption checks that tag and rejects altered or invalid ciphertext. This authenticates possession of the shared key, not a person’s real-world identity; verify that a friend’s public key genuinely belongs to their account.</p>
          </section>
          <section className="space-y-2">
            <h3 className="font-semibold text-foreground">Attribution — messages are not deniable</h3>
            <p>CHEESECrypt never signs your message text: a direct message carries only a Poly1305 tag made with a key that you and your friend both hold. In an off-chain messenger that would let either of you have produced the message, so neither could prove to others who wrote it. That does not hold here. The encrypted bytes travel inside a WAX transaction that your account authorised, and the chain keeps that record permanently. Someone you messaged who reveals their own key lets anyone decrypt those exact bytes and see what your account sent.</p>
            <p>A copied or screenshotted transcript on its own proves nothing, because plain text can be typed by anyone. The proof comes only from the on-chain bytes together with a key that opens them. Treat everything you send as attributable to your WAX account.</p>
          </section>
          <section className="space-y-2">
            <h3 className="font-semibold text-foreground">Private content versus public activity</h3>
            <dl className="space-y-3">
              <div><dt className="font-medium text-foreground">Encrypted</dt><dd>Message text and chunk contents, including shared NFT references; group membership metadata inside the encrypted group envelope.</dd></div>
              <div><dt className="font-medium text-foreground">Public on WAX</dt><dd>The authorising account, transaction timestamps and IDs, public payments, encrypted message data and part counts. Direct delivery names recipients; separate group copies can reveal likely participants. Stealth Delivery and shared-key room text go to eosio.null instead, without naming the friend or room members. Earlier direct records and separate payments remain public.</dd></div>
              <div><dt className="font-medium text-foreground">Avatars and key files</dt><dd>Avatars are not included in encrypted message memos. They are shared through public-key JSON files and saved locally by contacts. Public keys may also be published on-chain; private keys must never be shared.</dd></div>
            </dl>
          </section>
          <section className="space-y-2">
            <h3 className="font-semibold text-foreground">Important security limits</h3>
            <p>Observers, block producers and history services cannot normally decrypt the content without the relevant keys. However, recipients can copy or share plaintext, and a compromised device, malicious browser extension or exposed private key can reveal messages. Keys must be locked to their owning WAX account with Anchor before use. Only the locked envelope is saved; the opened secret stays in this browser session’s memory. Legacy plain backups must be upgraded, and old copies deleted by you. Keep your locked backup and access to the same Anchor signing key: a changed wallet signing key may not unlock an older backup.</p>
            <p><strong className="font-medium text-foreground">Key rotation and forward secrecy:</strong> Ordinary chats, groups and rooms do not use automatic per-message ratchets like Signal, because they have to stay readable from your key backup (only Ephemeral (Burner) Chats give every message its own one-use key). They get epoch-based forward secrecy through key rotation: once you rotate your key and destroy the retired copy, later compromise of your active key cannot decrypt messages from that retired epoch. Because ciphertext stays on the WAX blockchain permanently, past messages remain readable for as long as the matching keys still exist — so a friend who has not rotated, or who still keeps the old key, can still have that part of the history exposed, and retired keys you keep in your locked backup to read history stay exposed until you destroy them.</p>
            <p>Private groups and rooms without a shared room key use separate encrypted copies; shared-key room text uses one encrypted copy to eosio.null. Protect your device and backups, and keep a safe copy of any key you still need to read history — losing it can make those messages unreadable.</p>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const P = 'pl-3.5 text-sm leading-relaxed text-muted-foreground';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-cheese" />
        {title}
      </h3>
      {children}
    </section>
  );
}

function Bullets({ items }: { items: ReactNode[] }) {
  return (
    <ul className={`${P} ml-4 list-disc space-y-1 marker:text-cheese`}>
      {items.map((item, i) => <li key={i}>{item}</li>)}
    </ul>
  );
}

function B({ children }: { children: ReactNode }) {
  return <span className="font-medium text-foreground">{children}</span>;
}

function Grid({ label, head, rows }: { label: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="ml-3.5 overflow-x-auto rounded-md border border-cheese/20">
      <table className="w-full min-w-[560px] border-collapse text-xs" aria-label={label}>
        <thead className="bg-cheese/10">
          <tr>{head.map((h) => <th key={h} scope="col" className="px-2 py-2 text-left font-semibold text-cheese">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-cheese/10">
              {row.map((cell, j) => j === 0
                ? <th key={j} scope="row" className="px-2 py-2 text-left font-medium text-foreground">{cell}</th>
                : <td key={j} className="px-2 py-2 text-muted-foreground">{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const Y = <span aria-label="Yes">✅</span>;
const N = <span aria-label="No">❌</span>;
const withCaveat = (text: string) => <>{Y} {text}</>;
const REPORT_URL = 'https://t.me/cheeseonwaxofficial';

function AboutBody() {
  return (
    <>
      <Section title="❓ Questions & answers">
        <p className={P}>
          Prefer short answers to common questions?{' '}
          <CryptFaq>
            <Button variant="link" className="h-auto p-0 text-sm font-semibold text-cheese underline underline-offset-2" aria-label="Open CHEESECrypt FAQ from Info">
              Open the CHEESECrypt FAQ
            </Button>
          </CryptFaq>
          , including browser-based messaging, Telegram comparisons, public metadata and Quantum Shield.
        </p>
      </Section>

      <Section title="🚀 Getting started">
        <Bullets items={[
          <>Connect with Anchor and create a messaging key (one-time 500 CHEESE), or load an existing key file for free.</>,
          <>Every key is locked to your WAX account with Anchor before use — unlocking is a free signature.</>,
          <><B>Pick your account first:</B> your messaging activity stays linked to this WAX account on chain forever. For more privacy, use a separate account that holds nothing else — its funding transfers are public too.</>,
          <>Add friends by swapping public key files. Share your public key only, never your private key.</>,
          <>Keep your locked backup and your Anchor key safe: a lost key means old messages can't be read.</>,
          <>Move device copies your key, friends and groups to another device by QR code — nothing goes on chain or to a server.</>,
        ]} />
      </Section>

      <Section title="💬 Chats & rooms">
        <Grid
          label="Chat types compared"
          head={['', 'Private chat', 'Private group', 'Public room']}
          rows={[
            ['Who', 'You and one friend', 'Up to 8 people', 'Up to 50 people'],
            ['Joining', 'Add each other as friends', 'Invite from the creator', 'Ask to join; the owner admits you'],
            ['Listed publicly', 'No', 'No', 'Room name and owner only'],
            ['Earlier messages', 'Whole conversation', 'Not for newcomers', 'Not for newcomers'],
          ]}
        />
        <Bullets items={[
          <>Public Inbox (off by default) lets strangers send requests you can Accept, Decline or Block for free.</>,
          <>Publishing your key lets anyone find you — we recommend sharing it privately instead.</>,
        ]} />
      </Section>

      <Section title="✨ Messaging features">
        <Bullets items={[
          <><B>Replies & edits:</B> quote any message; edit your own for 24 hours. The blue @ jumps to unseen replies.</>,
          <><B>Reactions:</B> 👍 👎 ❤️ 🔥 😂 🧀 🚀 💩, encrypted so only the chat sees them.</>,
          <><B>Text only:</B> no voice notes, audio recordings, file uploads, photos, screenshots or video files. Pictures are existing WAX NFTs and video is a YouTube link, both hosted by third parties.</>,
          <><B>NFTs:</B> share pictures, music and sound effects from your own WAX wallet.</>,
          <><B>YouTube:</B> links stay encrypted; videos load only when you press ▶️ Play, through private mirrors only. If mirrors fail, it does not play; there is no direct YouTube fallback.</>,
          <><B>Direct wallet-to-wallet tips:</B> use /tip 100 cheese in a reply — CHEESE goes straight to the author.</>,
          <><B>Rain:</B> /rain 50 4 shares CHEESE between the last four unique eligible room chatters, with no time cutoff. Use /rain 50 hole 4 or /rain 50 xcheese 4 for other tokens; names are case-insensitive. Review recipients before approving direct public payments in Anchor. The command appears before the completed rain card; recipients get a blue @ alert that jumps to it. Message fees remain in CHEESE.</>,
          <><B>Search, names & avatars:</B> search runs on your screen only; set a name, pixel avatar and private nicknames.</>,
          <><B>On-device translation:</B> translate decrypted ordinary text manually or automatically into your preferred language. The original stays visible; missing language packs need explicit download approval, and there is no cloud text-translation fallback. Translations may be inaccurate.</>,
          <><B>Translation credits:</B> OPUS-MT models by Helsinki-NLP / the OPUS-MT contributors, converted to ONNX by Xenova; quantized for local use. German→English, Spanish/French/Italian/Dutch/Japanese↔English and English→Russian/Chinese use Apache 2.0; English→German and Russian/Chinese→English use CC BY 4.0. <a href="https://huggingface.co/Helsinki-NLP" target="_blank" rel="noopener noreferrer" className="text-cheese underline">Model sources</a> · <a href="https://www.apache.org/licenses/LICENSE-2.0" target="_blank" rel="noopener noreferrer" className="text-cheese underline">Apache 2.0</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer" className="text-cheese underline">CC BY 4.0</a>. Local runtime: Transformers.js (Apache 2.0) and ONNX Runtime (MIT).</>,
          <><B>Instant Messaging:</B> sends free messages without Anchor popups using a restricted WharfKit session key — no transfers. Kept only in this tab, cleared on panic lock and expired after four idle hours; setup requires Anchor approval.</>,
          <>✔ means in a block, ✔✔ means permanent.</>,
        ]} />
      </Section>

      <Section title="🛡️ Privacy & security">
        <p className={P}>Message content is protected with <CryptographyDetails />.</p>
        <Bullets items={[
          <><B>Private:</B> message text, shared NFT IDs and group details.</>,
          <><B>Public forever on WAX:</B> the sender, time, transaction ID, public payments and part count. Direct delivery names recipients; Stealth Delivery and shared-key room text do not.</>,
          <><B>Tor helper v1.9:</B> routes supported history, account, NFT and transaction requests through Tor when saved as your only server. Separate circuits reduce linking; if it stops, covered requests stop rather than connect directly.</>,
          <><B>VPN, Tor & Anchor:</B> follow “Set up Anchor through Tor”, available before sign-in and in Privacy: connect VPN → connect Tor Browser → start helper v1.9 → open Anchor with the Windows partial launcher (normally on Mac) → save the helper → tick Anchor through Tor → Check now. Keep everything running while you chat.</>,
          <><B>Anchor through Tor:</B> when ticked, the browser’s Anchor request and reply link use helper v1.9 with no direct fallback. It is unticked by default and remembers your choice. The Windows launcher is only partial: Anchor’s own relay remains outside Tor. Keep a whole-device VPN connected on the device running Anchor; this page cannot verify it.</>,
          <>Every part is padded to the same size, so a short "ok" looks like a long message.</>,
          <>Verify compares a safety number with a friend to prove no one is impersonating either of you. Once marked verified, a ⚠️ warning appears if their key ever changes.</>,
          <><B>Screen shield:</B> on by default, a solid cover hides the page while you’re away from the tab; returning reveals it without unlocking. Printing or saving as PDF always leaves the page out. Best effort: it can’t stop screenshots, recordings or a preview captured before the cover appears.</>,
          <><B>Key masking:</B> while unlocked, your messaging key, old keys and Quantum Shield keys are held scrambled in this tab's memory and pieced together only for the instant a message is locked or opened.</>,
          <><B>Panic lock:</B> Lock now, Esc twice or Ctrl/Cmd+Shift+L clears chats and session keys, overwrites your unlocked keys in this tab's memory straight away, signs your wallet out of CHEESEHub and jumps to the home page.</>,
          <><B>Auto-lock:</B> after your chosen idle time, CHEESECrypt alone locks the same way — your wallet stays connected to the rest of CHEESEHub. Unlock with one free Anchor signature.</>,
          <><B>Shared room key:</B> public room owners can send each text message once, to eosio.null, in the normal message format — the chain no longer shows who is in the room or how many. One normal part fee; the key changes when someone is removed.</>,
          <><B>Quantum Shield rooms (experimental):</B> new public rooms require it unless the owner unticks the box. The owner admits only keys that have Quantum Shield and sends each member the room key under a combined ML-KEM-768 + Curve25519 link, so text and reactions recorded today are much harder to open with a future quantum computer. Member lists and moderation notices are not covered. Not independently reviewed.</>,
          <><B>Stealth delivery:</B> per private chat, your messages go to eosio.null instead of your friend, so the chain stops naming who you write to. Your own account, the time and the size still show, and earlier direct messages stay public.</>,
          <><B>Ephemeral (Burner) Chats (experimental):</B> a temporary thread, kept apart from your ordinary chats, with a friend or any account that has a CHEESECrypt key. One of you proposes it (🔥 Ephemeral (Burner) Chats → New, or a friend's ⋯ menu) and the other must accept within 15 minutes; by default only friends can propose to you, and Privacy settings can also allow other accounts. Both of you keep its keys only in memory, and every message is locked with its own one-use key that is overwritten as soon as the message is sent or read, so the keys held at any moment do not open earlier messages (the text you can already see stays in memory until the chat ends). Its text and reactions can be opened only until either of you ends it, locks, reloads or closes the tab (24 hours at most); after that not even your key backup opens them. It always uses stealth delivery, so the chain does not name who you are writing to, except for the one proposal message to someone who isn't your friend. The scrambled copies stay on chain, your own account, the time and the size still show, and the other person can still copy or screenshot what they read. Everything sent in one (proposal, accept, messages, reactions, ending it) is paid from the sender's own wallet at the ordinary message fee and approved there; the daily free budget and Instant Messaging are never used, which also means a paid stealth message may be guessed to be ephemeral traffic. No voice notes or tips. Not independently reviewed; don't use it for anything you must keep a record of.</>,
          <><B>Size padding:</B> an optional per-chat choice (a private chat's or shared-key room's ⋯ menu → Privacy). Filler parts round a text up to 1, 2, 4, 8 or 10 parts, hiding the exact length. A room's owner can make it that room's default with a private notice to members; each member can still switch it off for themselves. Padded messages have a 10-part limit; shorten the text if the counter turns red. Unpadded messages keep 20 parts. At most three filler parts are added, costing up to 0.0303 CHEESE extra when paid or using 0.0300 CHEESE extra of the daily free budget. Padded text remains eligible for free messaging while the budget covers it.</>,
          <><B>Random send delay (jitter):</B> adds a cancellable pause within your chosen range to obscure reply timing — per chat or all chats.</>,
          <>Scheduled sends hold a message until a time you pick, once you confirm the delay.</>,
          <>Key rotation privately refreshes your messaging key and manages the old keys you keep.</>,
          <>Nightcrawler Companion schedules off-hours messages locally using a restricted signing key; set it up in Privacy.</>,
          <><B>Fewer metadata leaks:</B> account-blind polling, 24-hour Respect caching and decoy queries reduce tracking; background balance, ad and music scans are paused.</>,
          <><B>Check, don’t assume:</B> “Check now” tests the helper and a wallet-link round trip at that moment, not every message, your VPN or Anchor’s own traffic. An open port, checked box or successful on-chain message alone does not prove your IP was concealed. The partial launcher’s traffic coverage has not been verified on a real Windows PC.</>,
          <><B>Privacy limits:</B> website loading, external links and video playback are outside the helper; a correctly connected whole-device VPN can cover their network path, but provider access and logs cannot be checked here. Public WAX accounts, payments, timing and queried account/NFT IDs remain visible to the relevant services; Tor does not remove them, erase past activity or guarantee anonymity.</>,
          <><B>Already set up?</B> Past activity can't be unlinked. To separate future chats, create a key on a fresh account (500 CHEESE again) and share that one with friends.</>,
          <>Anyone you message can still copy or share it, and a compromised device can expose your messages.</>,
        ]} />
      </Section>

      <Section title="🧀 Respect">
        <Bullets items={[
          <>A quick public-data signal shown next to strangers, join requests and group members.</>,
          <>Rewards real involvement in CHEESE: liquidity (weighted highest), holdings, faucet staking, NFTs, account and key age, and .cheese/.chz names.</>,
          <>Six marks, from 🪤 Warning to 🏆 Huge Respect. A * means some data couldn't be read.</>,
          <>Others only see your total; tap your own badge to see your breakdown.</>,
          <>It never confirms who someone is — use your own judgement.</>,
        ]} />
      </Section>

      <Section title="👑 Public room moderation">
        <p className={P}>👑 Owner → 🛡️ Admin → Member. <span className="font-semibold text-cheese">⭐ Founder</span> is a permanent badge for members present when a room is first listed (up to 8, owner included). Right-click or long-press a message for commands.</p>
        <Grid
          label="What each role can do"
          head={['Action', '👑 Owner', '🛡️ Admin', '⭐ Founder', 'Member']}
          rows={[
            ['Admit members, list or unlist', Y, N, N, N],
            ['Appoint admins', Y, N, N, N],
            ['Mute (15m–24h)', withCaveat('Anyone'), withCaveat('Not the owner'), N, N],
            ['Collapse a message', withCaveat('Anyone’s'), withCaveat('Not owner’s or founders’'), N, N],
            ['📌 Pin or unpin messages', Y, Y, N, N],
            ['Ban', withCaveat('Not founders'), N, N, N],
            ['🚩 Report a message', '—', withCaveat('To owner'), withCaveat('To owner + admins'), withCaveat('To owner + admins')],
            ['See the 72-hour edit log', Y, N, N, N],
          ]}
        />
        <Bullets items={[
          <>Messages sent during a mute stay hidden for good. Collapsed messages hide behind a notice.</>,
          <>A ban stops future messages; it can't take back what was already received.</>,
          <>Every app checks these rules itself, so no one can grant themselves powers.</>,
        ]} />
      </Section>

      <Section title="💰 Costs">
        <Grid
          label="Costs"
          head={['Action', 'Cost']}
          rows={[
            ['Text, replies, reactions, NFTs, links', 'Free while the shared daily budget lasts'],
            ['Paid message part', '0.0100 CHEESE fee + 0.0001 per recipient'],
            ['Ephemeral (Burner) Chat (proposal, accept, messages, reactions, ending)', 'Always a paid part, from your own wallet'],
            ['Join or rejoin request', '0.0101 CHEESE'],
            ['Messaging key', '500 CHEESE once'],
            ['Publish your key', '0.0100 CHEESE'],
            ['List a public room (admins only)', '100 CHEESE non-refundable fee'],
          ]}
        />
        <Bullets items={[
          <>Fees are split 80% nulled, 20% to xcheeseliqst, and pass straight through crypt.cheese — it never holds your CHEESE.</>,
          <>Anchor Fuel is off on CHEESECrypt for privacy, so you need your own CPU. Short? Rent some with <Link to="/powerup" className="text-cheese underline">CHEESEUp</Link>.</>,
        ]} />
      </Section>

      <Section title="⚖️ Your responsibility">
        <Bullets items={[
          <>You are responsible for what you send, publish or list, and for following your local laws.</>,
          <>CHEESEHub is software only: it can't read, store, delete or recover your messages or keys.</>,
          <>Report a public room with 🚩 Report, in the <a href={REPORT_URL} target="_blank" rel="noopener noreferrer" className="text-cheese underline">CHEESE Telegram group</a>, or at <a href="mailto:cheesehub@protonmail.com" className="text-cheese underline">cheesehub@protonmail.com</a>.</>,
          <>Read the full <Link to="/terms" className="text-cheese underline">Terms of Use</Link>.</>,
        ]} />
      </Section>
    </>
  );
}

export function CryptAbout({ children }: { children: ReactNode }) {
  return (
    <DappAbout
      title="CHEESECrypt"
      introduction="Encrypted messaging on WAX for friends, private groups and public rooms. Only your chat can read what you say; who messaged whom and when stays public on chain."
      sections={[]}
      extra={<AboutBody />}
    >
      {children}
    </DappAbout>
  );
}
