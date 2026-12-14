import { useState, useSyncExternalStore } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CryptDontShowAgain } from '@/components/crypt/CryptDontShowAgain';
import { CryptTrustBadge } from '@/components/crypt/CryptTrustBadge';
import { PixelAvatar } from '@/components/crypt/PixelAvatar';
import type { BurnerThread } from '@/hooks/useCryptBurner';
import type { CryptAvatar } from '@/lib/cryptAvatar';
import { cn } from '@/lib/utils';
import { hideGuidance, parseHiddenGuidance, readHiddenGuidanceRaw, subscribeGuidance } from '@/lib/cryptGuidance';

const cheeseButton = 'h-7 bg-cheese text-primary-foreground hover:bg-cheese/90';
const ACCOUNT = /^[a-z1-5.]{1,12}$/;

const minutesLeft = (until: number, now: number) => Math.max(1, Math.ceil((until - now) / 60_000));
const timeLeft = (until: number, now: number) => {
  const m = minutesLeft(until, now);
  return m >= 120 ? `${Math.floor(m / 60)} hours` : m >= 60 ? `1 hour ${m - 60} min` : `${m} min`;
};

/** Chat id of the temporary thread with `peer`; never a WAX account or a group id. */
export const BURN_ID = 'burn:';
export const burnId = (peer: string) => `${BURN_ID}${peer}`;
export const burnPeerOf = (id: string | null | undefined): string | null => id?.startsWith(BURN_ID) ? id.slice(BURN_ID.length) : null;

/**
 * Ephemeral chats in the chat list: proposals to answer, my waiting requests, open threads and threads the
 * other side still holds that this tab can no longer read. Presentational; nothing here is stored.
 */
