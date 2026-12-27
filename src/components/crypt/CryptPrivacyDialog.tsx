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
import { CryptClipboardSetting } from './CryptClipboardSetting';
import { CryptMediaSetting } from './CryptMediaSetting';
import { CryptTranslationSetting } from './CryptTranslationSetting';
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
  const paddedChats = Object.values(footprint.pad).filter(v => v === 'on').length;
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
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={shieldOn} onChange={e => setShieldOn(e.target.checked)} />
              <span>Cover the page when I switch tabs or minimise <span className="block text-xs">On unless you turn it off. A solid cover hides chats, names, avatars and pop-ups; drafts and the open chat stay as they were. Best effort: your browser or device may capture a preview before the cover appears, and no web page can stop screenshots, screen recording or cameras.</span></span>
            </label>
            <p><span className="text-foreground">Printing:</span> printing this page or saving it as a PDF always leaves it out, pop-ups included. This doesn't affect screenshots.</p>
            <CryptClipboardSetting />
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1" checked={hardening.cold} onChange={e => {
                if (!e.target.checked) { setHardening({ ...hardening, cold: false }); return; }
                setConfirm({ title: 'Turn on cold lock?', body: COLD_LOCK_WARNING, okLabel: 'I have my backup — turn on', run: () => setHardening({ ...hardening, cold: true }) });
              }} />
              <span>Cold lock: forget the saved key on this device, on a panic lock or an auto-lock <span className="block text-xs">Friends, nicknames, avatars and settings stay. {COLD_LOCK_WARNING}</span></span>
            </label>
          </PrivacySection>
          <PrivacySection value="media" title="🖼️ Media loading" description="Optional click-to-load NFT pictures and details.">
            <CryptMediaSetting />
          </PrivacySection>
          <PrivacySection value="translation" title="🌐 On-device translation" description="Choose a language, translate manually or auto-translate after decryption.">
            <CryptTranslationSetting />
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
          <PrivacySection value="footprint" title="👻 Chain footprint" description={`Stealth delivery in ${stealthChats} private chat${stealthChats === 1 ? '' : 's'} · Size padding in ${paddedChats} chat${paddedChats === 1 ? '' : 's'}`}>
            <p><span className="text-foreground">Stealth delivery</span> is switched on per private chat, from the chat's ⋯ menu → 🛡️ Privacy. Messages, reactions and edits in that chat are then addressed to eosio.null instead of your friend, the same way shared-key rooms send, so the chain no longer names who you are writing to. Your friend's CHEESECrypt finds them in the shared activity every user reads.</p>
            <p className="text-xs">What still shows: your own account sends something, when, and how many parts. Earlier direct messages, tips, group and room traffic you share with that friend, and adding them as a friend remain public, so it works best from the first message. Tips are switched off in a stealth chat, and profile updates and bulk key-change notices skip those friends. A friend who writes to you this way switches your side on too. On a new device, stealth messages you received reach back only as far as the recent shared activity.</p>
            <p><span className="text-foreground">Size padding</span> is switched on per chat too: open a private chat's or a shared-key room's ⋯ menu → 🛡️ Privacy → 📏 Pad message sizes. Filler parts then send a text as 1, 2, 4, 8 or 10 parts, hiding its exact length. A room's owner can make padding that room's default; you can still switch it off (or on) for yourself there.</p>
            <p className="text-xs">In a padded chat a message is limited to 10 parts; delete some text if the counter turns red. Other chats keep the 20-part limit. At most 3 filler parts are added: up to 0.0303 CHEESE extra when paid, or 0.0300 CHEESE extra from the daily free budget. Padded text remains eligible for free messaging while the budget covers it. This limits the extra padding cost, not the whole message. A one-part message is unchanged. If you switch padding off in a room that pads by default, your own message lengths show; other members' stay hidden.</p>
          </PrivacySection>
          {burnerSlot && <PrivacySection value="burner" title="🔥 Ephemeral (Burner) Chats" description="Who may propose a temporary chat to you.">{burnerSlot}</PrivacySection>}
          {quantumSlot && <PrivacySection value="quantum" title="⚛️ Quantum Shield" description="Post-quantum hybrid encryption for private chats.">{quantumSlot}</PrivacySection>}
          {rotationSlot && <PrivacySection value="rotation" title="🔄 Key rotation" description="Privately refresh your key and manage retained old keys.">{rotationSlot}</PrivacySection>}
          {nightcrawlerSlot && <PrivacySection value="nightcrawler" title="🌙 Nightcrawler Companion" description="Set up a local off-hours schedule with an isolated signing key.">{nightcrawlerSlot}</PrivacySection>}
          <PrivacySection value="anchor-tor" title="🧅 VPN, Tor & Anchor setup" description={loadAnchorTor() ? "Wallet link enabled · Follow the steps and check your connection." : "Start here · One guide for VPN, helper and Anchor before sign-in."}>
            <CryptAnchorTorPanel />
          </PrivacySection>
          <PrivacySection value="server" title="⚙️ Advanced: custom server & Tor checks" description={saved ? `${saved} · ${only ? 'Only this server' : 'Public backup allowed'}` : 'Public servers · Connect your own server or local Tor helper.'}>
            <p className="text-xs">The checkbox saves immediately. A new server is used only after Test &amp; connect succeeds.</p>
            <p>For the normal VPN and Tor setup, use “VPN, Tor &amp; Anchor setup” above. These controls are for a different server address or manual troubleshooting. The address is stored only in this browser; nothing goes through CHEESEHub.</p>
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
              <summary className="cursor-pointer font-semibold text-foreground">Manual Tor connection diagnostic</summary>
              <div className="mt-2 space-y-2 text-xs">
                <p>Use the complete setup above for downloads and startup steps. If you want to check Tor separately, this command is an additional diagnostic—not a replacement for Check now.</p>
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
                <p>If localhost fails, try http://127.0.0.1:8088 and allow local-network access if your browser asks. History testing can take up to 40 seconds. Keep the helper window open.</p>
              </div>
            </details>
          <p className="text-xs">Without Tor or a VPN, servers see your normal internet address. The helper protects only the connections described above; resource providers and wallet services may still see it. Sending, looking up a friend's key, timing, and the public record of who messaged whom still show your account.</p>
          </PrivacySection>
          <PrivacySection value="guidance" title="🔔 Warnings & tips" description={hiddenGuidance.length ? `${hiddenGuidance.length} hidden on this device.` : 'All warnings and tips are showing.'}>
            <p>Warnings and tips you ticked "don't show again" on stay hidden on this device only. YouTube videos always require an explicit play choice and use private mirrors only.</p>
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
