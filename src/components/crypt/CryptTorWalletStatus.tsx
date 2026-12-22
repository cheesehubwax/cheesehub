import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { loadCustomEndpoint, loadCustomOnly } from '@/lib/cryptNetworkPrivacy';
import { isLoopbackHelper } from '@/lib/cryptMediaProxy';
import { createWalletRpcFetch, TorWalletReadError } from '@/lib/walletRpcFetch';
import { STATIC_ENDPOINTS } from '@/lib/endpointHealth';

/** Only a local helper lookup: never contacts a public node or opens a wallet prompt. */
export function CryptTorWalletStatus({ disabled = false }: { disabled?: boolean }) {
  const base = loadCustomEndpoint();
  const enabled = loadCustomOnly() && isLoopbackHelper(base);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<{ checking: boolean; error?: string }>({ checking: true });
  useEffect(() => {
    if (!enabled || !base) return;
    const controller = new AbortController();
    setStatus({ checking: true });
    const transport = createWalletRpcFetch(undefined, { onCrypt: () => true, prepRoute: async () => ({ kind: 'tor', base }) });
    void (async () => {
      try {
        // A helper capabilities/port response alone cannot prove Tor can complete a chain lookup.
        const response = await transport(`${STATIC_ENDPOINTS['chain-api'][0]}/v1/chain/get_info`, { signal: controller.signal });
        const info = await response.json();
        if (!response.ok || !Number.isSafeInteger(info?.head_block_num) || info.head_block_num <= 0) throw new TorWalletReadError('unavailable');
        if (!controller.signal.aborted) setStatus({ checking: false });
      } catch (error) {
        if (!controller.signal.aborted) setStatus({ checking: false, error: error instanceof TorWalletReadError ? error.message : new TorWalletReadError('unavailable').message });
      }
    })();
    return () => controller.abort();
  }, [base, enabled, attempt]);
  if (!enabled) return null;
  return <div className="space-y-2 rounded-md border border-cheese/30 p-3 text-left text-xs" role="status" aria-live="polite">
    <p className="font-semibold text-foreground">“Use only this server” is enabled</p>
    <p className={status.error ? 'text-destructive' : 'text-muted-foreground'}>{status.checking
      ? 'Checking your Tor helper before unlocking…'
      : status.error ?? 'Your helper completed a WAX lookup through its Tor connection just now. This does not verify your VPN or the Anchor app’s connection.'}</p>
    <Button size="sm" variant="outline" disabled={disabled || status.checking} onClick={() => setAttempt(n => n + 1)}>Check Tor & helper again</Button>
  </div>;
}