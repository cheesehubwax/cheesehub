import { useQuery } from '@tanstack/react-query';
import { fetchReservesHistory } from '@/lib/protocolReservesHistory';

/** Recorded daily reserves, valued in the browser (admin Reserves tab). */
export function useReservesHistory(enabled: boolean) {
  return useQuery({
    queryKey: ['protocol-reserves-history'],
    queryFn: fetchReservesHistory,
    enabled,
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}
