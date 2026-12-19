import { useQuery } from '@tanstack/react-query';
import { cryptHistoryEndpoints, fetchCryptHistoryJson } from '@/lib/cryptNetworkPrivacy';
import { RAIN_TOKENS, rainTotal, verifyRain, type Rain } from '@/lib/cryptRain';
import { explorerTx } from '@/lib/explorer';
export function CryptRainCard({ rain, sender, txId, nameFor }: { rain: Rain; sender: string; txId: string; nameFor: (id: string) => string }) {
  const { data, isLoading } = useQuery({
    queryKey: ['crypt-rain', txId, sender, rain], enabled: !!txId, staleTime: Infinity, retry: 3,
    queryFn: async () => {
      for (const host of await cryptHistoryEndpoints()) {
        try {
          const j = await fetchCryptHistoryJson(host, `/v2/history/get_transaction?id=${encodeURIComponent(txId)}`);
          if (Array.isArray(j.actions) && j.actions.length) return verifyRain(sender, rain, j.actions);
        } catch { /* next permitted server, never bypass exclusive helper */ }
      }
      throw new Error('Rain not indexed yet');
    }, retryDelay: n => 3000 * (n + 1),
  });
  const symbol = RAIN_TOKENS[rain.token].symbol;
  return <span className="block rounded-md border border-primary/40 bg-primary/10 px-3 py-2">
    <span className="block font-semibold text-primary">🌧️ {nameFor(sender)} made it rain {rainTotal(rain)} {symbol}!</span>
    {rain.recipients.map(r => <span className="block text-xs mt-1" key={r.account}>@{nameFor(r.account)} · +{r.amount} {symbol}</span>)}
    <span className="block mt-2 text-xs text-muted-foreground">{isLoading ? 'Checking rain transfers…' : data === true ? '✅ All rain transfers verified on chain' : data === false ? '⚠️ Unverified rain — transfers do not match' : '⏳ Rain transfers not confirmed yet'}</span>
    {txId && <a className="text-xs underline" href={explorerTx(txId)} target="_blank" rel="noopener noreferrer">transaction</a>}
  </span>;
}
