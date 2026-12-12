/**
 * Burner sessions held by this tab: one-time secrets and each session's one-use key chains, in memory only.
 *
 * Nothing here is ever written to storage or sent anywhere. Every secret is a MaskedKey, so a lock
 * (wipeAllMaskedKeys) overwrites them all at once; entries whose key was overwritten are treated as gone.
 * A reload or a closed tab loses them, which is the point: the recorded ciphertext then stays closed.
 */
import { chainBefore, newBurnerId, newBurnerKeyPair, type ChainPoint } from '@/lib/cryptBurner';
import type { BurnerRatchet } from '@/lib/cryptBurnerRatchet';
import { wipeKey, type MaskedKey } from '@/lib/cryptMaskedKey';

/** `peerPub`: the other account's long-term public key the handshake is bound to (a friend's key or a published one). */
export interface BurnerPending { sid: string; ephPub: string; secret: MaskedKey; createdAt: number; peerPub: string }
export interface BurnerSession { sid: string; /** One-use message keys; the agreed session key itself is no longer held. */ ratchet: BurnerRatchet; /** Chain position of the request it grew from; the later request wins. */ request: ChainPoint; startedAt: number; peerPub: string }

const pending = new Map<string, BurnerPending>();
const sessions = new Map<string, BurnerSession>();
const listeners = new Set<() => void>();
let version = 0;
const id = (account: string, peer: string) => `${account}|${peer}`;
const changed = () => { version++; for (const l of [...listeners]) l(); };

export const burnerVersion = () => version;
export function subscribeBurner(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** My waiting request to `peer`; null once its secret was overwritten. */
export function burnerPending(account: string, peer: string): BurnerPending | null {
  const p = pending.get(id(account, peer));
  return p && !p.secret.wiped ? p : null;
}
/** The session this tab holds with `peer`; null once its key was overwritten. */
export function burnerSession(account: string, peer: string): BurnerSession | null {
  const s = sessions.get(id(account, peer));
  if (!s) return null;
  if (!s.ratchet.wiped) return s;
  // A lock overwrote its keys: drop the text it remembered too.
  s.ratchet.wipe();
  return null;
}

/** Starts a request: a fresh one-time key pair, replacing (and overwriting) any earlier waiting request. */
export function beginBurnerRequest(account: string, peer: string, peerPub: string, now = Date.now()): BurnerPending {
  const k = id(account, peer);
  wipeKey(pending.get(k)?.secret);
  const kp = newBurnerKeyPair();
  const p: BurnerPending = { sid: newBurnerId(), ephPub: kp.publicKey, secret: kp.secret, createdAt: now, peerPub };
  pending.set(k, p);
  changed();
  return p;
}

/** Overwrites my waiting request (only the one named by `sid`, when given). */
export function dropBurnerPending(account: string, peer: string, sid?: string): void {
  const k = id(account, peer), p = pending.get(k);
  if (!p || (sid && p.sid !== sid)) return;
  wipeKey(p.secret); pending.delete(k);
  changed();
}

/**
 * Holds a new session. When both friends asked at once there are two handshakes; both sides keep the one
 * whose request is later on chain, so they always end up on the same keys. Returns false (and overwrites the
 * offered keys) when the held session wins.
 */
export function establishBurnerSession(account: string, peer: string, s: BurnerSession): boolean {
  if (!s.ratchet || s.ratchet.wiped) return false;
  const k = id(account, peer), held = burnerSession(account, peer);
  if (held && held.sid === s.sid) { if (held.ratchet !== s.ratchet) s.ratchet.wipe(); return false; }
  if (held && !chainBefore(held.request, s.request)) { s.ratchet.wipe(); return false; }
  sessions.get(k)?.ratchet.wipe();
  sessions.set(k, s);
  changed();
  return true;
}

/** Overwrites the held session's keys and remembered text (only the one named by `sid`, when given). Returns its id. */
export function dropBurnerSession(account: string, peer: string, sid?: string): string | null {
  const k = id(account, peer), s = sessions.get(k);
  if (!s || (sid && s.sid !== sid)) return null;
  s.ratchet.wipe(); sessions.delete(k);
  changed();
  return s.sid;
}

/** Overwrites every burner secret this tab holds (for one account, or all). */
export function clearBurner(account?: string): void {
  let any = false;
  for (const m of [pending, sessions] as Map<string, BurnerPending | BurnerSession>[]) {
    for (const [k, v] of m) {
      if (account !== undefined && !k.startsWith(`${account}|`)) continue;
      if ('ratchet' in v) v.ratchet.wipe(); else wipeKey(v.secret);
      m.delete(k); any = true;
    }
  }
  if (any) changed();
}

/** Accounts `account` holds a waiting request or a session with in this tab. */
export function burnerPeers(account: string): string[] {
  const out = new Set<string>();
  for (const m of [pending, sessions] as Map<string, BurnerPending | BurnerSession>[]) {
    for (const [k, v] of m) {
      if (!k.startsWith(`${account}|`) || ('ratchet' in v ? v.ratchet : v.secret).wiped) continue;
      out.add(k.slice(account.length + 1));
    }
  }
  return [...out].sort();
}
