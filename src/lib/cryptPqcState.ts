/**
 * Quantum Shield device state: the post-quantum seed and completed handshake sessions.
 * Sealed inside the wallet-locked key file under a key derived from the ACTIVE messaging secret
 * (which Anchor seals), so it never needs an extra signature and is never stored in plain form.
 */
import nacl from 'tweetnacl';
import { decodeBase64, encodeBase64, decodeUTF8, encodeUTF8 } from 'tweetnacl-util';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base64Ascii, base64FromAscii, domainSealKey, MaskedKey, maskAndWipe, wipeBytes, wipeKey, withUnmaskedKey } from '@/lib/cryptMaskedKey';

export interface PqcSession {
  /** The other WAX account. */
  peer: string;
  /** Classical public keys the session is bound to; a rotation on either side ends it. */
  myPub: string;
  theirPub: string;
  /** Handshake id (16 hex). */
  hid: string;
  /** Hybrid root key (32 bytes), masked in memory. */
  root: MaskedKey;
  /** Chain time (ms) of the completing accept. */
  at: number;
}
/** `seed` is the 64-byte post-quantum seed, masked in memory. */
export interface PqcMaterial { seed: MaskedKey; sessions: PqcSession[] }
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

export const newPqcMaterial = (): PqcMaterial => ({ seed: maskAndWipe(nacl.randomBytes(PQC_SEED_BYTES)), sessions: [] });

export const ROOT_BYTES = 32;
const liveSecret = (v: unknown, len: number): v is MaskedKey => v instanceof MaskedKey && v.length === len && !v.wiped;

export function validSession(raw: unknown): raw is PqcSession {
  const s = raw as Record<string, unknown> | null;
  return validSessionFields(s) && liveSecret(s.root, ROOT_BYTES);
}
/** Everything about a session except its root key. */
function validSessionFields(s: Record<string, unknown> | null): s is Record<string, unknown> {
  return !!s && typeof s.peer === 'string' && ACCOUNT_RE.test(s.peer) && b64Len(s.myPub, 32) && b64Len(s.theirPub, 32)
    && typeof s.hid === 'string' && HID_RE.test(s.hid)
    && typeof s.at === 'number' && Number.isFinite(s.at) && s.at > 0;
}

/** Existing sessions win on a repeated handshake id; newest first, bounded. */
export function mergeSessions(current: readonly PqcSession[], incoming: readonly PqcSession[]): PqcSession[] {
  const byHid = new Map<string, PqcSession>();
  for (const s of [...current, ...incoming]) if (validSession(s) && !byHid.has(s.hid)) byHid.set(s.hid, s);
  return [...byHid.values()].sort((a, b) => b.at - a.at || (a.hid < b.hid ? -1 : 1)).slice(0, MAX_PQC_SESSIONS);
}

const SEAL_DOMAIN_BYTES = decodeUTF8(SEAL_DOMAIN);
const DAMAGED = 'Key file is damaged: the quantum key does not open';

// The sealed body is the same compact JSON as before ({"v":1,"seed":"<Base64>","sessions":[{...,"root":"<Base64>",...}]}).
// Secrets are spliced into and lifted out of its BYTES, so the seed and root keys never become text.
const SEED_FIELD = decodeUTF8('"seed":"');
const ROOT_FIELD = decodeUTF8('"root":"');
const QUOTE = 34, FILLER = 65; // '"' and 'A'
const b64Chars = (bytes: number) => Math.ceil(bytes / 3) * 4;
const SEED_CHARS = b64Chars(PQC_SEED_BYTES), ROOT_CHARS = b64Chars(ROOT_BYTES);
const SEED_FILLER = 'A'.repeat(SEED_CHARS), ROOT_FILLER = 'A'.repeat(ROOT_CHARS);

/** Start offsets of every value that follows `field` in `body`. The pattern holds quotes, so it only ever matches a key. */
function fieldValues(body: Uint8Array, field: Uint8Array): number[] {
  const out: number[] = [];
  outer: for (let i = 0; i + field.length <= body.length; i++) {
    for (let j = 0; j < field.length; j++) if (body[i + j] !== field[j]) continue outer;
    out.push(i + field.length);
    i += field.length - 1;
  }
  return out;
}

export function sealPqc(m: PqcMaterial, activeSecret: MaskedKey): SealedPqc {
  if (!liveSecret(m.seed, PQC_SEED_BYTES)) throw new Error('Quantum key is damaged');
  const sessions = mergeSessions([], m.sessions);
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  const body = decodeUTF8(JSON.stringify({
    v: 1, seed: SEED_FILLER,
    sessions: sessions.map(s => ({ peer: s.peer, myPub: s.myPub, theirPub: s.theirPub, hid: s.hid, root: ROOT_FILLER, at: s.at })),
  }));
  const key = domainSealKey(SEAL_DOMAIN_BYTES, activeSecret);
  try {
    const seedAt = fieldValues(body, SEED_FIELD), rootAt = fieldValues(body, ROOT_FIELD);
    if (seedAt.length !== 1 || rootAt.length !== sessions.length) throw new Error('Quantum key is damaged');
    const splice = (secret: MaskedKey, at: number) => withUnmaskedKey(secret, plain => {
      const ascii = base64Ascii(plain);
      try { body.set(ascii, at); } finally { ascii.fill(0); }
    });
    splice(m.seed, seedAt[0]);
    sessions.forEach((s, i) => splice(s.root, rootAt[i]));
    return { nonce: encodeBase64(nonce), box: encodeBase64(nacl.secretbox(body, nonce, key)) };
  } finally { wipeBytes(body, key); }
}

