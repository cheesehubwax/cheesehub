/**
 * Session-only map of Quantum Shield message keys, filled from the unlocked key (saveKey) and
 * overwritten on lock. Keyed by the contact's public key and my secret handle so retired pairs keep
 * reading. Every key is masked in memory; nothing here is ever text.
 */
import { messageKeyFromRoot, type PqcMaterial } from '@/lib/cryptPqcState';
import { wipeKey, type MaskedKey } from '@/lib/cryptMaskedKey';

interface KeyLike { account: string; publicKey: string; secretKey: MaskedKey; retired?: { publicKey: string; secretKey: MaskedKey }[]; pqc?: PqcMaterial }

const recv = new Map<string, MaskedKey[]>();
const send = new Map<string, MaskedKey>();
const owned = new Map<string, string[]>();
const id = (theirPub: string, mySecret: MaskedKey) => `${theirPub}|${mySecret.id}`;

export function clearHybridKeys(account?: string) {
  const accounts = account === undefined ? [...owned.keys()] : [account];
  for (const a of accounts) {
    for (const i of owned.get(a) ?? []) {
      wipeKey(...(recv.get(i) ?? []));
      recv.delete(i); send.delete(i);
    }
    owned.delete(a);
  }
}

export function syncHybridKeys(k: KeyLike) {
  clearHybridKeys(k.account);
  const sessions = k.pqc?.sessions ?? [];
  if (!sessions.length) return;
  const secrets = new Map<string, MaskedKey>([[k.publicKey, k.secretKey], ...(k.retired ?? []).map(r => [r.publicKey, r.secretKey] as [string, MaskedKey])]);
  const ids = new Set<string>();
  for (const s of [...sessions].sort((a, b) => b.at - a.at)) {
    const secret = secrets.get(s.myPub);
    // A destroyed key pair or session reads nothing; it must never stop the remaining sessions loading.
    if (!secret || secret.wiped || s.root.wiped) continue;
    const i = id(s.theirPub, secret);
    const mk = messageKeyFromRoot(s.root);
    recv.set(i, [...(recv.get(i) ?? []), mk]);
    // Only the newest session on my current key pair sends; older ones keep reading.
    if (s.myPub === k.publicKey && !send.has(i)) send.set(i, mk);
    ids.add(i);
  }
  owned.set(k.account, [...ids]);
}

export const hybridSendKey = (theirPub: string, mySecret: MaskedKey): MaskedKey | null => send.get(id(theirPub, mySecret)) ?? null;
export const hybridRecvKeys = (theirPub: string, mySecret: MaskedKey): readonly MaskedKey[] => recv.get(id(theirPub, mySecret)) ?? [];
/** Newest session key for a pinned key pair (rooms keep using roster keys, which may be retired ones). */
export const hybridNewestKey = (theirPub: string, mySecret: MaskedKey): MaskedKey | null => {
  const k = recv.get(id(theirPub, mySecret))?.[0];
  return k && !k.wiped ? k : null;
};