export function BurnerThreads({ threads, active, now, busy, nameFor, avatars, unread, onOpen, onNew, onAccept, onDecline, onBlock, onCancel, onTellEnded }: {
  threads: readonly BurnerThread[]; active: string | null; now: number; busy: boolean; nameFor: (id: string) => string;
  avatars: Record<string, CryptAvatar | undefined>; unread: Record<string, number>;
  onOpen: (peer: string) => void; onNew: () => void; onAccept: (peer: string) => void; onDecline: (sid: string) => void;
  onBlock: (peer: string) => void; onCancel: (peer: string, sid: string) => void; onTellEnded: (peer: string, sid: string) => void;
}) {
  const hidden = useSyncExternalStore(subscribeGuidance, readHiddenGuidanceRaw, () => null);
  const showRequestWarning = threads.some(t => t.status.incoming) && !parseHiddenGuidance(hidden).includes('burner-request');
  return <section aria-label="Ephemeral (Burner) Chats" className="space-y-2 rounded-md border border-cheese/30 bg-cheese/5 p-2">
    <div className="flex items-center justify-between px-1">
      <h2 className="text-[10px] font-bold uppercase tracking-wider text-cheese">🔥 Ephemeral (Burner) Chats</h2>
      <Button size="sm" variant="ghost" className="h-6 gap-1 px-1.5 text-[11px] text-cheese hover:text-cheese" aria-label="New Ephemeral (Burner) Chat" title="Propose a temporary chat to a friend or any account with a CHEESECrypt key" onClick={onNew}><Plus className="h-3 w-3" /> New</Button>
    </div>
    {!threads.length && <p className="px-1 text-[11px] text-muted-foreground">Temporary chats that vanish when they end. None open.</p>}
    {showRequestWarning && <aside aria-label="Ephemeral (Burner) Chat request safety" className="space-y-2 rounded-md border border-cheese/50 bg-cheese/10 p-2 text-xs">
      <p className="font-semibold text-cheese">⚠️ Only accept Ephemeral (Burner) Chat requests from friends you know and trust.</p>
      <p>A stranger may impersonate someone, scam you, pressure you or send unwanted content. Encryption and Respect badges do not prove who they are or make them trustworthy. Never share private keys, recovery phrases or sensitive information, and do not send money or open links at their request.</p>
      <p>The other person can copy or screenshot your messages. When the chat ends, this app cannot recover its readable history—even from a key backup—so you may lose records of abuse or a scam. Encrypted copies and public transaction metadata still remain on chain. Decline or block anyone you do not trust.</p>
      <CryptDontShowAgain checked={false} onChange={checked => { if (checked) hideGuidance('burner-request'); }} />
    </aside>}
    {threads.map(({ peer, friend, status }) => {
      const st = status.state, name = nameFor(peer), u = unread[peer] ?? 0;
      return <div key={peer} className="space-y-1.5 px-1">
        {status.incoming && <div role="status" className="space-y-1.5">
          <p className="flex flex-wrap items-center gap-1 break-words text-xs"><span className="font-semibold">{name}</span>
            {!friend && <><CryptTrustBadge account={peer} variant="inline" /><span className="rounded border border-border px-1 text-[10px] text-muted-foreground">not a friend</span></>}
            <span>proposes an Ephemeral (Burner) Chat.</span></p>
          {st.phase === 'active' && <p className="text-[11px] text-muted-foreground">Their side of the open one is gone; accepting replaces it.</p>}
          <div className="flex flex-wrap gap-1">
            <Button size="sm" disabled={busy} className={cheeseButton} aria-label={`Accept Ephemeral (Burner) Chat with ${peer}`} title="Accepting sends one message, paid from your wallet" onClick={() => onAccept(peer)}>Accept</Button>
            <Button size="sm" variant="outline" className="h-7" aria-label={`Decline Ephemeral (Burner) Chat with ${peer}`} onClick={() => onDecline(status.incoming!.sid)}>Decline</Button>
            {!friend && <Button size="sm" variant="ghost" className="h-7 text-destructive" aria-label={`Block ${peer}`}
              onClick={() => { if (window.confirm(`Block ${peer}? Their messages and proposals will be hidden on this device.`)) onBlock(peer); }}>Block</Button>}
          </div>
        </div>}
        {st.phase === 'active' && <Button variant="ghost" onClick={() => onOpen(peer)} aria-label={`Open Ephemeral (Burner) Chat with ${name}${u ? `, ${u} unread` : ''}`} aria-current={active === burnId(peer) ? 'true' : undefined}
          className={cn('h-auto w-full justify-start gap-2 px-2 py-1.5 text-left', active === burnId(peer) && 'bg-cheese/15 text-cheese')}>
          <PixelAvatar account={peer} avatar={avatars[peer]} />
          <span className="min-w-0 flex-1"><span className="block break-words text-sm">🔥 {name}</span>
            <span className="block text-[10px] font-normal text-muted-foreground">ends by itself in {timeLeft(st.expiresAt, now)}</span></span>
          {u > 0 && <span aria-hidden className="min-w-5 h-5 shrink-0 rounded-full bg-cheese px-1.5 text-center text-[11px] font-bold leading-5 text-primary-foreground">{u > 99 ? '99+' : u}</span>}
        </Button>}
        {st.phase === 'outgoing' && <div role="status" className="flex flex-wrap items-center gap-1">
          <p className="min-w-0 flex-1 break-words text-xs text-muted-foreground">Waiting for <span className="text-foreground">{name}</span> to accept (about {minutesLeft(st.expiresAt, now)} min left). Keep this tab open.</p>
          <Button size="sm" variant="ghost" disabled={busy} className="h-7" aria-label={`Cancel proposal to ${peer}`} onClick={() => onCancel(peer, st.sid)}>Cancel</Button>
        </div>}
        {st.phase === 'lost' && !status.incoming && <div role="status" className="space-y-1.5">
          <p className="break-words text-xs text-muted-foreground"><span className="text-foreground">{name}</span> still has an Ephemeral (Burner) Chat open with you, but its key is no longer in this tab (a lock, reload or closed tab erased it). You can't read it here, and they may keep writing into it.</p>
          <Button size="sm" disabled={busy} className={cheeseButton} onClick={() => onTellEnded(peer, st.sid)}>Tell {name} it ended</Button>
        </div>}
      </div>;
    })}
  </section>;
}

/** Status line above an open ephemeral thread. */
export function BurnerThreadBar({ name, expiresAt, now, busy, onEnd }: { name: string; expiresAt: number; now: number; busy: boolean; onEnd: () => void }) {
  return <div role="status" className="mx-4 mt-2 flex flex-wrap items-center gap-2 rounded-md border border-cheese/60 bg-cheese/15 px-3 py-2 text-xs">
    <span className="min-w-0 flex-1"><span className="font-semibold text-cheese">🔥 Ephemeral (Burner) Chat with {name}.</span>{' '}
      Text and reactions only, kept in memory on both sides and sent with stealth delivery. Each one is paid from your own wallet and approved there, never from the free budget. It vanishes when either of you ends it, locks, reloads or closes the tab, and by itself in {timeLeft(expiresAt, now)}.</span>
    <Button size="sm" disabled={busy} variant="destructive" className="h-7" onClick={onEnd}>End &amp; shred keys</Button>
  </div>;
}

