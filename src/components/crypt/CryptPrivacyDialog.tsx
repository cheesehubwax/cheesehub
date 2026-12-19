import { loadFootprint, saveFootprint, type FootprintSettings } from '@/lib/cryptStealth';
import { useEffect, useState, type ReactNode } from 'react';
import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Accordion, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Content as AccordionContent } from '@radix-ui/react-accordion';
import {
  type PrivacyMode, loadCustomEndpoint, loadCustomOnlyPreference, saveCustomOnlyPreference, saveCustomEndpoint, checkHistoryEndpoint, validateCustomEndpoint,
  type SendJitter, JITTER_LIMITS, JITTER_PRESETS, loadSendJitter, saveSendJitter,
} from '@/lib/cryptNetworkPrivacy';
import { COLD_LOCK_WARNING, IDLE_OPTIONS, type IdleMinutes, type LockHardening } from '@/lib/cryptPanicLock';
import { CryptConfirmDialog } from './CryptConfirmDialog';
import { CryptAnchorTorPanel } from './CryptAnchorTor';
import { loadAnchorTor } from '@/lib/cryptAnchorTor';
import { useHiddenCryptGuidance } from '@/hooks/useCryptGuidance';
import { CRYPT_GUIDANCE, showAllGuidance } from '@/lib/cryptGuidance';
import type { CryptConfirm } from './CryptConfirmDialog';

const TOR_CHECK_COMMAND = 'curl.exe --socks5-hostname 127.0.0.1:9150 https://check.torproject.org/api/ip';

function PrivacySection({ value, title, description, children }: { value: string; title: string; description: string; children: ReactNode }) {
  return <AccordionItem value={value} className="border-border">
    <AccordionTrigger className="gap-3 text-left hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span className="min-w-0 space-y-1">
        <span className="block font-semibold text-foreground">{title}</span>
        <span className="block text-xs font-normal text-muted-foreground break-words">{description}</span>
      </span>
    </AccordionTrigger>
    <AccordionContent forceMount className="space-y-2 pb-4 data-[state=closed]:hidden">{children}</AccordionContent>
  </AccordionItem>;
}

