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
    <p>Each time you approve something in Anchor, this page and the Anchor app pass the request through Anchor's relay service (cb.anchor.link). With this option on, <span className="text-foreground">this page's side</span> of that link goes only through your own Tor helper, so the relay sees a Tor address for this browser. If the helper or Tor stops, nothing is sent until it is back; it never switches to a direct connection by itself.</p>
    <div className="space-y-1 rounded-md border border-destructive/40 p-2">
      <p className="font-semibold text-foreground">⚠️ Not covered: the Anchor app itself</p>
      <p>Anchor Desktop connects to the same relay, and to its own WAX server, by itself. Its relay connection ignores proxy settings (checked in Anchor Desktop 1.4.0), so no launcher or shortcut can put the whole app on Tor. Unless a VPN app is running (a VPN covers every program on the computer, Anchor included), the relay can still see the Anchor app's internet address and the account you approve with. Anchor on a phone uses the phone's own connection.</p>
    </div>
    <CryptVpnGuide />
    <details className="rounded-md border border-border p-2">
      <summary className="cursor-pointer font-semibold text-foreground">🪟 Optional extra for Windows: partial Anchor launcher</summary>
      <div className="mt-2 space-y-2">
        <p>A small file that opens Anchor Desktop with its built-in browser engine pointed at the Tor port on your computer, so that part of Anchor's own traffic is asked to use Tor. <span className="text-foreground">It is partial: Anchor's relay connection still goes out directly</span>, so it is an extra on top of a VPN, never a replacement for one.</p>
        <ol aria-label="Partial launcher steps" className="list-decimal space-y-0.5 pl-4">
          <li>Switch on your VPN, then open Tor Browser and press Connect.</li>
          <li>Quit Anchor fully, including its icon near the clock.</li>
          <li>Double-click the launcher, read its notice and press a key. It opens Anchor only when it finds a Tor port, and never starts Tor, a VPN or anything else.</li>
        </ol>
        <a className="text-cheese underline" href={`${DOWNLOADS}start-anchor-partial-tor.bat`} download="start-anchor-partial-tor.bat">Partial Anchor launcher for Windows (.bat)</a>
        <p>Not yet traffic-tested on a real PC, so exactly what it moves onto Tor is unconfirmed. Unofficial: not made or endorsed by Greymass, the makers of Anchor. If Anchor is not in its usual folder, drag “Anchor Wallet.exe” onto the launcher. To go back, quit Anchor and open it the normal way.</p>
      </div>
    </details>
    <ol className="list-decimal space-y-2 pl-4">
      <li>Open Tor Browser yourself, press Connect and leave it open. Nothing here starts or installs Tor.</li>
      <li>Start helper v1.9 or newer (older helpers cannot carry the wallet link):
        <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          <a className="text-cheese underline" href={`${DOWNLOADS}cheesecrypt-tor-proxy-v1.9.mjs`} download="cheesecrypt-tor-proxy-v1.9.mjs">Download the helper (v1.9)</a>
          <a className="text-cheese underline" href={`${DOWNLOADS}start-tor-helper.bat`} download="start-tor-helper.bat">Windows launcher (.bat)</a>
          <a className="text-cheese underline" href={`${DOWNLOADS}cheesecrypt-tor-helper-mac.zip`} download="cheesecrypt-tor-helper-mac.zip">Mac helper bundle (.zip)</a>
        </span>
      </li>
      <li>
        {helper
          ? <span className="text-foreground">Helper saved: {helper} · only this server.</span>
          : helperSetup
            ? <span className="space-y-2">
                <span className="block">Connect the helper to CHEESECrypt as the only server. This also sends your message history and signed transactions through it.</span>
                <span className="flex flex-col gap-2 sm:flex-row">
                  <Input className="text-[hsl(var(--input-value-foreground))]" value={url} onChange={e => { setUrl(e.target.value); setNote(null); }} aria-label="Tor helper address" disabled={busy} />
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void connectHelper()}>{busy ? 'Testing…' : 'Test & save helper'}</Button>
                </span>
              </span>
            : <span>Connect your helper in “Custom server &amp; Tor helper” below with “Use only this server” ticked, then return here.</span>}
        {note && (note.tone === 'bad' || !helper) && <span role={note.tone === 'ok' ? 'status' : 'alert'} className={`mt-1 block ${note.tone === 'ok' ? 'text-cheese' : 'text-destructive'}`}>{note.text}</span>}
      </li>
      <li>
        <label className="flex items-start gap-2 text-foreground">
          <input type="checkbox" className="mt-0.5" checked={on} disabled={busy} onChange={e => { if (e.target.checked) { saveAnchorTor(true); setCheck(null); } else setConfirmOff(true); }} />
          <span>Send this page's Anchor wallet link only through my Tor helper</span>
        </label>
        <span className="mt-1 block">Unticked by default. Enable it when you want to use your Tor helper for this page's wallet link.{on && !helper ? ' Save your helper in step 3 before connecting your wallet: while this is checked, no wallet request is sent without it.' : ''}</span>
      </li>
      <li>
        <Button size="sm" variant="outline" disabled={busy || !helper} onClick={() => void runCheck()}>{busy ? 'Checking…' : 'Check now'}</Button>
        <span className="ml-2">Then connect your wallet. Checking can take up to 30 seconds over Tor.</span>
        {check && <ul role="status" aria-label="Connection check results" className="mt-2 space-y-1">
          <li className={check.helper ? 'text-destructive' : 'text-foreground'}>{check.helper ? `❌ Helper: ${check.helper}` : '✅ Helper answered and can carry the wallet link (v1.9+).'}</li>
          {!check.helper && <li className={check.relay ? 'text-destructive' : 'text-foreground'}>{check.relay ? `❌ Wallet link: ${check.relay}` : '✅ Wallet link: a test message went out and came back through your helper just now.'}</li>}
          <li>⚠️ Anchor app: cannot be checked from this page and is not covered by this option.</li>
        </ul>}
      </li>
    </ol>
    <p>While this is on, WAX Cloud Wallet cannot be used on CHEESECrypt (the helper cannot carry it), and wallet prompts are refused with an explanation whenever the helper is missing. It applies to CHEESECrypt on this device only; other CHEESEHub pages keep their normal wallet link. For everyday messages, Instant Messaging avoids an Anchor prompt per send; setting it up and unlocking still use Anchor.</p>
    <p>This does not make you anonymous. Your WAX account, the time of each transaction and the public record stay visible, and earlier direct connections are not undone. Using Tor is legal in many countries, but rules vary; this is not legal advice.</p>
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
          <DialogTitle>🧅 Anchor through Tor</DialogTitle>
          <DialogDescription>Optional and unticked by default. Set up your helper, then tick the option to use it for this page's Anchor wallet link.</DialogDescription>
        </DialogHeader>
        <CryptAnchorTorPanel />
      </DialogContent>
    </Dialog>
  </>;
}
