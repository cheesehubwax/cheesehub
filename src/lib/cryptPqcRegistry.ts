/**
 * Session-only map of Quantum Shield message keys, filled from the unlocked key (saveKey) and
 * dropped on lock. Keyed by the contact's public key and my secret so retired pairs keep reading.
 */
import { messageKeyFromRoot, type PqcMaterial } from '@/lib/cryptPqcState';

interface KeyLike { account: string; publicKey: string; secretKey: string; retired?: { publicKey: string; secretKey: string }[]; pqc?: PqcMaterial }

const recv = new Map<string, Uint8Array[]>();
const send = new Map<string, Uint8Array>();
const owned = new Map<string, string[]>();
const id = (theirPub: string, mySecret: string) => `${theirPub}|${mySecret}`;

export function clearHybridKeys(account?: string) {
  const accounts = account === undefined ? [...owned.keys()] : [account];
  for (const a of accounts) {
    for (const i of owned.get(a) ?? []) {
      recv.get(i)?.forEach(k => k.fill(0));
      recv.delete(i); send.delete(i);
    }
    owned.delete(a);
  }
}

export function syncHybridKeys(k: KeyLike) {
  clearHybridKeys(k.account);
  const sessions = k.pqc?.sessions ?? [];
  if (!sessions.length) return;
  const secrets = new Map<string, string>([[k.publicKey, k.secretKey], ...(k.retired ?? []).map(r => [r.publicKey, r.secretKey] as [string, string])]);
  const ids = new Set<string>();
  for (const s of [...sessions].sort((a, b) => b.at - a.at)) {
    const secret = secrets.get(s.myPub);
    if (!secret) continue;
    const i = id(s.theirPub, secret);
    const mk = messageKeyFromRoot(s.root);
    recv.set(i, [...(recv.get(i) ?? []), mk]);
    // Only the newest session on my current key pair sends; older ones keep reading.
    if (s.myPub === k.publicKey && !send.has(i)) send.set(i, mk);
    ids.add(i);
  }
  owned.set(k.account, [...ids]);
}

export const hybridSendKey = (theirPub: string, mySecret: string): Uint8Array | null => send.get(id(theirPub, mySecret)) ?? null;
export const hybridRecvKeys = (theirPub: string, mySecret: string): readonly Uint8Array[] => recv.get(id(theirPub, mySecret)) ?? [];
