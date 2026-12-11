import { CryptDontShowAgain } from '@/components/crypt/CryptDontShowAgain';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

/** Slim, non-blocking prompt shown to keys made before Quantum Shield. */
export function QuantumUpgradeBanner({ onUpgrade, onLater, onNever }: { onUpgrade: () => void; onLater: () => void; onNever?: () => void }) {
  return <div role="status" className="mx-4 mt-2 flex flex-wrap items-center gap-2 rounded-md border border-cheese/40 bg-cheese/10 px-3 py-2 text-xs">
    <span className="min-w-0 flex-1"><span className="font-semibold text-cheese">⚛️ Quantum Shield:</span> prepare your key for experimental Quantum Shield chats and rooms. Free reseal; nothing broadcast.</span>
    <Button size="sm" className="h-7 bg-cheese text-primary-foreground hover:bg-cheese/90" onClick={onUpgrade}>Upgrade now</Button>
    <Button size="sm" variant="ghost" className="h-7" onClick={onLater}>Later</Button>
    {onNever && <CryptDontShowAgain className="basis-full" checked={false} onChange={on => { if (on) onNever(); }} />}
  </div>;
}

/** Explains the upgrade, runs it, then offers a refreshed backup file. */
export function QuantumUpgradeDialog({ open, onOpenChange, onUpgrade, onDownload }: {
  open: boolean; onOpenChange: (v: boolean) => void;
  onUpgrade: () => Promise<{ backedUp: boolean }>; onDownload: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ backedUp: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = (v: boolean) => { if (busy) return; onOpenChange(v); if (!v) { setDone(null); setError(null); } };
  return <Dialog open={open} onOpenChange={close}>
    <DialogContent className="max-w-md">
      <DialogHeader>
        <DialogTitle>⚛️ Quantum Shield upgrade</DialogTitle>
        <DialogDescription>{done ? 'Your key is upgraded.' : 'Adds a post-quantum key to your locked key file on this device.'}</DialogDescription>
      </DialogHeader>
      {!done ? <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>Free: 0 CHEESE, no transaction and two Anchor approvals, nothing broadcast.</li>
        <li>Sealed inside your existing wallet-locked file.</li>
        <li>Your account, friends and chats stay the same.</li>
        <li>Experimental, not independently reviewed: use non-sensitive test messages.</li>
        <li>Direct chats switch only after a separate handshake. Public rooms that require Quantum Shield use it for their room key. Private groups and voice are unchanged.</li>
      </ul> : <p className="text-sm text-muted-foreground">{done.backedUp ? 'Your saved backup in the key folder was refreshed.' : 'Download the updated backup so other devices and restores keep the quantum key. Older backups still open, without it.'}</p>}
      {error && <p className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        {!done ? <Button disabled={busy} className="bg-cheese text-primary-foreground hover:bg-cheese/90" onClick={async () => {
          setBusy(true); setError(null);
          try { setDone(await onUpgrade()); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
        }}>{busy ? 'Upgrading…' : 'Reseal with Anchor'}</Button>
          : <>{!done.backedUp && <Button variant="outline" onClick={onDownload}>Download updated backup</Button>}<Button onClick={() => close(false)}>Done</Button></>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

/** In-chat notice when a friend asks to turn Quantum Shield on, or while my request waits. */
export function QuantumOfferNotice({ name, incoming, waiting, upgraded, cost, busy, onAccept, onUpgrade }: {
  name: string; incoming: boolean; waiting: boolean; upgraded: boolean; cost: string; busy: boolean;
  onAccept: () => void; onUpgrade: () => void;
}) {
  if (!incoming && !waiting) return null;
  return <div role="status" className="mx-4 mt-2 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
    {incoming ? <>
      <span className="min-w-0 flex-1">⚛️ {name} wants to test experimental Quantum Shield.{!upgraded && ' Upgrade your key to accept.'}</span>
      {upgraded ? <Button size="sm" disabled={busy} className="h-7 bg-cheese text-primary-foreground hover:bg-cheese/90" onClick={onAccept}>Accept ({cost})</Button>
        : <Button size="sm" className="h-7 bg-cheese text-primary-foreground hover:bg-cheese/90" onClick={onUpgrade}>Upgrade now</Button>}
    </> : <span className="min-w-0 flex-1 text-muted-foreground">⚛️ Experimental Quantum Shield request sent. Waiting for {name} to accept.</span>}
  </div>;
}
