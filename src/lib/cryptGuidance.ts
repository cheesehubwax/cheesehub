// "Don't show this again" choices for CHEESECrypt warnings and tips. Device-local only:
// nothing is sent anywhere, and Privacy settings can bring every hidden one back.
// Consent gates (e.g. the per-play Google video warning) are deliberately NOT listed here.
import { cryptStorage } from '@/lib/cryptStorage';

export const CRYPT_GUIDANCE = {
  'external-link': '↗️ Warning before opening an outside link',
  'unverified-chat-link': '⚠️ Caution beside unverified message links',
  'direct-connection': '⚠️ Direct connection notice',
  'key-age': '🔄 Reminder to rotate an old key',
  'quantum-upgrade': '⚛️ Quantum Shield upgrade tip',
  'burner-start': '🔥 Explanation before proposing an Ephemeral (Burner) Chat to a friend',
  'burner-request': '⚠️ Safety warning for incoming Ephemeral (Burner) Chat requests',
} as const;
export type CryptGuidanceId = keyof typeof CRYPT_GUIDANCE;

export const GUIDANCE_KEY = 'cheesecrypt-guidance-hidden-v1';
export const GUIDANCE_EVENT = 'cheesecrypt-guidance';
const isId = (v: unknown): v is CryptGuidanceId => typeof v === 'string' && Object.prototype.hasOwnProperty.call(CRYPT_GUIDANCE, v);

/** Unknown, duplicate or malformed entries are dropped, so a damaged value shows warnings rather than hiding them. */
export function parseHiddenGuidance(raw: string | null): CryptGuidanceId[] {
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? [...new Set(list.filter(isId))] : [];
  } catch { return []; }
}

export const readHiddenGuidanceRaw = (): string | null => { try { return cryptStorage.getItem(GUIDANCE_KEY); } catch { return null; } };
export const loadHiddenGuidance = (): CryptGuidanceId[] => parseHiddenGuidance(readHiddenGuidanceRaw());
export const isGuidanceHidden = (id: CryptGuidanceId): boolean => loadHiddenGuidance().includes(id);

const announce = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event(GUIDANCE_EVENT)); };

export function hideGuidance(id: CryptGuidanceId): void {
  const hidden = loadHiddenGuidance();
  if (hidden.includes(id)) return;
  try { cryptStorage.setItem(GUIDANCE_KEY, JSON.stringify([...hidden, id])); } catch { /* storage blocked */ }
  announce();
}

export function showAllGuidance(): void {
  try { cryptStorage.removeItem(GUIDANCE_KEY); } catch { /* storage blocked */ }
  announce();
}

export function subscribeGuidance(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(GUIDANCE_EVENT, listener);
  window.addEventListener('storage', listener);
  return () => { window.removeEventListener(GUIDANCE_EVENT, listener); window.removeEventListener('storage', listener); };
}
