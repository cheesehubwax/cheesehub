import { useMemo, useSyncExternalStore } from 'react';
import { parseHiddenGuidance, readHiddenGuidanceRaw, subscribeGuidance, type CryptGuidanceId } from '@/lib/cryptGuidance';

/** Warnings and tips this device chose not to see again; updates live in every open tab. */
export function useHiddenCryptGuidance(): CryptGuidanceId[] {
  const raw = useSyncExternalStore(subscribeGuidance, readHiddenGuidanceRaw, () => null);
  return useMemo(() => parseHiddenGuidance(raw), [raw]);
}

export const useCryptGuidanceHidden = (id: CryptGuidanceId): boolean => useHiddenCryptGuidance().includes(id);
