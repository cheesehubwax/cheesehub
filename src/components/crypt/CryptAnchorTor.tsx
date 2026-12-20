import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { checkHistoryEndpoint, cryptTorBroadcastEndpoint, saveCustomEndpoint, savePrivacyGateChoice, validateCustomEndpoint } from '@/lib/cryptNetworkPrivacy';
import { isLoopbackHelper } from '@/lib/cryptMediaProxy';
import { ANCHOR_TOR_EVENT, anchorTorRoute, checkRelayRoundTrip, loadAnchorTor, saveAnchorTor } from '@/lib/cryptAnchorTor';
import { CryptConfirmDialog } from './CryptConfirmDialog';
import { CryptVpnGuide } from './CryptVpnGuide';

const DOWNLOADS = `${import.meta.env.BASE_URL}downloads/`;
type Check = { helper: string | null; relay: string | null; ok: boolean };

function useAnchorTor(): boolean {
  const [on, setOn] = useState(loadAnchorTor);
  useEffect(() => {
    const sync = () => setOn(loadAnchorTor());
    window.addEventListener(ANCHOR_TOR_EVENT, sync);
    return () => window.removeEventListener(ANCHOR_TOR_EVENT, sync);
  }, []);
  return on;
}

/**
 * One shared setup panel for every entry point (before wallet connection, locked/key-setup screens,
 * Privacy settings) so wording and behaviour cannot drift. Device-local; the switch records a request,
 * and only "Check now" reports a live result, which is never stored.
 */
