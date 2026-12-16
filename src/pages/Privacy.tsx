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
            This policy explains what information CHEESEHub handles, what remains on your device, what becomes public on WAX, and which independent services receive requests when you use the site. It applies to the CHEESEHub frontend, including CHEESECrypt. Independent wallets, blockchain nodes, media hosts and linked websites have their own policies.
          </p>
        </div>

        <PolicySection title="1. CHEESEHub’s client-side approach">
          <p className={paragraphClass}>
            CHEESEHub is a static, browser-based interface to public blockchain data and independently deployed smart contracts. It has no CHEESEHub account-registration system and does not ask for your name, email address or phone number. It does not operate a central chat-history, portfolio or user-profile database.
          </p>
          <p className={paragraphClass}>
            The application code does not include its own behavioural advertising trackers. This does not mean that nothing is measured: the Lovable-hosted published deployment uses Lovable visitor analytics as described below, hosting providers process network requests, and third-party content can contact external services.
          </p>
        </PolicySection>

        <PolicySection title="2. Wallet connections and public blockchain data">
          <p className={paragraphClass}>
            You can browse much of CHEESEHub without connecting a wallet. If you connect Anchor or WAX Cloud Wallet, the interface receives your public WAX account name and permission details so it can display account data and prepare transactions for you to review. Your wallet handles authentication and signing; CHEESEHub does not take custody of your wallet private keys.
          </p>
          <p className={paragraphClass}>
            When you authorise a transaction, its public record can include your account, other accounts, the action, token amounts, fees, timestamp, transaction ID and any public memo or listing. CHEESECrypt ciphertext, messaging public keys, public room listings and delivery metadata are also recorded on WAX. Blockchain records are broadly accessible and may be copied or indexed by anyone.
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

        <PolicySection title="4. Lovable visitor analytics">
          <p className={paragraphClass}>
            On the Lovable-hosted published site, Lovable’s analytics uses no cookies, stores nothing on the visitor’s device, doesn’t keep IP addresses and doesn’t identify visitors. Lovable collects this data for us. <ExternalLink href="https://lovable.dev/privacy">Lovable’s privacy policy</ExternalLink> explains how it handles it. The editor preview is not counted.
          </p>
          <p className={paragraphClass}>
            It records the pages visited, where visitors came from, their country, browser, operating system and device type, how long they stay, how fast pages load, errors, and which buttons and links they click. Detailed data is kept for 90 days and daily summaries for a year.
          </p>
          <p className={paragraphClass}>
            We record clicks and other actions for every visitor, unless your browser sends a Global Privacy Control signal.
          </p>
          <p className={paragraphClass}>
            We count basic visit statistics for every visitor: pages visited, time on page, page speed and errors. This uses no cookies and doesn’t identify you.
          </p>
        </PolicySection>

        <PolicySection title="5. Hosting and the strictly necessary hosting cookie">
          <p className={paragraphClass}>
            Our hosting provider sets one strictly necessary cookie. It makes sure every page you load comes from the same version of the site. It holds no information about you and expires within 7 days.
          </p>
          <p className={paragraphClass}>
            CHEESEHub can also be deployed through GitHub Pages or another static host. The host serving the page receives ordinary connection information such as your IP address, requested URL, browser details and request time, and may keep its own security or access logs. For GitHub-hosted copies, see <ExternalLink href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">GitHub’s privacy statement</ExternalLink>. A self-hosted or independently hosted copy is operated by whoever provides that copy.
          </p>
        </PolicySection>

        <PolicySection title="6. WAX nodes, history services and public APIs">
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

        <PolicySection title="7. NFTs, banner images, video and external links">
          <p className={paragraphClass}>
            NFT artwork, audio, video and banner advertisements can be loaded from AtomicHub, public IPFS gateways, user-linked hosts or other third-party media services. Those requests expose ordinary connection information to the host serving the content. Public IPFS content may also be copied or pinned by other parties. Third-party embeds and sites may use their own cookies or browser storage under their own policies.
          </p>
          <p className={paragraphClass}>
            YouTube playback is initiated only after you choose to play. CHEESECrypt offers independent Invidious or Piped mirrors first; a mirror still receives your IP address and video request. Choosing direct YouTube playback connects to Google after a specific warning. The farm tutorial similarly loads YouTube’s player only after its play control is used. Opening an external link is a separate interaction with that website.
          </p>
        </PolicySection>

        <PolicySection title="8. Wallets, Greymass Fuel and the Alcor bridge">
          <p className={paragraphClass}>
            Anchor, WAX Cloud Wallet and Greymass Fuel are independent services. Connecting or signing can share your public account, requested transaction and network information with the relevant wallet or resource provider. Review the transaction in your wallet and the provider’s own terms and privacy information before approving it.
          </p>
          <p className={paragraphClass}>
            Opening ALCORBridge and accepting its confirmation loads an Alcor-operated embedded widget. Alcor then receives the connection information and bridge details needed to provide that service, including any recipient account or deposit request you submit. Its bridge history and deposit-address features also use Alcor’s API. CHEESEHub does not receive custody of bridged funds through this interface.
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
            <li><strong className="text-foreground">On WAX:</strong> CHEESEHub cannot delete, recall or rewrite historical transactions, ciphertext, account names, public keys or listings.</li>
            <li><strong className="text-foreground">At third parties:</strong> retention and deletion are governed by the relevant wallet, host, node, media or API provider. A request to CHEESEHub cannot remove data held independently by them.</li>
            <li><strong className="text-foreground">Network exposure:</strong> you can avoid optional embeds and external links, use a trusted network or VPN, or configure CHEESECrypt’s supported local Tor helper. These choices have limitations and do not erase existing records.</li>
            <li><strong className="text-foreground">Analytics:</strong> a browser Global Privacy Control signal stops Lovable from recording clicks and other actions; basic cookie-free visit statistics remain as described above.</li>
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
