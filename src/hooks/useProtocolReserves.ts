import { useQuery } from '@tanstack/react-query';
import { fetchProtocolReserves } from '@/lib/protocolReserves';

/** Live holdings of the protocol accounts (admin Reserves tab). */
export function useProtocolReserves(enabled: boolean, autoRefresh: boolean) {
  return useQuery({
    queryKey: ['protocol-reserves'],
    queryFn: () => fetchProtocolReserves(),
    enabled,
    staleTime: 60_000,
    refetchInterval: autoRefresh ? 5 * 60_000 : false,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}
