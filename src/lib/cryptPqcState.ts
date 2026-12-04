/**
 * Quantum Shield device state: the post-quantum seed and completed handshake sessions.
 * Sealed inside the wallet-locked key file under a key derived from the ACTIVE messaging secret
 * (which Anchor seals), so it never needs an extra signature and is never stored in plain form.
 */
import nacl from 'tweetnacl';
import { decodeBase64, encodeBase64, decodeUTF8, encodeUTF8 } from 'tweetnacl-util';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';

export interface PqcSession {
  /** The other WAX account. */
  peer: string;
  /** Classical public keys the session is bound to; a rotation on either side ends it. */
  myPub: string;
  theirPub: string;
  /** Handshake id (16 hex). */
  hid: string;
  /** Hybrid root key, Base64 (32 bytes). */
  root: string;
  /** Chain time (ms) of the completing accept. */
  at: number;
}
export interface PqcMaterial { seed: string; sessions: PqcSession[] }
export interface SealedPqc { nonce: string; box: string }

export const PQC_SEED_BYTES = 64;
export const MAX_PQC_SESSIONS = 100;
const MAX_SEALED_CHARS = 64_000;
const SEAL_DOMAIN = 'CHEESECrypt-pqc-v1';
const ACCOUNT_RE = /^[a-z1-5.]{1,12}$/;
const HID_RE = /^[0-9a-f]{16}$/;
const enc = new TextEncoder();

const b64Len = (v: unknown, len: number) => {
  if (typeof v !== 'string') return false;
  try { return decodeBase64(v).length === len; } catch { return false; }
};

export const newPqcMaterial = (): PqcMaterial => ({ seed: encodeBase64(nacl.randomBytes(PQC_SEED_BYTES)), sessions: [] });

export function validSession(raw: unknown): raw is PqcSession {
  const s = raw as Record<string, unknown> | null;
  return !!s && typeof s.peer === 'string' && ACCOUNT_RE.test(s.peer) && b64Len(s.myPub, 32) && b64Len(s.theirPub, 32)
    && typeof s.hid === 'string' && HID_RE.test(s.hid) && b64Len(s.root, 32)
    && typeof s.at === 'number' && Number.isFinite(s.at) && s.at > 0;
}

/** Existing sessions win on a repeated handshake id; newest first, bounded. */
export function mergeSessions(current: readonly PqcSession[], incoming: readonly PqcSession[]): PqcSession[] {
  const byHid = new Map<string, PqcSession>();
  for (const s of [...current, ...incoming]) if (validSession(s) && !byHid.has(s.hid)) byHid.set(s.hid, s);
  return [...byHid.values()].sort((a, b) => b.at - a.at || (a.hid < b.hid ? -1 : 1)).slice(0, MAX_PQC_SESSIONS);
}

const sealKeyFor = (activeSecretB64: string) => {
  const d = decodeUTF8(SEAL_DOMAIN), s = decodeBase64(activeSecretB64);
  const buf = new Uint8Array(d.length + s.length); buf.set(d); buf.set(s, d.length);
  return nacl.hash(buf).slice(0, nacl.secretbox.keyLength);
};

export function sealPqc(m: PqcMaterial, activeSecretB64: string): SealedPqc {
  if (!b64Len(m.seed, PQC_SEED_BYTES)) throw new Error('Quantum key is damaged');
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  const body = decodeUTF8(JSON.stringify({ v: 1, seed: m.seed, sessions: mergeSessions([], m.sessions) }));
  return { nonce: encodeBase64(nonce), box: encodeBase64(nacl.secretbox(body, nonce, sealKeyFor(activeSecretB64))) };
}

/** Throws when the sealed block is damaged or belongs to another key. */
export function openPqc(s: SealedPqc, activeSecretB64: string): PqcMaterial {
  let opened: Uint8Array | null = null;
  try { opened = nacl.secretbox.open(decodeBase64(s.box), decodeBase64(s.nonce), sealKeyFor(activeSecretB64)); } catch { opened = null; }
  if (!opened) throw new Error('Key file is damaged: the quantum key does not open');
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(encodeUTF8(opened)); } catch { throw new Error('Key file is damaged: the quantum key does not open'); }
  if (!raw || raw.v !== 1 || !b64Len(raw.seed, PQC_SEED_BYTES) || !Array.isArray(raw.sessions) || !raw.sessions.every(validSession))
    throw new Error('Key file is damaged: the quantum key does not open');
  return { seed: raw.seed as string, sessions: mergeSessions([], raw.sessions as PqcSession[]) };
}

export function parseSealedPqc(raw: unknown): SealedPqc | null | undefined {
  if (raw === undefined) return undefined;
  const o = raw as Record<string, unknown> | null;
  if (!o || !b64Len(o.nonce, nacl.secretbox.nonceLength) || typeof o.box !== 'string' || o.box.length > MAX_SEALED_CHARS) return null;
  try { if (decodeBase64(o.box).length <= nacl.secretbox.overheadLength) return null; } catch { return null; }
  return { nonce: o.nonce as string, box: o.box };
}

/** Per-session message key; domain-separated from the confirmation tag. */
export function messageKeyFromRoot(rootB64: string): Uint8Array {
  return hkdf(sha256, decodeBase64(rootB64), undefined, enc.encode('CRYPTPQ1 msg'), 32);
}

// "Later" on the upgrade banner hides it on this device for a week.
export const UPGRADE_SNOOZE_MS = 7 * 24 * 3600_000;
export const upgradeSnoozeStore = (account: string) => `cheesecrypt-pq-later-${account}`;
export function upgradeBannerVisible(upgraded: boolean, snoozedAt: number | null, now: number): boolean {
  if (upgraded) return false;
  return !(snoozedAt && Number.isFinite(snoozedAt) && now >= snoozedAt && now - snoozedAt < UPGRADE_SNOOZE_MS);
}
