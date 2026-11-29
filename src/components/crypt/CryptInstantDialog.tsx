import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { INSTANT_IDLE_CHOICES, INSTANT_MIN_FREE_RAM, INSTANT_PERMISSION, needsRam, type InstantStatus } from '@/lib/cryptInstant';

/** Instant Messaging setup/removal dialog. Presentational: state and transactions live in useCryptInstant. */
export function CryptInstantDialog({ open, onOpenChange, account, ready, status, quoteRam, enable, restore, revoke, currentKey, idleLimit, setIdleLimit }: {
  open: boolean; onOpenChange: (v: boolean) => void; account: string; ready: boolean; status: InstantStatus | null;
  quoteRam: (s: InstantStatus | null) => Promise<{ needed: boolean; quantity: string | null }>;
  enable: (ramQuantity: string | null) => Promise<boolean>; revoke: () => Promise<boolean>;
  restore: (privateKey: string) => Promise<boolean>; currentKey: string | null; idleLimit: number; setIdleLimit: (ms: number) => void;
}) {
  const [agreed, setAgreed] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ram, setRam] = useState<{ needed: boolean; quantity: string | null } | null>(null);
  const [pasted, setPasted] = useState('');
  const [show, setShow] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const lowRam = needsRam(status);

  useEffect(() => {
    if (!open) return;
    setError(null); setPasted(''); setShow(false); setCopied(false); setConfirmNew(false);
    let live = true;
    void quoteRam(status).then(q => { if (live) setRam(q); });
    return () => { live = false; };
  }, [open, status, quoteRam]);

  const run = async (fn: () => Promise<boolean>) => {
    setBusy(true); setError(null);
    try { if (await fn()) onOpenChange(false); }
    catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.'); }
    finally { setBusy(false); }
  };
  const ramBlocked = lowRam && !ram?.quantity;
  const reusable = !ready && !!status?.exists && status.linked && status.keys.length === 1;
  const copyKey = async () => {
    if (!currentKey) return;
    try { await navigator.clipboard.writeText(currentKey); setCopied(true); }
    catch { setError('Could not copy. Allow clipboard access and try again.'); }
  };
  const idleSelect = (
    <label className="flex items-center gap-2 text-xs text-muted-foreground">Stay unlocked for
      <select aria-label="Stay unlocked for" value={idleLimit} onChange={e => setIdleLimit(Number(e.target.value))}
        className="rounded border border-border bg-background px-2 py-1 text-foreground">
        {INSTANT_IDLE_CHOICES.map(ms => <option key={ms} value={ms}>{ms / 3_600_000} hours</option>)}
      </select>
      of inactivity
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={v => { if (!busy) onOpenChange(v); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>⚡ Instant Messaging</DialogTitle></DialogHeader>
        {ready ? (
          <div className="space-y-3 text-sm">
            <p className="text-muted-foreground">Instant Messaging is on in this browser. Free text messages, replies, reactions and NFT shares send without an Anchor popup. Voice notes, tips, keys, room listings and paid messages still ask Anchor.</p>
            <p className="text-muted-foreground">Switching off removes the <code>{INSTANT_PERMISSION}</code> permission from {account} (one Anchor approval) and deletes the key from this browser.</p>
            {idleSelect}
            <div className="rounded border border-cheese/30 p-2 text-xs space-y-1">
              <Button size="sm" variant="outline" onClick={copyKey} disabled={!currentKey}>{copied ? 'Copied' : 'Copy current key'}</Button>
              <p className="text-muted-foreground">This key can only send free CHEESECrypt messages. Keep it private. Use it for Nightcrawler or another device so the key never needs replacing.</p>
            </div>
            {error && <p className="text-destructive text-xs">{error}</p>}
            <Button variant="outline" disabled={busy} onClick={() => run(revoke)}>{busy ? 'Waiting for Anchor…' : 'Switch off Instant Messaging'}</Button>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <p className="text-muted-foreground">Send free messages without an Anchor popup each time. One Anchor approval adds a messaging-only permission (<code>{INSTANT_PERMISSION}</code>) to {account}, whose key is kept in this browser.</p>
            <ul className="list-disc pl-5 text-xs text-muted-foreground space-y-1">
              <li>The permission can only send free CHEESECrypt messages. It cannot move WAX, CHEESE, NFTs or anything else.</li>
              <li>Anyone who gets into this browser could send messages as you until you switch it off. Use it only on your own device.</li>
              <li>Greymass Fuel usually covers each message's network cost. If it can't, your own CPU is used; when that runs out you'll be offered CHEESEUp to rent CPU with CHEESE.</li>
              <li>The key is kept only in this tab. It is deleted when you close the tab, or after the chosen time without typing, clicking or scrolling.</li>
            </ul>
            {idleSelect}
            {reusable && (
              <div className="rounded border border-cheese/30 p-2 text-xs space-y-2">
                <p>Instant Messaging is already set up for {account}. Paste its key to use it here with no Anchor approval and no change on chain.</p>
                <div className="flex gap-2">
                  <Input type={show ? 'text' : 'password'} aria-label="Existing Instant Messaging key" autoComplete="off" spellCheck={false}
                    value={pasted} onChange={e => setPasted(e.target.value)} placeholder="PVT_K1_… or 5…" className="h-8 text-xs" />
                  <Button size="sm" variant="ghost" onClick={() => setShow(v => !v)}>{show ? 'Hide' : 'Show'}</Button>
                </div>
                <Button size="sm" disabled={busy || !pasted.trim()} onClick={() => run(() => restore(pasted))}
                  className="bg-cheese text-primary-foreground hover:bg-cheese/90">Use my existing key</Button>
              </div>
            )}
            {lowRam && (
              <div className="rounded border border-cheese/30 p-2 text-xs space-y-1">
                <p>Your account has {status?.freeRam ?? 0} bytes of free RAM; the permission needs up to about {INSTANT_MIN_FREE_RAM}.</p>
                {ram?.quantity
                  ? <p>The same approval will send <b>{ram.quantity}</b> to ram.chz to buy RAM for {account} first (80% of that CHEESE is nulled).</p>
                  : <p className="text-destructive">{ram ? 'CHEESERam can\'t quote a RAM purchase right now.' : 'Checking CHEESERam…'}</p>}
                <Link to="/ram" className="text-cheese underline" onClick={() => onOpenChange(false)}>Or top up RAM on CHEESERam first</Link>
              </div>
            )}
            {error && <p className="text-destructive text-xs">{error}</p>}
            {status?.exists && confirmNew && (
              <p className="text-xs text-destructive">Creating a new key replaces the current one. Nightcrawler or other devices using the old key will stop sending until updated.</p>
            )}
            <Button disabled={busy || !agreed || ramBlocked || !status} variant={status?.exists ? 'outline' : 'default'}
              onClick={() => { if (status?.exists && !confirmNew) { setConfirmNew(true); return; } void run(() => enable(ram?.quantity ?? null)); }}
              className={status?.exists ? undefined : 'bg-cheese text-primary-foreground hover:bg-cheese/90'}>
              {busy ? 'Waiting for Anchor…' : status?.exists ? (confirmNew ? 'Replace key (Anchor)' : 'Create new key') : lowRam && ram?.quantity ? `Buy RAM & switch on` : 'Switch on Instant Messaging'}
            </Button>
            {!status && <p className="text-xs text-muted-foreground">Reading your account…</p>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
