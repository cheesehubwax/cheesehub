import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CryptDontShowAgain } from '@/components/crypt/CryptDontShowAgain';

const bar = 'mx-4 mt-2 flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-xs';
const cheeseButton = 'h-7 bg-cheese text-primary-foreground hover:bg-cheese/90';

const minutesLeft = (until: number, now: number) => Math.max(1, Math.ceil((until - now) / 60_000));
const timeLeft = (until: number, now: number) => {
  const m = minutesLeft(until, now);
  return m >= 120 ? `${Math.floor(m / 60)} hours` : m >= 60 ? `1 hour ${m - 60} min` : `${m} min`;
};

export type BurnerBarState =
  | { phase: 'none' }
  | { phase: 'outgoing'; expiresAt: number }
  | { phase: 'active'; expiresAt: number }
  | { phase: 'lost' };

/**
 * Burner session status for the open private chat: an incoming request, my waiting request, the live
 * session, or a session history shows as open that this tab can no longer read. Presentational.
 */
export function BurnerBar({ name, state, incoming, now, busy, onAccept, onIgnore, onEnd, onCancel, onTellEnded }: {
  name: string; state: BurnerBarState; incoming: boolean; now: number; busy: boolean;
  onAccept: () => void; onIgnore: () => void; onEnd: () => void; onCancel: () => void; onTellEnded: () => void;
}) {
  return <>
    {incoming && <div role="status" className={`${bar} border-cheese/40 bg-cheese/10`}>
      <span className="min-w-0 flex-1"><span className="font-semibold text-cheese">🔥 {name} wants a burner session.</span>{' '}
        {state.phase === 'active' ? 'Their side of the current one is gone; accepting replaces it. ' : ''}
        New text here would be locked with a one-time key kept only in memory on both sides and gone when either of you ends it, locks or closes the tab. The scrambled copies stay on chain; your account, the time and the size still show.</span>
      <Button size="sm" disabled={busy} className={cheeseButton} onClick={onAccept}>Accept</Button>
      <Button size="sm" variant="ghost" className="h-7" onClick={onIgnore}>Ignore</Button>
    </div>}
    {state.phase === 'active' && <div role="status" className={`${bar} border-cheese/60 bg-cheese/15`}>
      <span className="min-w-0 flex-1"><span className="font-semibold text-cheese">🔥 Burner session on.</span>{' '}
        New text and reactions here can be read only until it ends. Voice notes are off. Ends by itself in {timeLeft(state.expiresAt, now)}.</span>
      <Button size="sm" disabled={busy} variant="destructive" className="h-7" onClick={onEnd}>End &amp; shred keys</Button>
    </div>}
    {state.phase === 'outgoing' && <div role="status" className={`${bar} border-border bg-muted/40`}>
      <span className="min-w-0 flex-1 text-muted-foreground">🔥 Burner session request sent. Waiting for {name} to accept (about {minutesLeft(state.expiresAt, now)} min left). Keep this tab open: a reload cancels it.</span>
      <Button size="sm" variant="ghost" disabled={busy} className="h-7" onClick={onCancel}>Cancel</Button>
    </div>}
    {state.phase === 'lost' && !incoming && <div role="status" className={`${bar} border-border bg-muted/40`}>
      <span className="min-w-0 flex-1 text-muted-foreground">🔥 A burner session with {name} is still open on their side, but its key is no longer in this tab (a lock, reload or closed tab erased it). Its messages can't be read here, and {name} may keep writing into it.</span>
      <Button size="sm" disabled={busy} className={cheeseButton} onClick={onTellEnded}>Tell {name} it ended</Button>
    </div>}
  </>;
}

/** Explains a burner session before the request is sent. The box is saved only when the reader goes ahead. */
export function BurnerStartDialog({ open, onOpenChange, name, cost, onStart }: {
  open: boolean; onOpenChange: (v: boolean) => void; name: string; cost: string; onStart: (dontShowAgain: boolean) => void;
}) {
  const [never, setNever] = useState(false);
  return <Dialog open={open} onOpenChange={v => { onOpenChange(v); if (!v) setNever(false); }}>
    <DialogContent className="max-w-md">
      <DialogHeader>
        <DialogTitle>🔥 Start a burner session with {name}?</DialogTitle>
        <DialogDescription>Text you both send while it is on can be read only until the session ends.</DialogDescription>
      </DialogHeader>
      <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>Both of you must be here: {name} has 15 minutes to accept, and you must keep this tab open until then.</li>
        <li>The messages are locked with a one-time key that is kept only in memory, never saved. It is overwritten when either of you ends the session, locks CHEESECrypt, reloads or closes the tab, and after 24 hours at the latest.</li>
        <li>After that this app can no longer open them, even with your key backup. They are gone for both of you.</li>
        <li>The scrambled copies stay on the WAX chain for good, and your account, the time and the size still show. With stealth delivery on, {name}'s account is not named.</li>
        <li>{name} can still copy, photograph or screenshot what they read. Overwriting memory is best effort in a browser.</li>
        <li>Text and reactions only: voice notes are off while it is on. Earlier and later messages stay ordinary.</li>
        <li>Experimental and not independently reviewed. Don't use it for anything you are required to keep a record of.</li>
        <li>The request is one ordinary message ({cost}, or free while the daily free budget lasts).</li>
      </ul>
      <CryptDontShowAgain checked={never} onChange={setNever} />
      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button className="bg-cheese text-primary-foreground hover:bg-cheese/90" onClick={() => { onStart(never); setNever(false); }}>Send request</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