/**
 * Explains an ephemeral chat before the proposal is sent. With no `peer` it also asks which account to
 * propose to. The "don't show again" box is offered only for a known friend and saved only on going ahead.
 */
export function BurnerStartDialog({ open, onOpenChange, peer, name, cost, busy, onStart }: {
  open: boolean; onOpenChange: (v: boolean) => void; peer: string | null; name: string; cost: string; busy: boolean;
  onStart: (account: string, dontShowAgain: boolean) => void;
}) {
  const [never, setNever] = useState(false);
  const [typed, setTyped] = useState('');
  const account = peer ?? typed.trim().toLowerCase();
  const who = peer ? name : 'They';
  const close = (v: boolean) => { onOpenChange(v); if (!v) { setNever(false); setTyped(''); } };
  return <Dialog open={open} onOpenChange={close}>
    <DialogContent className="max-w-md">
      <DialogHeader>
        <DialogTitle>🔥 {peer ? `Propose an Ephemeral (Burner) Chat to ${name}?` : 'New Ephemeral (Burner) Chat'}</DialogTitle>
        <DialogDescription>A temporary thread, apart from your ordinary chats, that vanishes for both of you when it ends.</DialogDescription>
      </DialogHeader>
      {!peer && <div className="space-y-1">
        <label htmlFor="crypt-burner-account" className="text-xs font-medium">WAX account</label>
        <Input id="crypt-burner-account" value={typed} maxLength={12} autoComplete="off" spellCheck={false} placeholder="a friend or any account with a CHEESECrypt key"
          onChange={e => setTyped(e.target.value)} />
        <p className="text-[11px] text-muted-foreground">Someone who isn't your friend sees it only if they allow proposals from anyone. If their key isn't in your friends list, it is looked up from the chain.</p>
      </div>}
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>{who} must accept within 15 minutes, and you must keep this tab open until then.</li>
        <li>Every message is locked with its own one-use key, held only in memory and overwritten as soon as the message is sent or read. Messages are never saved and never shown in an ordinary chat. Everything still held is overwritten when either of you ends the chat, locks CHEESECrypt, reloads or closes the tab, and after 24 hours at the latest.</li>
        <li>After that this app can no longer open them, even with your key backup. They are gone for both of you.</li>
        <li>Messages always use stealth delivery, so the chain does not name who you are writing to. Your own account, the time and the size still show, and the scrambled copies stay on chain for good.</li>
        <li>A proposal to someone who isn't your friend is one ordinary message addressed to them, so that first step does show the two accounts.</li>
        <li>The other person can still copy, photograph or screenshot what they read. Overwriting memory is best effort in a browser.</li>
        <li>Text and reactions only. No tips.</li>
        <li>Experimental and not independently reviewed. Don't use it for anything you are required to keep a record of.</li>
        <li>You pay for it yourself: the proposal, every message and reaction, and ending the chat each cost the ordinary message fee ({cost} per part) from your own wallet and are approved there. The daily free budget and ⚡ Instant Messaging are never used in an Ephemeral (Burner) Chat. Accepting costs {name || 'the other person'} one message fee too.</li>
        <li>Because these messages are always paid, someone studying the chain may guess that a paid stealth message is ephemeral traffic. It still doesn't show who it is for.</li>
      </ul>
      {peer && <CryptDontShowAgain checked={never} onChange={setNever} />}
      <DialogFooter>
        <Button variant="outline" onClick={() => close(false)}>Cancel</Button>
        <Button disabled={busy || !ACCOUNT.test(account)} className="bg-cheese text-primary-foreground hover:bg-cheese/90" onClick={() => { onStart(account, !!peer && never); setNever(false); setTyped(''); }}>Send proposal</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

/** Privacy setting: who may propose an ephemeral chat. Friends only unless this box is ticked. */
export function BurnerStrangersSetting({ enabled, onChange }: { enabled: boolean; onChange: (v: boolean) => void }) {
  return <div className="space-y-2 text-sm">
    <p>Friends can always propose an Ephemeral (Burner) Chat to you. Nothing opens until you accept.</p>
    <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-1" checked={enabled} onChange={e => onChange(e.target.checked)} />
      <span><span className="text-foreground">Also allow proposals from people who aren't my friends</span>
        <span className="block text-xs">Off by default. When on, a proposal from any account with a published key shows in your chat list with Accept, Decline and Block. To read them, CHEESECrypt looks up the published key of accounts that wrote to you in the last 15 minutes (up to 10), which names those accounts to the history server. This setting stays on this device.</span></span>
    </label>
  </div>;
}
