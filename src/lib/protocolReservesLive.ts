// Browser reads for the admin Reserves tab: health-ordered, hedged chain nodes
// for chain data, Alcor for prices and pool discovery.
import { fetchTableRows, waxRpcCall, fetchAllTokenBalances } from '@/lib/waxRpcFallback';
import { fetchAllAmmPools } from '@/lib/lpVenues';
import { fetchRamPricePerByte } from '@/lib/cheeseRam';
import { pricesFromAlcor, type AlcorTokenRow, type RawAccount, type ReservesIO } from '@/lib/protocolReserves';

const ALCOR_API = 'https://wax.alcor.exchange/api/v2';

async function alcorJson<T>(path: string): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12_000);
  try {
    const res = await fetch(`${ALCOR_API}${path}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`Alcor ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const LIVE_IO: ReservesIO = {
  prices: async () => {
    const rows = await alcorJson<AlcorTokenRow[]>('/tokens');
    if (!Array.isArray(rows) || rows.length === 0) throw new Error('Alcor token list unavailable');
    return pricesFromAlcor(rows);
  },
  ramPrice: fetchRamPricePerByte,
  account: (account) => waxRpcCall<RawAccount['info']>('/v1/chain/get_account', { account_name: account }),
  tableRows: (params) => fetchTableRows(params),
  balance: async (code, account, symbol) => {
    const rows = await waxRpcCall<string[]>('/v1/chain/get_currency_balance', { code, account, symbol });
    if (!Array.isArray(rows)) throw new Error('Unexpected balance answer');
    const n = parseFloat(String(rows[0] ?? '').split(' ')[0] ?? '');
    return Number.isFinite(n) ? n : 0;
  },
  tokens: async (account) => {
    const res = await fetchAllTokenBalances(account);
    return {
      list: res.tokens.map((t) => ({ contract: t.contract, symbol: t.symbol, amount: Number(t.amount) || 0 })),
      stale: res.isStale,
    };
  },
  contractBalances: async (code, account) => {
    const rows = await waxRpcCall<string[]>('/v1/chain/get_currency_balance', { code, account });
    if (!Array.isArray(rows)) throw new Error('Unexpected balance answer');
    return rows;
  },
  alcorPoolIds: async (account) => {
    const data = await alcorJson<{ pool?: number; closed?: boolean }[]>(`/account/${encodeURIComponent(account)}/positions`);
    if (!Array.isArray(data)) throw new Error('Unexpected Alcor positions');
    return [...new Set(data.filter((p) => !p.closed && Number.isFinite(Number(p.pool))).map((p) => Number(p.pool)))];
  },
  ammPools: fetchAllAmmPools,
};
