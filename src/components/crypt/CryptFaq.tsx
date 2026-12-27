import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

function FurtherReading({ children }: { children: ReactNode }) {
  return <p className="text-xs leading-relaxed text-muted-foreground"><span className="font-medium text-foreground">Further reading:</span> {children}</p>;
}

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" className="text-cheese underline underline-offset-2">{children}</a>;
}

type FaqEntry = {
  id: string;
  question: string;
  answer: ReactNode;
};

type FaqGroup = {
  id: string;
  title: string;
  entries: FaqEntry[];
};

const faqGroups: FaqGroup[] = [
  {
    id: 'basics',
    title: '1. The basics',
    entries: [
      {
        id: 'who-can-read',
        question: 'Who can read my messages?',
        answer: (
          <>
            <p>Only someone holding the relevant messaging or room key can decrypt the content. Messages are encrypted in your browser before they are sent; CHEESEHub, block producers and history servers normally handle ciphertext rather than readable text.</p>
            <p>Recipients can still copy or share what they read. A compromised device, wallet, private key or privileged browser extension can also expose messages, while account and timing metadata may remain public.</p>
            <FurtherReading><ExternalLink href="https://tweetnacl.js.org/#/box">TweetNaCl box cryptography</ExternalLink>, or open <strong className="font-medium text-foreground">About → TweetNaCl cryptography</strong>.</FurtherReading>
          </>
        ),
      },
      {
        id: 'blockchain-tradeoffs',
        question: 'What are the advantages and disadvantages of a blockchain messenger?',
        answer: (
          <>
            <p><strong className="font-medium text-foreground">Advantages:</strong> no phone number or CHEESEHub chat-history database is required, encrypted messages can be retrieved through public WAX infrastructure, and your keys stay under your control rather than in CHEESEHub’s custody.</p>
            <p><strong className="font-medium text-foreground">Trade-offs:</strong> transactions need WAX resources and sometimes CHEESE fees; account, timing and size metadata can be public; chain records cannot be erased; and lost keys cannot be reset by a support team. You also depend on working node and history providers.</p>
          </>
        ),
      },
      {
        id: 'delete-edit',
        question: 'Can messages be deleted or edited?',
        answer: (
          <>
            <p>Original chain records cannot be deleted. You can edit your own message for 24 hours, but that creates an authenticated replacement for compatible apps to display; the original ciphertext remains in historical blocks.</p>
            <p>Ephemeral (Burner) Chats overwrite their one-use session keys when the chat ends, so the app no longer has the keys for earlier messages. The ciphertext still remains on chain, and recipients may have copied or photographed the text.</p>
          </>
        ),
      },
      {
        id: 'rain',
        question: 'How does Cheese Rain work, and how do recipients notice it?',
        answer: (
          <>
            <p>In a room, /rain 50 4 shares 50 CHEESE between the last four unique eligible chatters, excluding you. There is no time cutoff. Use /rain 50 hole 4 or /rain 50 xcheese 4 for HOLE or xCHEESE; token names are case-insensitive.</p>
            <p>Review the recipients before approving direct wallet-to-wallet payments. There is no claim pot or CHEESEHub custody. The typed command is posted before the completed rain card in the same transaction, so a failed rain cannot publish a success card.</p>
            <p>Recipients get the blue @ alert for an unseen rain card; pressing it jumps to the card. Account names on the card are not clickable. Payments, recipient accounts and amounts remain public on WAX, even when the room uses a shared key.</p>
          </>
        ),
      },
      {
        id: 'cost',
        question: 'How much does CHEESECrypt cost to use?',
        answer: (
          <>
            <p>Creating a messaging key costs 500 CHEESE once. Ordinary messages are free while the shared daily sponsor budget lasts; otherwise a paid part costs 0.0100 CHEESE plus 0.0001 CHEESE per recipient. Ephemeral (Burner) Chat actions always use paid parts.</p>
            <p>You also need enough of your own WAX CPU and NET. <Link to="/powerup" className="text-cheese underline underline-offset-2">CHEESEUp</Link> can rent additional resources. The Info guide’s Costs table lists join requests, key publishing and public-room listings.</p>
          </>
        ),
      },
    ],
  },
  {
    id: 'privacy',
    title: '2. Privacy, metadata & network security',
    entries: [
      {
        id: 'ip-address',
        question: 'Does CHEESECrypt hide my IP address?',
        answer: (
          <>
            <p>Not by default. A directly connected node or media gateway can see your IP address. The optional local Tor helper v1.9 routes supported history, account, NFT and transaction requests through Tor when saved as your only server. With “Anchor through Tor” ticked, this browser’s Anchor request and reply link also use the helper, without a direct fallback.</p>
            <p>Anchor’s own app connection is separate: the Windows partial launcher does not put its relay on Tor. Keep a whole-device VPN connected on the device running Anchor. Website loading, external links and video playback are also outside the helper; their network path depends on your VPN or other device setup. Neither Tor nor a VPN hides public WAX activity or guarantees anonymity.</p>
            <p>For site-wide analytics, browser storage, hosting and third-party requests, read the <Link to="/privacy" className="text-cheese underline underline-offset-2">CHEESEHub Privacy Policy</Link>.</p>
            <FurtherReading><ExternalLink href="https://www.torproject.org/">The Tor Project</ExternalLink>, or open <strong className="font-medium text-foreground">Set up Anchor through Tor → VPN, Tor & Anchor setup</strong>.</FurtherReading>
          </>
        ),
      },
      {
        id: 'anchor-privacy-setup',
        question: 'How do I protect my IP address when signing with Anchor?',
        answer: (
          <>
            <p>Open “Set up Anchor through Tor” before sign-in or from Privacy. Follow the guide: connect your VPN → connect Tor Browser → start helper v1.9 → open Anchor with the Windows partial launcher (normally on Mac) → save the helper as your only server → tick Anchor through Tor → Check now → sign in.</p>
            <p>The checkbox is unticked by default and remembers your choice. When enabled, this browser’s Anchor wallet link uses Tor; a missing helper blocks wallet requests instead of sending directly. The partial launcher is an extra, not a replacement for a VPN: Anchor’s own relay connection remains outside Tor, and the launcher’s exact traffic coverage has not been verified on a real Windows PC.</p>
            <p>Use a VPN covering the whole device, not just a browser extension. Start it before Anchor and keep it connected throughout; Anchor on a phone needs protection on that phone. CHEESECrypt cannot start or detect your VPN, and CHEESEHub runs no VPN or traffic relay.</p>
          </>
        ),
      },
      {
        id: 'privacy-checks',
        question: 'How can I check whether the privacy setup is working?',
        answer: (
          <>
            <p>Save the helper with “Test & save helper”, tick Anchor through Tor, then press “Check now”. The helper result checks wallet-link support; the second result confirms a test message went to Anchor’s relay and came back through your helper at that moment.</p>
            <p>These checks do not inspect Anchor’s own traffic, verify your VPN or prove the route of a particular sent message. Check the VPN app on the device running Anchor; verifying its actual traffic needs a local network inspection. A checked box, open Tor port or successful blockchain transaction alone is not proof that everything is concealed.</p>
            <p>Keep the VPN, Tor and helper running. If a transaction response is lost, check its transaction ID before retrying—it may already be on-chain. Do not send another message merely to test a failed connection.</p>
          </>
        ),
      },
      {
        id: 'public-private',
        question: 'What is visible on the public blockchain versus what is private?',
        answer: (
          <>
            <p><strong className="font-medium text-foreground">Encrypted:</strong> message text, replies, reactions, shared NFT references and protected group details.</p>
            <p><strong className="font-medium text-foreground">Public:</strong> the authorizing WAX account, transaction time and ID, fees, encrypted bytes and part counts. Direct delivery names recipients and separate group copies can reveal likely participants. Stealth Delivery and shared-key room text go to eosio.null without naming the friend or room members; earlier direct records and tips or rain payments still name accounts. Encryption protects content; it does not make the transaction graph disappear.</p>
          </>
        ),
      },
      {
        id: 'stealth',
        question: 'What is Stealth Delivery?',
        answer: (
          <p>In a private chat with Stealth Delivery enabled, messages are addressed to <code className="text-foreground">eosio.null</code> instead of naming your friend as the transfer recipient. Your friend’s app finds messages it can open in shared CHEESECrypt activity. An observer still sees your account, the time and the size; earlier direct messages and other shared activity are not retroactively hidden.</p>
        ),
      },
      {
        id: 'on-device-translation',
        question: 'Can CHEESECrypt translate messages without sending them away?',
        answer: (
          <>
            <p>Yes. Privacy → On-device translation sets your preferred language and optional auto-translation (off by default). Ordinary decrypted text also has a manual Translate action. The original stays visible above a labelled translation, and you can correct a wrong detected language.</p>
            <p>A supported browser may use its built-in on-device translator. Otherwise, including on Firefox and Safari, explicitly approved OPUS-MT language packs run locally in a background worker. Each English↔language direction is about 90–123 MB and is cached for offline use; two packs can translate another pair through English. Hugging Face receives the pack request, your IP address and language pair, never message text. Those downloads are outside the Tor helper, and an unreachable exclusive helper blocks them.</p>
            <p>Translations stay in the open page's memory and disappear on lock. Unsupported pairs or failures keep the original text; CHEESECrypt never falls back to cloud text translation. Translations can be inaccurate, so check the original and do not rely on a translation alone for money or safety.</p>
          </>
        ),
      },
      {
        id: 'media-loading',
        question: 'Can I stop NFT media loading automatically?',
        answer: (
          <p>Yes. In Privacy → Media loading, turn on “Click to load media”. NFT pictures, details and wallet previews then wait for your click; sound effects never autoplay while it is on. Local pixel avatars stay visible. It is off by default on this device, and does not change YouTube’s explicit-play, mirrors-only rule or your Tor helper routing. Loading can still reveal content and timing to a gateway, and your IP on a direct connection.</p>
        ),
      },
      {
        id: 'text-only',
        question: 'Why is CHEESECrypt strictly text-only?',
        answer: (
          <p>This avoids carrying user-uploaded files, voice recordings and permanent user-made media on chain. Pictures, music and sound effects are references to existing third-party-hosted WAX NFTs; video is a YouTube link. Those third-party requests can have their own privacy risks, and YouTube playback requires an explicit play choice and uses private mirrors only. If mirrors fail, the video does not play; there is no direct YouTube fallback. Mirrors still see connection information, and using one is not a guarantee about its own third-party connections.</p>
        ),
      },
    ],
  },
  {
    id: 'cryptography',
    title: '3. Cryptography, trust & keys',
    entries: [
      {
        id: 'tweetnacl-choice',
        question: 'Why does CHEESECrypt use TweetNaCl, and are upgrades planned?',
        answer: (
          <>
            <p>TweetNaCl provides a small, open-source implementation of established encryption tools that run locally in your browser. Its JavaScript implementation has undergone an independent security audit. The age of a library alone does not tell you whether its encryption is secure; an audit of the library is not an audit of CHEESECrypt’s complete messaging protocol.</p>
            <p>It is a low-level cryptography library, not a complete secure messenger. Its documented limits include no secret-key commitment (a specially constructed ciphertext can be valid under different keys) and no guarantee of constant-time execution or complete memory erasure in JavaScript. CHEESECrypt’s masked keys and lock controls are best-effort safeguards, not a cure for those limits.</p>
            <p>CHEESECrypt is keeping TweetNaCl for now. An encryption upgrade is being considered as part of the privacy and security roadmap.</p>
            <FurtherReading><ExternalLink href="https://github.com/dchest/tweetnacl-js#readme">TweetNaCl documentation, audit and security considerations</ExternalLink>.</FurtherReading>
          </>
        ),
      },
      {
        id: 'private-key-storage',
        question: 'How are my private messaging keys protected on my device?',
        answer: (
          <>
            <p>All messaging keys must be wallet-locked before use. Your private messaging key is encrypted in your browser using TweetNaCl secretbox (XSalsa20-Poly1305), with a 256-bit key derived using SHA-256 from an Anchor wallet signature, a random salt and a CHEESECrypt-specific label. Setup verifies two matching signatures and checks that the locked file reopens correctly; unlocking later needs the same signing key.</p>
            <p>Locked backups contain encrypted secrets, not a plain private key. Retired messaging keys and any Quantum Shield seed and session secrets are also sealed under the active messaging secret. New key setups include Quantum Shield material; older keys may need the upgrade. This storage protection applies to private messaging keys, not just public-room keys.</p>
            <p>While unlocked, secret keys are kept in masked memory and opened briefly for cryptographic operations. Panic Lock and idle auto-lock overwrite these handles on a best-effort basis. This does not guarantee erasure of browser or OS traces, or protect an unlocked, compromised device.</p>
            <FurtherReading><ExternalLink href="https://tweetnacl.js.org/#/secretbox">TweetNaCl secretbox encryption</ExternalLink>.</FurtherReading>
          </>
        ),
      },
      {
        id: 'curve-broken',
        question: 'Is elliptic-curve encryption such as Curve25519 already broken?',
        answer: (
          <>
            <p>There is no public evidence of a practical classical break of Curve25519, and rumours on social media are not proof. A sufficiently capable future quantum computer running Shor’s algorithm would threaten Curve25519 and similar classical public-key systems.</p>
            <p>That future risk is why Quantum Shield adds a post-quantum layer to direct chats with a completed shield handshake and to shared-key delivery in rooms that require it. Having shield material in your locked key file does not automatically shield every conversation or earlier message.</p>
            <FurtherReading><ExternalLink href="https://cr.yp.to/ecdh.html">Daniel J. Bernstein’s Curve25519 overview</ExternalLink>.</FurtherReading>
          </>
        ),
      },
      {
        id: 'quantum-shield',
        question: 'What is Quantum Shield, and how does ML-KEM help?',
        answer: (
          <>
            <p>Quantum Shield is not limited to public rooms. It combines ML-KEM-768 and Curve25519 shared secrets using HKDF-SHA256 to derive a hybrid messaging key. ML-KEM-768 is NIST’s FIPS 203 key-encapsulation standard; it adds a post-quantum layer rather than replacing wallet signing or the encryption used to store your private key.</p>
            <p><strong className="font-medium text-foreground">Private chats:</strong> both contacts must complete the experimental shield handshake before direct text uses the hybrid key. Open the private chat’s options and choose “Turn on Quantum Shield”. Without a completed link, ordinary chats still use classical encryption; older messages are not retroactively shielded.</p>
            <p><strong className="font-medium text-foreground">Public rooms:</strong> a room that requires Quantum Shield delivers its shared room key through each member’s hybrid link. That shared key protects room text and reactions; member lists, names and moderation notices remain outside this post-quantum protection.</p>
            <p>Quantum Shield is <strong className="font-medium text-foreground">experimental and not independently reviewed</strong>. It cannot stop a recipient or compromised device from revealing plaintext, and it does not make WAX account signing quantum-resistant.</p>
            <FurtherReading><ExternalLink href="https://csrc.nist.gov/pubs/fips/203/final">NIST FIPS 203: ML-KEM</ExternalLink>.</FurtherReading>
          </>
        ),
      },
      {
        id: 'respect',
        question: 'What is the Respect badge next to accounts?',
        answer: (
          <p>Respect is a client-side signal derived from public WAX activity, including CHEESE involvement, holdings, NFTs, account age, messaging-key age and eligible names. It can provide context about an account’s history, but it does not verify a real-world identity or prove that someone is trustworthy.</p>
        ),
      },
      {
        id: 'lost-device',
        question: 'What happens if I lose my device or Anchor key?',
        answer: (
          <p>CHEESEHub cannot reset a password or recover your messaging keys. Keep your locked backup and access to the same Anchor signing key; with those, you can load the backup on another device. A changed wallet signing key may not open an older backup, and losing the required keys can make old messages unreadable. Move Device can also copy your locked data to another trusted device.</p>
        ),
      },
    ],
  },
  {
    id: 'browser',
    title: '4. Browser-based versus traditional messengers',
    entries: [
      {
        id: 'browser-advantages',
        question: 'What are the browser-based advantages compared with Telegram, Signal or WhatsApp?',
        answer: (
          <>
            <p>CHEESECrypt encrypts and decrypts in your browser, needs no phone-number registration or app-store installation, and has no CHEESEHub-operated central chat-history database. Its static frontend can be hosted elsewhere while compatible clients use WAX as the message ledger.</p>
            <p>Telegram’s ordinary cloud chats are server-based rather than end-to-end encrypted; its Secret Chats are a separate mode. Signal and WhatsApp do provide end-to-end encryption but normally use phone-number registration. CHEESECrypt’s distinction is its WAX ledger and lack of a CHEESEHub account database—not a claim that every other messenger lacks encryption.</p>
            <p>A browser app still depends on trustworthy delivered code, a safe device and extensions, and its chosen network path.</p>
            <FurtherReading><ExternalLink href="https://telegram.org/faq#q-how-secure-is-telegram">Telegram’s security FAQ</ExternalLink> · <ExternalLink href="https://signal.org/legal/#privacy-policy">Signal’s privacy policy</ExternalLink>.</FurtherReading>
          </>
        ),
      },
      {
        id: 'forensics',
        question: 'How does CHEESECrypt reduce exposure after device seizure or forensic inspection?',
        answer: (
          <>
            <p>The app keeps decrypted chat state in the open tab rather than maintaining its own plaintext chat database. Panic Lock drops the decrypted view and session key, overwrites unlocked masked secrets on a best-effort basis, signs the wallet out and returns home. Messaging-key backups are wallet-locked rather than stored as plain private keys.</p>
            <p>This is not guaranteed forensic erasure. Browser or OS caches, swap, memory remnants, clipboard history, screenshots, extensions and malware may retain separate traces.</p>
          </>
        ),
      },
      {
        id: 'website-offline',
        question: 'What happens if CHEESEHub’s website goes offline?',
        answer: (
          <>
            <p>Your on-chain ciphertext and locked backup do not disappear with one website. However, reading and sending still require a compatible frontend plus working WAX node and history services.</p>
            <p>The open-source frontend can be hosted elsewhere; it is not a promise that every host or history provider will always be available. Keep your own locked backups and wallet access.</p>
            <FurtherReading><ExternalLink href="https://github.com/bewbzz/cheesehub">CHEESEHub source code</ExternalLink>.</FurtherReading>
          </>
        ),
      },
      {
        id: 'extensions',
        question: 'Can browser extensions or web scripts spy on my messages?',
        answer: (
          <p>Ordinary websites are isolated from pages on another origin, but an extension with permission to read and change the page can inspect decrypted text shown in CHEESECrypt. Device malware has even greater access. Use a clean browser profile, disable unnecessary extensions, install only trusted software and keep your browser updated.</p>
        ),
      },
      {
        id: 'multi-device',
        question: 'How does multi-device transfer work without a central server?',
        answer: (
          <p>Move Device uses encrypted QR frames or pasted transfer data protected by a one-time code. It copies your locked key envelope and local contacts/groups directly between your devices rather than uploading them to CHEESEHub cloud sync. Each device still needs its own wallet unlock and access to WAX nodes and history services for subsequent messages.</p>
        ),
      },
    ],
  },
  {
    id: 'safety',
    title: '5. Safety, blocking & reporting',
    entries: [
      {
        id: 'block-account',
        question: 'How do I block or unblock an account?',
        answer: (
          <>
            <p>Open a private chat’s options and choose “Block”, or block the account from its profile or an incoming message request. You can also open “Block List” in the sidebar and enter a WAX account; the “Blocked accounts” window lets you unblock it later.</p>
            <p>Blocking is free and local to this device. Messages and group messages from that account are skipped before decryption. It does not send an on-chain block, remove someone from a room, change your keys or erase anything they already received. Use the block list on each device where you want the filter.</p>
          </>
        ),
      },
      {
        id: 'remove-block-rotate',
        question: 'What is the difference between removing a friend, blocking and rotating keys?',
        answer: (
          <>
            <p><strong className="font-medium text-foreground">Remove friend:</strong> removes their local contact details and stops automatic friend-backup updates; chat history and rooms are kept. It cannot erase the copy of your public key on their device.</p>
            <p><strong className="font-medium text-foreground">Block:</strong> filters that account’s messages on this device without changing keys or making a transaction.</p>
            <p><strong className="font-medium text-foreground">Rotate key:</strong> explicitly creates a new messaging key and can notify remaining contacts, with wallet approvals and applicable fees. It is not triggered by friend removal. Someone who only knows the old public key cannot encrypt to the new key, but retained old keys may still open old-key traffic, and rooms can retain pinned older keys. Rotation does not revoke previous access or guarantee isolation; block unwanted accounts too.</p>
          </>
        ),
      },
      {
        id: 'report-message',
        question: 'How do I report a message inside a room?',
        answer: (
          <>
            <p>Open the message’s context menu (right-click on desktop) and choose “Report to admins”, where available. Room admins can use “Report to owner” to escalate. These are encrypted notifications to the room’s moderators, not automatic punishments or reports to CHEESEHub.</p>
            <p>Admins can mute members and collapse messages within their permissions; the owner can ban eligible members. Founder protections apply. Moderation changes what compatible clients display or deliver in future—it cannot delete historical chain records or erase copies people already hold.</p>
          </>
        ),
      },
      {
        id: 'report-room',
        question: 'How do I report a public room or its owner to CHEESEHub?',
        answer: (
          <>
            <p>Open the public room’s options and choose “Report group”. Select a reason in the report window and approve the 0.0001 CHEESE report transaction. The window also offers the official Telegram group and an email option.</p>
            <p>The in-app report records your WAX account, the room reference and a fixed reason code publicly on chain—not private chat text or free-form evidence. It goes to CHEESEHub admins, separately from reports to the room’s own moderators. A report does not automatically hide a room; an admin can suppress its Discover listing, but cannot delete chain history or revoke membership and keys.</p>
          </>
        ),
      },
    ],
  },
];

