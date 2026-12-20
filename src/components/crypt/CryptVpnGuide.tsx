import type { ReactNode } from 'react';

/** Outside links: on CHEESECrypt the page-wide link warning pauses on each one before anything is contacted. */
function Out({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer" className="text-cheese underline underline-offset-2">{children}</a>;
}

/**
 * Guidance only: a web page cannot start, connect or detect a VPN, and CHEESEHub neither runs nor
 * relays one. Provider lines repeat what each company published about its own free plan
 * (read December 2026) and are worded as their statements, never as something CHEESEHub checked.
 */
export function CryptVpnGuide() {
  return <details className="rounded-md border border-border p-2">
    <summary className="cursor-pointer font-semibold text-foreground">🛡️ Cover the Anchor app with a VPN (free options)</summary>
    <div className="mt-2 space-y-2">
      <p>A VPN app sends every program on the computer, Anchor included, through the VPN company's servers. Anchor's relay and WAX servers then see the VPN's internet address instead of yours. The VPN company sees your real address and which services you connect to instead, so you are trusting that company.</p>
      <p className="text-foreground">This page cannot start, connect or detect a VPN (browsers do not allow it), so there is no reminder. Anchor connects to its relay the moment it opens: switch the VPN on yourself <strong>before</strong> opening Anchor and leave it on the whole time Anchor is open.</p>
      <div>
        <p className="font-semibold text-foreground">Compare free options on their official pages</p>
        <ul className="list-disc space-y-1 pl-4">
          <li><span className="text-foreground">Proton VPN Free:</span> <Out href="https://protonvpn.com/free-vpn">Free plan</Out> · <Out href="https://protonvpn.com/privacy-policy">Privacy policy</Out></li>
          <li><span className="text-foreground">Windscribe Free:</span> <Out href="https://windscribe.com/features/use-for-free">Free plan</Out> · <Out href="https://windscribe.com/privacy">Privacy policy</Out></li>
        </ul>
        <p className="mt-1">Read the current data limits, device limits and privacy policy before choosing. Install and connect the provider's app yourself; CHEESECrypt does not connect it for you.</p>
      </div>
      <p>CHEESEHub is not connected to, paid by or responsible for these companies, has not checked their claims, and does not run a VPN or pass anyone's traffic through its own servers. A VPN does not make you anonymous: your WAX account, the time of each transaction and the public record stay visible. VPNs are restricted or banned in some countries; this is not legal advice.</p>
    </div>
  </details>;
}
