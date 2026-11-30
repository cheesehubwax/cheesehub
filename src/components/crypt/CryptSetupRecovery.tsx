import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { loadPendingSetup } from '@/lib/cryptKeySetupRecovery';

export function CryptSetupRecovery({ account, busy, onRecover }: { account: string; busy: boolean; onRecover: (txId: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [txId, setTxId] = useState(() => loadPendingSetup(account)?.txId ?? '');
  return <div className="space-y-3 text-left">
    <Button variant="outline" className="w-full" disabled={busy} onClick={() => setOpen(v => !v)}>Paid recently? Check transaction</Button>
    {open && <>
      <label className="text-sm" htmlFor="crypt-setup-transaction">Key-creation transaction ID</label>
      <Input id="crypt-setup-transaction" value={txId} onChange={e => setTxId(e.target.value.trim())} placeholder="64-character transaction ID" autoComplete="off" />
      <p className="text-xs text-muted-foreground">Only for interrupted setup within two hours of payment. Check Files or Downloads first. This cannot recover a lost key or its old messages, and the chain cannot tell whether you saved a key elsewhere.</p>
      <Button className="w-full" disabled={busy || !/^[a-f0-9]{64}$/i.test(txId)} onClick={() => void onRecover(txId)}>{busy ? 'Checking payment / locking…' : 'Check payment & finish setup'}</Button>
    </>}
  </div>;
}