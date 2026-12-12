import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchFxHistory, fetchLiveCryptoUsd } from '@/lib/folio/fx';
import { fxLookup } from '@/lib/folio/fxCore';
import { coinOf, type CurrencyKey } from '@/components/admin/reserves/currency';

/**
 * BTC/ETH prices for the admin Reserves tab: CHEESEFolio's saved daily prices for
 * past days and its live price for now (same cached queries). Nothing is fetched
 * for WAX, USD or CHEESE, which use the prices saved with each day.
 */
export function useReserveCurrency(code: CurrencyKey) {
  const coin = coinOf(code);
  const fx = useQuery({
    queryKey: ['folio-fx'],
    queryFn: ({ signal }) => fetchFxHistory(signal),
    enabled: !!coin,
    staleTime: 60 * 60 * 1000,
  });
  const live = useQuery({
    queryKey: ['folio-crypto-live', coin],
    queryFn: ({ signal }) => fetchLiveCryptoUsd(coin!, signal),
    enabled: !!coin,
    staleTime: 60 * 1000,
    refetchInterval: 60 * 1000,
  });
  const series = coin ? fx.data?.[coin] : undefined;
  const at = useMemo(() => (coin && series ? fxLookup(coin, series) : null), [coin, series]);
  /** Coins per 1 USD on a recorded day (that day's close), or null when not saved. */
  const perUsdOn = useMemo(() => (date: string) => (at ? at(Date.parse(`${date}T00:00:00Z`)) : null), [at]);
  /** Coins per 1 USD now: the live price, else the last saved day. */
  const perUsdNow = !coin ? null : live.data ? 1 / live.data : at ? at(Date.now()) : null;
  return { perUsdOn, perUsdNow, loading: !!coin && (fx.isLoading || live.isLoading) };
}