export function CryptFaq({ children }: { children: ReactNode }) {
  return (
    <Dialog>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent className="flex max-h-[85dvh] w-[calc(100%-2rem)] max-w-3xl flex-col overflow-hidden p-0">
        <DialogHeader className="border-b border-cheese/20 p-5 pr-12 text-left sm:p-6 sm:pr-12">
          <DialogTitle className="flex items-center gap-2 text-cheese"><span aria-hidden="true">❓</span> CHEESECrypt FAQ</DialogTitle>
          <DialogDescription>
            Short answers about encryption, public metadata, keys, costs, blocking, reporting and CHEESECrypt’s browser-based design.
          </DialogDescription>
        </DialogHeader>
        <div className="overflow-y-auto px-5 py-5 sm:px-6">
          <div className="space-y-7">
            {faqGroups.map((group) => (
              <section key={group.id} aria-labelledby={`faq-${group.id}`}>
                <h3 id={`faq-${group.id}`} className="mb-2 text-base font-semibold text-cheese">{group.title}</h3>
                <Accordion type="single" collapsible className="rounded-lg border border-cheese/20 px-4">
                  {group.entries.map((entry) => (
                    <AccordionItem key={entry.id} value={entry.id} className="border-cheese/15 last:border-b-0">
                      <AccordionTrigger className="gap-4 text-left text-sm font-semibold text-foreground hover:text-cheese hover:no-underline">
                        {entry.question}
                      </AccordionTrigger>
                      <AccordionContent className="space-y-3 pr-2 text-sm leading-relaxed text-muted-foreground">
                        {entry.answer}
                      </AccordionContent>
                    </AccordionItem>
                  ))}
                </Accordion>
              </section>
            ))}
          </div>
          <p className="mt-6 rounded-md border border-cheese/20 bg-cheese/5 p-3 text-xs leading-relaxed text-muted-foreground">
            Privacy tools reduce exposure; they do not guarantee anonymity, recovery, deletion or protection from a compromised device. Use CHEESECrypt lawfully and keep independent backups of anything you cannot afford to lose.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
