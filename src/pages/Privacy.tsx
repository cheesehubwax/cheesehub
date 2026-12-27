import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Layout } from "@/components/Layout";

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-cheese underline underline-offset-2 hover:text-cheese/80"
    >
      {children}
    </a>
  );
}

function PolicySection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold text-cheese">{title}</h2>
      {children}
    </section>
  );
}

const paragraphClass = "text-sm leading-relaxed text-muted-foreground";
const listClass = "list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground";

export default function Privacy() {
  return (
    <Layout>
      <div className="container max-w-3xl space-y-8 py-12">
        <div className="space-y-3">
          <h1 className="text-3xl font-bold text-cheese">Privacy Policy</h1>
          <p className="text-sm text-muted-foreground">Last updated: December 2026</p>
          <p className={paragraphClass}>
            This policy explains what information CHEESEHub handles, what remains on your device, what becomes public on WAX, and which independent services receive requests when you use the site. It applies to the public CHEESEHub frontend deployed on GitHub Pages, including CHEESECrypt. Independent wallets, blockchain nodes, media hosts and linked websites have their own policies.
          </p>
        </div>

        <PolicySection title="1. CHEESEHub’s client-side approach">
          <p className={paragraphClass}>
            CHEESEHub is a static, browser-based interface to public blockchain data and independently deployed smart contracts. It has no CHEESEHub account-registration system and does not ask for your name, email address or phone number. It does not operate a central chat-history, portfolio or user-profile database.
          </p>
          <p className={paragraphClass}>
            CHEESEHub does not add its own analytics scripts, tracking beacons, behavioural advertising trackers or marketing cookies to the public site. This does not mean that no information is processed: GitHub Pages receives hosting requests, and blockchain, wallet, media and other third-party services receive the requests described below.
          </p>
        </PolicySection>

        <PolicySection title="2. Wallet connections and public blockchain data">
          <p className={paragraphClass}>
            You can browse much of CHEESEHub without connecting a wallet. If you connect Anchor or WAX Cloud Wallet, the interface receives your public WAX account name and permission details so it can display account data and prepare transactions for you to review. Your wallet handles authentication and signing; CHEESEHub does not take custody of your wallet private keys.
          </p>
          <p className={paragraphClass}>
            When you authorise a transaction, its public record can include your account, other accounts, the action, token amounts, fees, timestamp, transaction ID and any public memo or listing. CHEESECrypt ciphertext and delivery metadata are recorded on WAX. Creating a messaging key does not automatically publish it. Blockchain records are broadly accessible and may be copied or indexed by anyone.
          </p>
          <p className={paragraphClass}>
            <strong className="text-foreground">Publish key:</strong> choosing “Publish key on chain” creates a dedicated public-key record associated with your WAX account. CHEESECrypt’s account-name search uses these dedicated records to find messaging keys.
          </p>
          <p className={paragraphClass}>
            <strong className="text-foreground">Public room listing:</strong> listing a room records the room’s public details and the owner’s public messaging key used for join requests. This is a separate disclosure, not a dedicated “Publish key” record. CHEESECrypt’s account-name search does not use room listings to find keys, but anyone inspecting the public listing can obtain the included key. Neither action publishes your private messaging key.
          </p>
          <p className={paragraphClass}>
            <strong className="text-foreground">Blockchain records cannot be edited or erased by CHEESEHub.</strong> A message edit, deleted local chat, removed listing or ended Ephemeral (Burner) Chat does not remove the original transaction or ciphertext from historical blocks. Do not publish or transact anything you are not willing to make permanently public.
          </p>
        </PolicySection>

        <PolicySection title="3. Information stored in your browser and on your device">
          <p className={paragraphClass}>
            CHEESEHub uses functional browser storage rather than marketing cookies. Depending on the features you use, localStorage, sessionStorage and IndexedDB can hold:
          </p>
          <ul className={listClass}>
            <li>your accepted Terms version, wallet session handles, interface preferences and temporary page-routing state;</li>
            <li>reconstructible token, NFT, price, history and endpoint caches;</li>
            <li>CHEESEFolio’s imported or downloaded transaction history, scan progress and custom portfolios;</li>
            <li>CHEESECrypt settings, contacts, groups, receipts and wallet-locked messaging-key envelopes; and</li>
            <li>short-lived CHEESECrypt Instant Messaging credentials in the open tab’s session storage.</li>
          </ul>
          <p className={paragraphClass}>
            If you explicitly choose a folder or export a backup, supported browsers can also write CHEESECrypt’s locked key files, friend data or other exports to that location. Saved messaging secrets are intended to remain wallet-locked; decrypted chat state is not maintained as a CHEESEHub plaintext chat database. Wallet private keys remain the responsibility of your wallet.
          </p>
          <p className={paragraphClass}>
            This information stays in your browser or chosen folder until you clear it, the feature removes it, or your browser or operating system deletes it. Clearing site data can remove local history, settings and access to encrypted content. Keep independent locked backups. Browser, extension, operating-system and device backups are outside CHEESEHub’s control.
          </p>
        </PolicySection>

        <PolicySection title="4. GitHub Pages hosting and request logs">
          <p className={paragraphClass}>
            The public CHEESEHub site is served by GitHub Pages. When your browser requests the site, GitHub receives ordinary connection information such as your IP address, requested URL, browser details and request time. GitHub may process and retain this information under its own policies, including for security and service operation. See <ExternalLink href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">GitHub’s privacy statement</ExternalLink>.
          </p>
          <p className={paragraphClass}>
            CHEESEHub does not operate GitHub’s hosting servers or control GitHub’s logs. A self-hosted or independently hosted copy is operated by whoever provides that copy, whose own hosting arrangements and policies apply.
          </p>
        </PolicySection>

        <PolicySection title="5. WAX nodes, history services and public APIs">
          <p className={paragraphClass}>
            To display balances, NFTs, transactions, prices and other chain data, your browser contacts independent service providers. These include public WAX RPC and Hyperion history nodes, AtomicAssets and AtomicHub services, LightAPI, Alcor, TacoSwap, Defibox, NFTHive, WaxDAO-related services, endpoint-health providers and public market-data APIs. CHEESEHub may try more than one provider when a service is unavailable.
          </p>
          <p className={paragraphClass}>
            Those providers can receive your IP address, browser request details and the public data needed to answer a query, such as a WAX account, transaction ID, token, NFT asset or pool. A provider could associate repeated requests from the same connection. CHEESEHub does not control their logs, retention or subsequent use of that information.
          </p>
          <p className={paragraphClass}>
            CHEESECrypt’s optional device-local helper can route supported requests through your own Tor setup, but it does not cover every website, wallet or media connection. An open helper port alone does not prove that Tor is connected.
          </p>
        </PolicySection>

        <PolicySection title="6. NFTs, banner images, video and external links">
          <p className={paragraphClass}>
            CHEESECrypt offers an optional “Click to load media” control under Privacy → Media loading, off by default. When enabled, NFT pictures, details and wallet NFT previews wait for your click, and sound effects do not autoplay. Pixel avatars are drawn locally. Clicking retains your existing helper routing; it can still reveal content identifiers and request timing to a gateway, and your IP address on direct connections. This cannot undo earlier requests or eliminate all tracking risk.
          </p>
          <p className={paragraphClass}>
            NFT artwork, audio, video and banner advertisements can be loaded from AtomicHub, public IPFS gateways, user-linked hosts or other third-party media services. Those requests expose ordinary connection information to the host serving the content. Public IPFS content may also be copied or pinned by other parties. Third-party embeds and sites may use their own cookies or browser storage under their own policies.
          </p>
          <p className={paragraphClass}>
            YouTube playback is initiated only after you choose to play. CHEESECrypt uses independent Invidious or Piped mirrors only, with no direct YouTube playback option or fallback. If the mirrors cannot play a video, it remains unavailable. A mirror still receives your IP address and video request; using a mirror is not a guarantee about its own third-party connections. The farm tutorial similarly loads YouTube’s player only after its play control is used. Opening an external link is a separate interaction with that website.
          </p>
        </PolicySection>

        <PolicySection title="7. Wallets, Greymass Fuel and the Alcor bridge">
          <p className={paragraphClass}>
            Anchor, WAX Cloud Wallet and Greymass Fuel are independent services. Connecting or signing can share your public account, requested transaction and network information with the relevant wallet or resource provider. Review the transaction in your wallet and the provider’s own terms and privacy information before approving it.
          </p>
          <p className={paragraphClass}>
            Opening ALCORBridge and accepting its confirmation loads an Alcor-operated embedded widget. Alcor then receives the connection information and bridge details needed to provide that service, including any recipient account or deposit request you submit. Its bridge history and deposit-address features also use Alcor’s API. CHEESEHub does not receive custody of bridged funds through this interface.
          </p>
        </PolicySection>

        <PolicySection title="8. CHEESECrypt on-device translation">
          <p className={paragraphClass}>
            Optional manual and automatic translation runs only after supported messages are decrypted. Translation uses the browser's built-in on-device translator when available, or explicitly approved OPUS-MT language packs running locally in a background worker on browsers including Firefox and Safari. Original text stays visible; translated text is held in the open page rather than saved as a translation history.
          </p>
          <p className={paragraphClass}>
            A missing downloadable language direction requires a separate approval and is approximately 90–123 MB. Hugging Face receives the model request, ordinary connection information such as your IP address, and the requested language pair; message text is not included in model downloads or sent to a cloud translation service. Model files are cached for offline use until browser data is cleared. These downloads are not routed through CHEESECrypt's Tor helper, and an unreachable exclusive helper blocks a new download. A whole-device VPN is required if you want that download's network path covered.
          </p>
          <p className={paragraphClass}>
            Unsupported pairs, unavailable models and failed translations leave the original message in place. There is no cloud plaintext fallback. Machine translation can be wrong and should not be the sole basis for financial or safety decisions.
          </p>
        </PolicySection>

        <PolicySection title="9. CHEESECrypt message content and metadata">
          <p className={paragraphClass}>
            CHEESECrypt encrypts and decrypts supported message content in your browser. CHEESEHub operates no message server or central message database and has no master key for reading private messages. Recipients, their devices and anyone they share content with can still retain or disclose plaintext.
          </p>
          <p className={paragraphClass}>
            Encryption does not hide everything. The authorising account, transaction time and ID, fees, ciphertext size and part counts are public; recipients or recipient fanout can also be visible depending on the delivery method. Public nodes can observe account-related lookups unless you use a supported private network path. Privacy features reduce exposure but do not guarantee anonymity, delivery, recovery, deletion or protection from a compromised device.
          </p>
        </PolicySection>

        <PolicySection title="10. Retention, deletion and your choices">
          <ul className={listClass}>
            <li><strong className="text-foreground">On your device:</strong> use the feature’s clear or removal controls, delete your locked backups where appropriate, or clear the site’s browser data. Keep a backup first if you may need the information later.</li>
            <li><strong className="text-foreground">On WAX:</strong> CHEESEHub cannot delete, recall or rewrite historical transactions, ciphertext or account names. Dedicated key publications and public room listings (including their embedded public keys) also remain in history; unlisting a room does not erase its earlier listing.</li>
            <li><strong className="text-foreground">At third parties:</strong> retention and deletion are governed by the relevant wallet, host, node, media or API provider. A request to CHEESEHub cannot remove data held independently by them.</li>
            <li><strong className="text-foreground">Network exposure:</strong> you can avoid optional embeds and external links, use a trusted network or VPN, or configure CHEESECrypt’s supported local Tor helper. These choices have limitations and do not erase existing records.</li>
          </ul>
          <p className={paragraphClass}>
            Privacy rights vary by jurisdiction and depend on who holds the data. CHEESEHub cannot fulfil a request to change immutable chain history or another provider’s records. You may need independent legal advice about the rights that apply where you live.
          </p>
        </PolicySection>

        <PolicySection title="11. Security, updates and contact">
          <p className={paragraphClass}>
            No software or network path is guaranteed secure. Protect your wallet and device, keep locked backups, use a clean browser profile and review every transaction. CHEESEHub cannot recover lost wallet or messaging keys and cannot decrypt messages for you.
          </p>
          <p className={paragraphClass}>
            This policy may change when the site, hosting or integrated services change. The revision date above shows the current version. Questions can be raised through the <ExternalLink href="https://t.me/cheeseonwaxofficial">official CHEESE Telegram group</ExternalLink>. Do not post private keys, unlocked messaging backups or other sensitive material there.
          </p>
          <p className={paragraphClass}>
            Also read the <Link to="/terms" className="text-cheese underline underline-offset-2 hover:text-cheese/80">Terms of Use</Link> and <Link to="/disclaimer" className="text-cheese underline underline-offset-2 hover:text-cheese/80">Disclaimer</Link>.
          </p>
        </PolicySection>
      </div>
    </Layout>
  );
}