/** Network privacy settings. Presentational: the mode lives in the Messenger, the server setting on this device. */
export function CryptPrivacyDialog({ open, onOpenChange, mode, setMode, loadFullHistory, idleMinutes, setIdleMinutes, shieldOn, setShieldOn, hardening, setHardening, rotationSlot, nightcrawlerSlot, quantumSlot, burnerSlot }: {
  open: boolean; onOpenChange: (v: boolean) => void; mode: PrivacyMode; setMode: (m: PrivacyMode) => void;
  loadFullHistory: () => Promise<void>;
  idleMinutes: IdleMinutes; setIdleMinutes: (m: IdleMinutes) => void; shieldOn: boolean; setShieldOn: (on: boolean) => void;
  hardening: LockHardening; setHardening: (h: LockHardening) => void; rotationSlot?: ReactNode; nightcrawlerSlot?: ReactNode; quantumSlot?: ReactNode; burnerSlot?: ReactNode;
}) {
  const [url, setUrl] = useState('');
  const [only, setOnly] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<CryptConfirm | null>(null);
  const [copyNote, setCopyNote] = useState<string | null>(null);
  const [jitter, setJitterState] = useState<SendJitter>(() => loadSendJitter());
  const [footprint, setFootprintState] = useState<FootprintSettings>(() => loadFootprint());
  const stealthChats = Object.values(footprint.stealth).filter(v => v === 'on').length;
  const [minDraft, setMinDraft] = useState('');
  const [maxDraft, setMaxDraft] = useState('');
  const [expanded, setExpanded] = useState<string[]>([]);
  const hiddenGuidance = useHiddenCryptGuidance();
  const setJitter = (j: SendJitter) => { const n = saveSendJitter(j); setJitterState(n); setMinDraft(String(n.minSeconds)); setMaxDraft(String(n.maxSeconds)); };

  useEffect(() => {
    if (!open) return;
    setExpanded([]);
    const c = loadCustomEndpoint();
    setSaved(c); setUrl(c ?? 'http://localhost:8088'); setOnly(loadCustomOnlyPreference()); setNote(null); setCopyNote(null);
    setFootprintState(loadFootprint());
    const j = loadSendJitter(); setJitterState(j); setMinDraft(String(j.minSeconds)); setMaxDraft(String(j.maxSeconds));
  }, [open]);

  const save = async () => {
    const v = validateCustomEndpoint(url);
    if (!v) { setNote('Use an https:// address (or http://localhost for a server on this computer).'); return; }
    setBusy(true); setNote(null);
    const result = await checkHistoryEndpoint(v);
    setBusy(false);
    if (!result.ok) { setNote(result.error ?? 'Connection failed. Nothing was saved.'); return; }
    saveCustomEndpoint(v, only); setSaved(v); setNote(only
      ? 'Saved. Only your server is used; if it is off, nothing is read until it is back.'
      : 'Saved. Your server is asked first, with public servers as backup.');
  };
  const clear = () => { saveCustomEndpoint(null, false); setSaved(null); setUrl(''); setOnly(false); setNote('Removed. Public servers are used again.'); };

  const modeBtn = (m: PrivacyMode, label: string) => (
    <Button size="sm" variant={mode === m ? 'default' : 'outline'} onClick={() => setMode(m)} aria-pressed={mode === m}>{label}</Button>
  );

  return (
    <Dialog open={open} onOpenChange={v => { if (!busy) onOpenChange(v); }}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>🛡️ Network privacy</DialogTitle></DialogHeader>
        <div className="space-y-4 text-sm text-muted-foreground">
          <Accordion type="multiple" value={expanded} onValueChange={setExpanded}>
          <PrivacySection value="history" title="🛡️ History mode" description={mode === 'standard' ? 'Standard · Fast opening with one account-history lookup.' : 'Maximum · Account-blind opening from shared activity.'}>
            <p>While a chat is open, CHEESECrypt checks for new messages by reading all crypt.cheese activity — the same request every user makes — and keeps only yours on this device. The history server can't tell which account you are watching.</p>
            <div className="flex gap-2">{modeBtn('standard', 'Standard')}{modeBtn('maximum', 'Maximum')}</div>
            {mode === 'standard'
              ? <p>Opening CHEESECrypt asks for your account's history once (fast, complete). After that, checks never name your account.</p>
              : <p>Opening CHEESECrypt also reads only shared crypt.cheese activity, so your account is never named. It is slower to open and may not reach older messages, or messages sent before CHEESECrypt used the crypt.cheese contract.</p>}
            {mode === 'maximum' && (
              <Button size="sm" variant="outline" disabled={busy} onClick={async () => { setBusy(true); try { await loadFullHistory(); } finally { setBusy(false); } }}>
                Load older history once (tells the server your account)
              </Button>
            )}
          </PrivacySection>
          <PrivacySection value="lock" title="🔒 Screen shield & panic lock" description={`Auto-lock: ${idleMinutes === 0 ? 'Off' : idleMinutes === 60 ? '1 hour' : idleMinutes === 240 ? '4 hours' : `${idleMinutes} min`} · Tab shield ${shieldOn ? 'on' : 'off'} · Cold lock ${hardening.cold ? 'on' : 'off'}`}>
            <p><span className="text-foreground">Panic lock:</span> press 🔒 Lock now, Esc twice quickly, or Ctrl/Cmd+Shift+L. It clears the screen instantly, signs your wallet out of the whole site and jumps to the CHEESEHub home page (Back won't return here), so a locked screen never hints at Crypt.</p>
            <p><span className="text-foreground">Auto-lock:</span> after the idle time below, only CHEESECrypt locks. Your wallet stays connected to the rest of CHEESEHub and this page shows the unlock prompt. Unlocking again is one free Anchor signature.</p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-foreground">Auto-lock after</span>
              {IDLE_OPTIONS.map(m => (
                <Button key={m} size="sm" variant={idleMinutes === m ? 'default' : 'outline'} aria-pressed={idleMinutes === m} onClick={() => setIdleMinutes(m)}>
                  {m === 0 ? 'Off' : m === 60 ? '1 hour' : m === 240 ? '4 hours' : `${m} min`}
                </Button>
              ))}
            </div>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={shieldOn} onChange={e => setShieldOn(e.target.checked)} />
              Blur messages when I switch tabs or minimise
            </label>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={hardening.cold} onChange={e => {
                if (!e.target.checked) { setHardening({ ...hardening, cold: false }); return; }
                setConfirm({ title: 'Turn on cold lock?', body: COLD_LOCK_WARNING, okLabel: 'I have my backup — turn on', run: () => setHardening({ ...hardening, cold: true }) });
              }} />
              <span>Cold lock: forget the saved key on this device, on a panic lock or an auto-lock <span className="block text-xs">Friends, nicknames, avatars and settings stay. {COLD_LOCK_WARNING}</span></span>
            </label>
          </PrivacySection>
          <PrivacySection value="delay" title="⏱️ Random send delay" description={jitter.mode === 'off' ? 'Off · No random delay.' : `${jitter.mode === 'all' ? 'All chats' : `Per chat · Active in ${jitter.chats.length} chats`} · ${jitter.minSeconds}–${jitter.maxSeconds}s`}>
            <p>Waits a random number of seconds before your wallet asks to sign, so the time your message lands on-chain doesn't line up neatly with the message you're replying to. The wait happens only in this tab: closing or locking it cancels unsent messages.</p>
            <div role="radiogroup" aria-label="Random send delay" className="space-y-1">
              {([['off', 'Off', 'No delay anywhere, even in chats you switched on.'],
                 ['chat', 'Per chat', `Only in chats switched on from their ⋯ menu → 🛡️ Privacy. Active in ${jitter.chats.length} chat${jitter.chats.length === 1 ? '' : 's'} on this device.`],
                ['all', 'All chats', 'Every room and private chat, whatever each chat is set to.']] as const).map(([m, label, hint]) =>
                <label key={m} className="flex items-start gap-2">
                  <input type="radio" name="jitter-mode" className="mt-1" checked={jitter.mode === m} onChange={() => setJitter({ ...jitter, mode: m })} />
                  <span><span className="text-foreground">{label}</span> <span className="block text-xs">{hint}</span></span>
                </label>)}
            </div>
            <p className="text-xs">Recommended: turn on ⚡ Instant Messaging so delayed messages sign by themselves when the wait ends. It isn't required; without it your wallet asks you to approve each message after its delay.</p>
            {jitter.mode !== 'off' && <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                {JITTER_PRESETS.map(p => {
                  const on = jitter.minSeconds === p.minSeconds && jitter.maxSeconds === p.maxSeconds;
                  return <Button key={p.label} size="sm" variant={on ? 'default' : 'outline'} aria-pressed={on} onClick={() => setJitter({ ...jitter, minSeconds: p.minSeconds, maxSeconds: p.maxSeconds })}>{p.label} {p.minSeconds}–{p.maxSeconds}s</Button>;
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-foreground">Custom</span>
                <Input type="number" min={JITTER_LIMITS.min} max={JITTER_LIMITS.max} className="h-8 w-20 text-[hsl(var(--input-value-foreground))]" aria-label="Minimum delay seconds" value={minDraft} onChange={e => setMinDraft(e.target.value)} onBlur={() => setJitter({ ...jitter, minSeconds: Number(minDraft) })} />
                <span>to</span>
                <Input type="number" min={JITTER_LIMITS.min} max={JITTER_LIMITS.max} className="h-8 w-20 text-[hsl(var(--input-value-foreground))]" aria-label="Maximum delay seconds" value={maxDraft} onChange={e => setMaxDraft(e.target.value)} onBlur={() => setJitter({ ...jitter, maxSeconds: Number(maxDraft) })} />
                <span>seconds ({JITTER_LIMITS.min}–{JITTER_LIMITS.max})</span>
              </div>
              <p className="text-xs">Applies to messages and edits. While waiting you can press Send now or Cancel.</p>
            </div>}
          </PrivacySection>
          <PrivacySection value="footprint" title="👻 Chain footprint" description={`Stealth delivery in ${stealthChats} private chat${stealthChats === 1 ? '' : 's'} · Size padding ${footprint.pad ? 'on' : 'off'}`}>
            <p><span className="text-foreground">Stealth delivery</span> is switched on per private chat, from the chat's ⋯ menu → 🛡️ Privacy. Messages, reactions and edits in that chat are then addressed to eosio.null instead of your friend, the same way shared-key rooms send, so the chain no longer names who you are writing to. Your friend's CHEESECrypt finds them in the shared activity every user reads.</p>
            <p className="text-xs">What still shows: your own account sends something, when, and how many parts. Earlier direct messages, tips, group and room traffic you share with that friend, and adding them as a friend remain public, so it works best from the first message. Tips are switched off in a stealth chat, and profile updates and bulk key-change notices skip those friends. A friend who writes to you this way switches your side on too. On a new device, stealth messages you received reach back only as far as the recent shared activity.</p>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={footprint.pad} onChange={e => setFootprintState(saveFootprint({ ...loadFootprint(), pad: e.target.checked }))} />
              <span><span className="text-foreground">Pad message sizes</span>
                <span className="block text-xs">Adds filler parts so a text is sent as 1, 2, 4, 8, 16 or 20 parts, hiding the exact length. Applies to private chats and shared-key rooms. Each filler part costs the same as a real part (0.0101 CHEESE when paid; free text uses more of the daily free budget). A one-part message is unchanged.</span></span>
            </label>
          </PrivacySection>
          {burnerSlot && <PrivacySection value="burner" title="🔥 Ephemeral (Burner) Chats" description="Who may propose a temporary chat to you.">{burnerSlot}</PrivacySection>}
          {quantumSlot && <PrivacySection value="quantum" title="⚛️ Quantum Shield" description="Post-quantum hybrid encryption for private chats.">{quantumSlot}</PrivacySection>}
          {rotationSlot && <PrivacySection value="rotation" title="🔄 Key rotation" description="Privately refresh your key and manage retained old keys.">{rotationSlot}</PrivacySection>}
          {nightcrawlerSlot && <PrivacySection value="nightcrawler" title="🌙 Nightcrawler Companion" description="Set up a local off-hours schedule with an isolated signing key.">{nightcrawlerSlot}</PrivacySection>}
          <PrivacySection value="anchor-tor" title="🧅 Anchor through Tor" description={loadAnchorTor() ? "On for this device · This page's wallet link uses your Tor helper." : "Off · Send this page's Anchor wallet link through your Tor helper."}>
            <CryptAnchorTorPanel helperSetup={false} />
          </PrivacySection>
          <PrivacySection value="server" title="🧅 Custom server & Tor helper" description={saved ? `${saved} · ${only ? 'Only this server' : 'Public backup allowed'}` : 'Public servers · Connect your own server or local Tor helper.'}>
            <p className="text-xs">The checkbox saves immediately. A new server is used only after Test &amp; connect succeeds.</p>
            <p>If you run your own WAX Hyperion server, or reach one through your own VPN or Tor setup, enter it here. It is stored only in this browser; nothing goes through CHEESEHub.</p>
            <Input className="text-[hsl(var(--input-value-foreground))]" value={url} onChange={e => setUrl(e.target.value)} disabled={busy} placeholder="http://localhost:8088" aria-label="Custom history server" />
            <Button size="sm" variant="outline" disabled={busy} onClick={() => { setUrl('http://localhost:8088'); setNote(null); }}>Autofill Tor helper</Button>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={only} disabled={busy} onChange={e => {
                const on = e.target.checked;
                setOnly(on);
                saveCustomOnlyPreference(on);
                setNote(saved
                  ? on
                    ? 'Saved. Only your server is used; if it is off, nothing is read until it is back.'
                    : 'Saved. Your server is asked first, with public servers as backup.'
                  : 'Preference saved. No custom server is connected yet; public servers remain active until Test & connect succeeds.');
              }} />
              Use only this server (no public servers if it fails)
            </label>
            {only && !saved && <p className="text-xs">Only-server protection is not active yet. Test &amp; connect a server to activate it.</p>}
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void save()} disabled={busy || !url.trim()}>{busy ? 'Testing…' : 'Test & connect server'}</Button>
              {saved && <Button size="sm" variant="outline" onClick={clear} disabled={busy}>Remove</Button>}
            </div>
            {note && <p role="status" className="text-foreground">{note}</p>}
            <details className="rounded-md border border-border p-2">
              <summary className="cursor-pointer font-semibold text-foreground">How to use Tor with CHEESECrypt (free helper)</summary>
              <div className="mt-2 space-y-2 text-xs">
                <p>A small open-source helper that runs only on your computer. It sends CHEESECrypt's history checks—and, when "Use only this server" is ticked, your already-signed CHEESECrypt transaction broadcasts—through Tor. From v1.3 it also loads NFTs shared in chats (their details, pictures, sounds and videos) through Tor whenever it is your saved server; if the helper stops, those NFTs stay hidden instead of loading from public servers. From v1.4 the checks behind Respect badges go through Tor too, so public servers see a Tor exit IP, not your home IP; requested accounts remain visible; if the helper stops, badges show as unknown instead. Those WAX servers see a Tor exit address instead of your home IP. It is not a Tor relay, only accepts connections from your own computer, and writes no traffic logs or files. Your wallet still signs; the helper never sees your private keys or changes the transaction.</p>
                <ol className="list-decimal space-y-1 pl-4">
                  <li>Install <a className="text-cheese underline" href="https://nodejs.org" target="_blank" rel="noopener noreferrer">Node.js</a> (version 18 or newer) and <a className="text-cheese underline" href="https://www.torproject.org/download/" target="_blank" rel="noopener noreferrer">Tor Browser</a>.</li>
                  <li>Open Tor Browser and press Connect. Leave it open.</li>
                  <li><a className="text-cheese underline" href={`${import.meta.env.BASE_URL}downloads/cheesecrypt-tor-proxy-v1.9.mjs`} download="cheesecrypt-tor-proxy-v1.9.mjs">Download the helper</a> (one file, no installs needed). You can open it in any text editor to read it first.</li>
                  <li>On Windows, <a className="text-cheese underline" href={`${import.meta.env.BASE_URL}downloads/start-tor-helper.bat`} download="start-tor-helper.bat">Download the Windows launcher</a>, save it in the same folder as the helper, and double-click it. Open and connect Tor yourself first; the launcher never starts or installs Tor. Leave the helper window open; press Ctrl+C to stop it.</li>
                  <li>On Mac, <a className="text-cheese underline" href={`${import.meta.env.BASE_URL}downloads/cheesecrypt-tor-helper-mac.zip`} download="cheesecrypt-tor-helper-mac.zip">Download the Mac helper bundle (.zip)</a>. This is the only Mac download and includes the matching helper and launcher. Double-click the ZIP to extract it, then double-click start-tor-helper.command inside the extracted folder. The ZIP preserves the launcher's executable permission, so no separate <code>chmod</code> step is needed. Open and connect Tor yourself first; leave the helper window open and press Ctrl+C to stop it. If macOS blocks opening, review the script first and use Open Anyway in System Settings → Privacy &amp; Security only if you trust it; never disable system security.</li>
                  <li>Or open a terminal in the folder you saved it to and run: <code className="rounded bg-muted px-1 text-foreground">node cheesecrypt-tor-proxy-v1.9.mjs</code></li>
                  <li>The default address is <code className="rounded bg-muted px-1 text-foreground">http://localhost:8088</code> — it points to this computer, so everyone can use the same address. Use Autofill Tor helper if needed, then press Test &amp; connect. Tick "Use only this server" to prevent direct public-history fallback and route CHEESECrypt's signed broadcasts through v1.2+ of this helper.</li>
                </ol>
                <div className="space-y-2 border-t border-border pt-2">
                  <h4 className="font-semibold text-foreground">Verify Tor is working</h4>
                  <p>With Tor Browser connected, paste this into Windows Terminal or PowerShell and press Enter:</p>
                  <div className="flex items-start gap-2">
                    <code className="min-w-0 flex-1 break-all rounded bg-muted p-2 text-foreground">{TOR_CHECK_COMMAND}</code>
                    <Button size="icon" variant="outline" className="shrink-0" aria-label="Copy Tor check command" title="Copy Tor check command" onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(TOR_CHECK_COMMAND);
                        setCopyNote('Command copied.');
                      } catch {
                        setCopyNote('Could not copy. Select the command and copy it manually.');
                      }
                    }}><Copy className="h-4 w-4" /></Button>
                  </div>
                  {copyNote && <p role="status" className="text-foreground">{copyNote}</p>}
                  <p>On macOS or Linux, use <code className="text-foreground">curl</code> instead of <code className="text-foreground">curl.exe</code>. For a background Tor service, change <code className="text-foreground">9150</code> to <code className="text-foreground">9050</code>.</p>
                  <p>The Tor Project should return <code className="text-foreground">"IsTor": true</code> and an <code className="text-foreground">"IP"</code> showing the Tor exit address. If it returns false or an error, this check has not confirmed Tor is working.</p>
                  <p>This checks the command's connection through Tor, not CHEESECrypt's helper or every app request. Keep v1.4+ running, connect it above, and tick "Use only this server" to protect both history and signed-broadcast connections on CHEESECrypt. Resource-provider, wallet-service and other app traffic may still expose your normal IP; this check does not prove anonymity.</p>
                </div>
                <p>If you downloaded an older helper, stop it with Ctrl+C and replace the file with this download (v1.9). Older helpers can't load chat NFTs (before v1.3), Respect badge checks and your own balance or Instant Messaging checks (before v1.4), or the wallet's transaction preparation and your wallet NFT list (before v1.6), so those still come from public servers until you update. v1.5+ keeps each kind of traffic on its own Tor circuit and spreads lookups across servers; v1.7 adds more servers, briefly skips busy or slow ones and refreshes server health every 10 minutes. v1.8 protects video-title and picture lookups too; older or stopped helpers block these instead of connecting directly. v1.9 can carry this page's side of the Anchor wallet link when “Anchor through Tor” is switched on above; it does not cover the Anchor app. Video playback and external mirror tabs remain outside the helper. Instant Messaging signs locally without Anchor per send; setup, unlocking and other actions still need Anchor. Anchor desktop talks to its own WAX server and to Anchor's relay service when you sign; its relay connection ignores proxy settings, so to hide those use a VPN app, which covers every program on the computer including Anchor. Keep the terminal window open while you chat; press Ctrl+C to stop. Testing can take up to 40 seconds while slow history servers are skipped. If localhost fails, try http://127.0.0.1:8088 and allow local-network access if your browser asks. Sending still uses your wallet to sign; the helper only forwards the exact signed bytes. It tries one broadcast server once and never falls back directly or retries another server. If the reply is lost, the transaction may already be on-chain—check Alcor Explorer before retrying. Other CHEESEHub dApps keep their normal wallet route. Using Tor as a client is legal in many countries, but rules and restrictions vary; this is not legal advice.</p>
              </div>
            </details>
          <p className="text-xs">Without Tor or a VPN, servers see your normal internet address. The helper protects only the connections described above; resource providers and wallet services may still see it. Sending, looking up a friend's key, timing, and the public record of who messaged whom still show your account.</p>
          </PrivacySection>
          <PrivacySection value="guidance" title="🔔 Warnings & tips" description={hiddenGuidance.length ? `${hiddenGuidance.length} hidden on this device.` : 'All warnings and tips are showing.'}>
            <p>Warnings and tips you ticked "don't show again" on stay hidden on this device only. The warning before playing a video directly on Google always asks.</p>
            {hiddenGuidance.length > 0 && <ul className="list-disc space-y-1 pl-4 text-foreground">{hiddenGuidance.map(id => <li key={id}>{CRYPT_GUIDANCE[id]}</li>)}</ul>}
            <Button size="sm" variant="outline" disabled={!hiddenGuidance.length} onClick={showAllGuidance}>Show all warnings and tips again</Button>
          </PrivacySection>
          </Accordion>
          <div className="flex justify-end">
            <Button onClick={() => onOpenChange(false)} disabled={busy}>Done</Button>
          </div>
        </div>
      </DialogContent>
      <CryptConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
    </Dialog>
  );
}