/** Lifts the secrets out of the opened bytes without making them text. Null when the body is not in the compact shape. */
function readPqcBytes(opened: Uint8Array): PqcMaterial | null {
  const seedAt = fieldValues(opened, SEED_FIELD), rootAt = fieldValues(opened, ROOT_FIELD);
  if (seedAt.length !== 1) return null;
  const made: MaskedKey[] = [];
  const redacted = opened.slice();
  try {
    const lift = (at: number, chars: number, bytes: number): MaskedKey | null => {
      if (at + chars >= opened.length || opened[at + chars] !== QUOTE) return null;
      const plain = base64FromAscii(opened, at, at + chars);
      if (!plain || plain.length !== bytes) { wipeBytes(plain); return null; }
      const k = maskAndWipe(plain);
      made.push(k);
      redacted.fill(FILLER, at, at + chars);
      return k;
    };
    const seed = lift(seedAt[0], SEED_CHARS, PQC_SEED_BYTES);
    const roots = rootAt.map(at => lift(at, ROOT_CHARS, ROOT_BYTES));
    if (!seed || roots.some(r => !r)) { wipeKey(...made); return null; }
    const raw = JSON.parse(encodeUTF8(redacted)) as Record<string, unknown> | null;
    // Each lifted value must be exactly the one field it was taken from; anything else is not this shape.
    if (!raw || raw.v !== 1 || raw.seed !== SEED_FILLER || !Array.isArray(raw.sessions) || raw.sessions.length !== roots.length
      || !raw.sessions.every(s => validSessionFields(s) && s.root === ROOT_FILLER)) { wipeKey(...made); return null; }
    const sessions = (raw.sessions as Record<string, unknown>[]).map((s, i) => ({ peer: s.peer, myPub: s.myPub, theirPub: s.theirPub, hid: s.hid, root: roots[i], at: s.at }) as PqcSession);
    const merged = mergeSessions([], sessions);
    const kept = new Set(merged.map(s => s.root));
    wipeKey(...roots.filter(r => !kept.has(r as MaskedKey)));
    return { seed, sessions: merged };
  } catch { wipeKey(...made); return null; }
  finally { redacted.fill(0); }
}

/** Fallback for a body in any other valid JSON layout: the values pass through text once, then are masked. */
function readPqcText(opened: Uint8Array): PqcMaterial {
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(encodeUTF8(opened)); } catch { throw new Error(DAMAGED); }
  if (!raw || raw.v !== 1 || !b64Len(raw.seed, PQC_SEED_BYTES) || !Array.isArray(raw.sessions)
    || !raw.sessions.every(s => validSessionFields(s) && b64Len(s.root, ROOT_BYTES))) throw new Error(DAMAGED);
  const sessions = (raw.sessions as Record<string, unknown>[]).map(s => ({ peer: s.peer, myPub: s.myPub, theirPub: s.theirPub, hid: s.hid, root: maskAndWipe(decodeBase64(s.root as string)), at: s.at }) as PqcSession);
  const merged = mergeSessions([], sessions);
  const kept = new Set(merged.map(s => s.root));
  wipeKey(...sessions.map(s => s.root).filter(r => !kept.has(r)));
  return { seed: maskAndWipe(decodeBase64(raw.seed as string)), sessions: merged };
}

/** Throws when the sealed block is damaged or belongs to another key. */
export function openPqc(s: SealedPqc, activeSecret: MaskedKey): PqcMaterial {
  const key = domainSealKey(SEAL_DOMAIN_BYTES, activeSecret);
  let opened: Uint8Array | null = null;
  try { opened = nacl.secretbox.open(decodeBase64(s.box), decodeBase64(s.nonce), key); } catch { opened = null; } finally { wipeBytes(key); }
  if (!opened) throw new Error(DAMAGED);
  try { return readPqcBytes(opened) ?? readPqcText(opened); } finally { opened.fill(0); }
}

/** Overwrites every secret in Quantum Shield material that was only opened for a check. */
export const wipePqc = (m: PqcMaterial | null | undefined) => { if (m) wipeKey(m.seed, ...m.sessions.map(s => s.root)); };

export function parseSealedPqc(raw: unknown): SealedPqc | null | undefined {
  if (raw === undefined) return undefined;
  const o = raw as Record<string, unknown> | null;
  if (!o || !b64Len(o.nonce, nacl.secretbox.nonceLength) || typeof o.box !== 'string' || o.box.length > MAX_SEALED_CHARS) return null;
  try { if (decodeBase64(o.box).length <= nacl.secretbox.overheadLength) return null; } catch { return null; }
  return { nonce: o.nonce as string, box: o.box };
}

/** Per-session message key; domain-separated from the confirmation tag. */
export function messageKeyFromRoot(root: MaskedKey): MaskedKey {
  return withUnmaskedKey(root, r => maskAndWipe(hkdf(sha256, r, undefined, enc.encode('CRYPTPQ1 msg'), 32)));
}

// "Later" on the upgrade banner hides it on this device for a week.
export const UPGRADE_SNOOZE_MS = 7 * 24 * 3600_000;
export const upgradeSnoozeStore = (account: string) => `cheesecrypt-pq-later-${account}`;
export function upgradeBannerVisible(upgraded: boolean, snoozedAt: number | null, now: number): boolean {
  if (upgraded) return false;
  return !(snoozedAt && Number.isFinite(snoozedAt) && now >= snoozedAt && now - snoozedAt < UPGRADE_SNOOZE_MS);
}
