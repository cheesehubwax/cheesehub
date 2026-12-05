import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { KEY_CREATION_QUANTITY } from '@/lib/cheeseCrypt';
import { findRecentCreationPayment } from '@/lib/cryptKeySetupRecovery';

type PaymentCheck =
  | { status: 'checking' | 'clear' | 'error' }
  | { status: 'found'; txId: string };

/** Paid key creation with an automatic duplicate-payment guard. */
export function CryptCreationPaymentDialog({ account, busy, agreed, canLock, onCancel, onRecover, onPay }: {
  account: string;
  busy: boolean;
  agreed: boolean;
  canLock: boolean;
  onCancel: () => void;
  onRecover: (txId: string) => Promise<void>;
  onPay: () => void;
}) {
  const [check, setCheck] = useState<PaymentCheck>({ status: 'checking' });
  const attempt = useRef(0);
  const recover = useRef(onRecover);
  recover.current = onRecover;

  const runCheck = useCallback(async () => {
    const id = ++attempt.current;
    setCheck({ status: 'checking' });
    try {
      const txId = await findRecentCreationPayment(account);
      if (id !== attempt.current) return;
      if (!txId) { setCheck({ status: 'clear' }); return; }
      setCheck({ status: 'found', txId });
      await recover.current(txId);
    } catch {
      if (id === attempt.current) setCheck({ status: 'error' });
    }
  }, [account]);

  useEffect(() => {
    void runCheck();
    return () => { attempt.current++; };
  }, [runCheck]);

  return <Dialog open onOpenChange={open => { if (!open && !busy) onCancel(); }}>
    <DialogContent className="max-w-md" aria-describedby="crypt-creation-fee" onEscapeKeyDown={event => { if (busy) event.preventDefault(); }} onPointerDownOutside={event => { if (busy) event.preventDefault(); }}>
      <DialogHeader><DialogTitle>🔑 Create your messaging key</DialogTitle></DialogHeader>
      <div id="crypt-creation-fee" className="space-y-3 text-sm text-muted-foreground">
        <p>1. Pay {KEY_CREATION_QUANTITY} in Anchor: 400 CHEESE to eosio.null and 100 CHEESE to xcheeseliqst.</p>
        <p>2. Return here and approve two free Anchor signatures to lock your key. They are never broadcast (0 CHEESE).</p>
        <p>3. Return here and save your locked backup to Files or Downloads.</p>
        <p>Keep this tab open between approvals. If interrupted, retry locking for free or check your payment from setup. Your public key is not published.</p>
      </div>
      <div className="rounded-md border border-border bg-muted/30 p-3 text-xs" aria-live="polite">
        {check.status === 'checking' && <p>Checking for a recent key payment before Anchor opens…</p>}
        {check.status === 'clear' && <p>No recent key-creation payment was found. The final payment check runs again before Anchor opens.</p>}
        {check.status === 'found' && <p>Recent payment found (<span className="font-mono break-all">{check.txId}</span>). Finishing setup without charging again.</p>}
        {check.status === 'error' && <p className="text-destructive">Recent payments could not be checked. Payment is paused to prevent a duplicate charge. Check your connection and retry.</p>}
      </div>
      {check.status === 'error' && <Button variant="outline" className="w-full" disabled={busy} onClick={() => void runCheck()}>Retry payment check</Button>}
      <Button disabled={busy || !agreed || !canLock || check.status !== 'clear'} onClick={onPay}>
        {busy ? 'Finishing setup…' : check.status === 'checking' ? 'Checking recent payments…' : check.status === 'error' ? 'Payment paused' : 'Pay 500 CHEESE & create key'}
      </Button>
      <Button variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
    </DialogContent>
  </Dialog>;
}