export function CryptAnchorTorPanel({ helperSetup = true }: { helperSetup?: boolean }) {
  const on = useAnchorTor();
  const [helper, setHelper] = useState(() => cryptTorBroadcastEndpoint());
  const [url, setUrl] = useState('http://localhost:8088');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const refresh = useCallback(() => setHelper(cryptTorBroadcastEndpoint()), []);

  const connectHelper = async () => {
    const v = validateCustomEndpoint(url);
    if (!isLoopbackHelper(v)) { setNote({ tone: 'bad', text: 'Use the helper address on this computer, normally http://localhost:8088.' }); return; }
    setBusy(true); setNote(null);
    const result = await checkHistoryEndpoint(v);
    if (result.ok) {
      saveCustomEndpoint(v, true);
      savePrivacyGateChoice('private');
      setNote({ tone: 'ok', text: `Helper saved: ${v}. Only this server is used on CHEESECrypt; if it stops, nothing is read or sent until it is back.` });
    } else setNote({ tone: 'bad', text: result.error ?? 'Connection failed. Nothing was saved.' });
    setBusy(false); refresh();
  };

  const runCheck = async () => {
    setBusy(true); setCheck(null);
    const route = await anchorTorRoute();
    if (route.ok === false) { setCheck({ helper: route.error, relay: null, ok: false }); setBusy(false); refresh(); return; }
    const trip = await checkRelayRoundTrip(route.helper);
    setCheck({ helper: null, relay: trip.ok ? null : trip.error ?? 'No reply came back through the helper.', ok: trip.ok });
    setBusy(false);
  };

  return <section aria-label="Anchor through Tor setup" className="space-y-3 text-left text-xs text-muted-foreground">
    <p role="status" className="font-semibold text-foreground">
      {on ? '🧅 Anchor through Tor is switched on for this device (a saved choice, not a connection check).' : 'Anchor through Tor is off on this device.'}
    </p>
    <p>Use this guide to set up the VPN, Tor helper and Anchor together. Follow the steps in order before connecting or unlocking your wallet.</p>
    <div className="rounded-md border border-border p-3 space-y-2">
      <h3 className="font-semibold text-foreground">First time only: get ready</h3>
      <p>Install your chosen VPN app, <a className="text-cheese underline" href="https://www.torproject.org/download/" target="_blank" rel="noopener noreferrer">Tor Browser</a> and <a className="text-cheese underline" href="https://nodejs.org" target="_blank" rel="noopener noreferrer">Node.js</a> (18 or newer). Use the downloads in steps 3 and 4 once; keep them for future visits.</p>
      <p>The two Windows launchers do different jobs: one starts the CHEESECrypt helper; the other opens Anchor with partial Tor settings.</p>
    </div>
    <ol aria-label="Full privacy setup steps" className="list-decimal space-y-4 pl-5">
      <li>
        <h3 className="font-semibold text-foreground">Connect your VPN</h3>
        <p>Open your VPN app and wait until it says connected. Do this before opening Anchor, and leave it on the whole time. Use a connection covering the whole computer, not just a browser extension.</p>
        <CryptVpnGuide />
      </li>
      <li>
        <h3 className="font-semibold text-foreground">Connect Tor Browser</h3>
        <p>Open Tor Browser, press Connect and leave it open. You can use CHEESECrypt in your usual browser; Tor Browser supplies the connection for the helper. No launcher here starts Tor for you.</p>
      </li>
      <li>
        <h3 className="font-semibold text-foreground">Start the CHEESECrypt helper v1.9</h3>
        <p><strong className="text-foreground">Windows:</strong> save both files below in the same folder, then double-click start-tor-helper.bat. This starts the helper, not Anchor.</p>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          <a className="text-cheese underline" href={`${DOWNLOADS}cheesecrypt-tor-proxy-v1.9.mjs`} download="cheesecrypt-tor-proxy-v1.9.mjs">Download the helper (v1.9)</a>
          <a className="text-cheese underline" href={`${DOWNLOADS}start-tor-helper.bat`} download="start-tor-helper.bat">Windows helper launcher (.bat)</a>
        </div>
        <p className="mt-2"><strong className="text-foreground">Mac:</strong> download and extract the ZIP, then double-click start-tor-helper.command inside it. The bundle includes the matching helper.</p>
        <a className="text-cheese underline" href={`${DOWNLOADS}cheesecrypt-tor-helper-mac.zip`} download="cheesecrypt-tor-helper-mac.zip">Mac helper bundle (.zip)</a>
        <p className="mt-2">Leave the helper window open while you chat. If you have an older helper, stop it with Ctrl+C and replace it with v1.9.</p>
        <details className="mt-2 rounded-md border border-border p-2">
          <summary className="cursor-pointer text-foreground">Manual start or Mac opening help</summary>
          <p className="mt-2">You can instead open a terminal in the helper's folder and run <code className="text-foreground">node cheesecrypt-tor-proxy-v1.9.mjs</code>. If macOS blocks the launcher, review it first and use Open Anyway in System Settings → Privacy &amp; Security only if you trust it. Never disable system security.</p>
        </details>
      </li>
      <li>
        <h3 className="font-semibold text-foreground">Open Anchor with the Windows partial launcher</h3>
        <p>On Windows, quit Anchor fully, including its icon near the clock. Double-click the file below, read the notice and press a key to open Anchor. It refuses to open a second Anchor or start without a Tor port.</p>
        <a className="text-cheese underline" href={`${DOWNLOADS}start-anchor-partial-tor.bat`} download="start-anchor-partial-tor.bat">Partial Anchor launcher for Windows (.bat)</a>
        <p className="mt-1">On Mac, open Anchor normally with your VPN connected; this partial launcher is Windows-only.</p>
        <details className="mt-2 rounded-md border border-border p-2">
          <summary className="cursor-pointer text-foreground">What “partial” means and launcher help</summary>
          <div className="mt-2 space-y-2">
            <p>Anchor's relay connection still goes out directly, outside Tor, so this is an extra on top of a VPN, never a replacement for one. The launcher asks Anchor's built-in browser to use Tor; it does not cover the whole app.</p>
            <p>Not yet traffic-tested on a real PC, so exactly what it moves onto Tor is unconfirmed. Unofficial: not made or endorsed by Greymass. It never starts Tor or a VPN. If Anchor is not in its usual folder, drag “Anchor Wallet.exe” onto the launcher. To go back, quit Anchor and open it normally.</p>
          </div>
        </details>
      </li>
      <li>
        <h3 className="font-semibold text-foreground">Connect CHEESECrypt to your helper</h3>
        <p>This step saves the helper as the only server, with no public-server fallback for the covered connections. You do not need to open a separate settings section.</p>
        {helper
          ? <p className="text-foreground">Helper saved: {helper} · only this server.</p>
          : helperSetup
            ? <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <Input className="text-[hsl(var(--input-value-foreground))]" value={url} onChange={e => { setUrl(e.target.value); setNote(null); }} aria-label="Tor helper address" disabled={busy} />
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void connectHelper()}>{busy ? 'Testing…' : 'Test & save helper'}</Button>
              </div>
            : <p>Connect your helper in the custom server settings with “Use only this server” ticked.</p>}
        {note && (note.tone === 'bad' || !helper) && <p role={note.tone === 'ok' ? 'status' : 'alert'} className={note.tone === 'ok' ? 'text-cheese' : 'text-destructive'}>{note.text}</p>}
      </li>
      <li>
        <h3 className="font-semibold text-foreground">Tick Anchor through Tor</h3>
        <label className="mt-1 flex items-start gap-2 text-foreground">
          <input type="checkbox" className="mt-0.5" checked={on} disabled={busy} onChange={e => { if (e.target.checked) { saveAnchorTor(true); setCheck(null); } else setConfirmOff(true); }} />
          <span>Send this page's Anchor wallet link only through my Tor helper</span>
        </label>
        <p className="mt-1">Unticked by default; tick it for this setup. Your choice is remembered. This protects the browser's wallet link, not Anchor's own connection. Checking the helper does not tick this box for you.{on && !helper ? ' Save your helper in step 5 before connecting your wallet: no wallet request is sent without it while this is checked.' : ''}</p>
      </li>
      <li>
        <h3 className="font-semibold text-foreground">Check the connection, then sign in</h3>
        <p>Press Check now. Look for both green results below before connecting or unlocking your wallet. A saved setting alone does not prove Tor is working; the check can take up to 30 seconds.</p>
        <Button className="mt-2" size="sm" variant="outline" disabled={busy || !helper} onClick={() => void runCheck()}>{busy ? 'Checking…' : 'Check now'}</Button>
        {check && <ul role="status" aria-label="Connection check results" className="mt-2 space-y-1">
          <li className={check.helper ? 'text-destructive' : 'text-foreground'}>{check.helper ? `❌ Helper: ${check.helper}` : '✅ Helper answered and can carry the wallet link (v1.9+).'}</li>
          {!check.helper && <li className={check.relay ? 'text-destructive' : 'text-foreground'}>{check.relay ? `❌ Wallet link: ${check.relay}` : '✅ Wallet link: a test message went out and came back through your helper just now.'}</li>}
          <li>⚠️ Anchor app: cannot be checked from this page and is not covered by this option. Keep your VPN connected.</li>
        </ul>}
      </li>
    </ol>
    <div className="rounded-md border border-border p-3 space-y-2">
      <h3 className="font-semibold text-foreground">Every visit after setup</h3>
      <p>VPN connected → Tor Browser connected → helper running → Anchor opened with the partial launcher (Windows) → open CHEESECrypt → confirm the box is ticked → Check now → sign in.</p>
      <p>No need to download again or re-save an unchanged helper address. Keep the VPN, Tor Browser and helper running while you use Anchor and chat. When finished, close CHEESECrypt and quit Anchor before stopping the helper, Tor or VPN.</p>
    </div>
    <details className="rounded-md border border-border p-2">
      <summary className="cursor-pointer font-semibold text-foreground">Coverage and important limits</summary>
      <div className="mt-2 space-y-2">
        <p className="font-semibold text-foreground">⚠️ Not covered: the Anchor app itself</p>
        <p>The helper carries CHEESECrypt's supported history, chain checks, NFT loading, signed broadcasts and—when ticked—this browser's Anchor wallet link. Anchor's own relay connection ignores proxy launch settings (checked in Anchor Desktop 1.4.0); keep the VPN on. Anchor on a phone needs protection on that phone, not just your computer.</p>
        <p>This page cannot detect your VPN or check Anchor's own traffic. External video playback and mirror tabs are outside the helper. These steps do not make you anonymous: your WAX account, transaction times and public chain records remain visible; earlier direct connections are not undone.</p>
        <p>WAX Cloud Wallet cannot be used while Anchor through Tor is on. Other CHEESEHub pages keep their normal wallet link. Instant Messaging avoids Anchor prompts for supported everyday sends; setup and unlocking still need Anchor.</p>
        <p>If the helper is unavailable, covered connections do not silently fall back to public servers. If a transaction reply is lost, check Alcor Explorer before retrying—it may already be on-chain. Tor and VPN restrictions vary by country; this is not legal advice.</p>
      </div>
    </details>
    <CryptConfirmDialog onClose={() => setConfirmOff(false)} confirm={confirmOff ? {
      title: 'Use the normal Anchor link?',
      body: 'This page will connect directly to Anchor\'s relay service again, which can then see your internet address (IP) each time you connect or approve something on CHEESECrypt. Your Tor helper settings for history and broadcasts are not changed.',
      okLabel: 'Switch off & connect directly',
      run: () => { saveAnchorTor(false); setCheck(null); },
    } : null} />
  </section>;
}

/** Entry point shown before wallet connection and on locked/key-setup screens. */
export function CryptAnchorTorButton({ disabled = false, className = '' }: { disabled?: boolean; className?: string }) {
  const on = useAnchorTor();
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="outline" size="sm" className={className} disabled={disabled} onClick={() => setOpen(true)}>🧅 Set up Anchor through Tor{on ? ' (on)' : ''}</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>🧅 VPN, Tor &amp; Anchor setup</DialogTitle>
          <DialogDescription>One step-by-step guide for using everything together, before sign-in. Optional and unticked by default.</DialogDescription>
        </DialogHeader>
        <CryptAnchorTorPanel />
      </DialogContent>
    </Dialog>
  </>;
}
