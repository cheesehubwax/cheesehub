/**
 * Burner sessions for private chats: a one-time message key agreed by two friends and held only in memory.
 *
 * Three hidden notices ride in ordinary padded CRYPT2 direct memos, sealed with the friends' long-term keys
 * (so a notice is known to come from that friend's account and key):
 *
 *   request A→B: r:<sid>:<A one-time public key>
 *   accept  B→A: a:<sid>:<B one-time public key>:<16-byte confirmation tag>
 *   end     any: e:<sid>
 *
 * Session key = HKDF-SHA256 over (X25519 of the two one-time keys ‖ the long-term pair key), bound to the
 * session id, both accounts, both long-term public keys and both one-time public keys. The one-time secrets
 * are never written anywhere, so once both sides overwrite them and the session key, the recorded
 * ciphertext cannot be opened even with the long-term keys. Not independently reviewed; never describe it
 * as guaranteed erasure (see cryptMaskedKey.ts for what a browser cannot overwrite).
 *
 * Pure functions: no storage, no network.
 */
import nacl from 'tweetnacl';
import { decodeBase64, decodeUTF8, encodeBase64 } from 'tweetnacl-util';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { MAX_PLAINTEXT_BYTES, MSG_PREFIX_V2, padPlaintext, unpadPlaintext } from '@/lib/cheeseCrypt';
import { maskAndWipe, withUnmaskedKey, wipeBytes, type MaskedKey } from '@/lib/cryptMaskedKey';

export const BURNER_PREFIX = '\u0002EPH1:';
/** A request can be accepted for this long (both people must be there); measured on chain time. */
export const BURNER_REQUEST_TTL_MS = 15 * 60_000;
/** An accept is no longer offered this close to the request's end, so it still lands on chain in time. */
export const BURNER_ACCEPT_MARGIN_MS = 60_000;
/** A session ends by itself this long after it was accepted. */
export const BURNER_MAX_SESSION_MS = 24 * 3600_000;
export const BURNER_KEY_BYTES = 32;
const TAG_BYTES = 16;
const SID_RE = /^[0-9a-f]{16}$/;
const ACCOUNT_RE = /^[a-z1-5.]{1,12}$/;
const enc = new TextEncoder();

export const isBurnerNotice = (text: unknown): boolean => typeof text === 'string' && text.startsWith(BURNER_PREFIX);
export const newBurnerId = () => [...nacl.randomBytes(8)].map(b => b.toString(16).padStart(2, '0')).join('');

const b64 = (v: unknown, len: number): Uint8Array | null => {
  if (typeof v !== 'string') return null;
  try { const d = decodeBase64(v); return d.length === len && encodeBase64(d) === v ? d : null; } catch { return null; }
};

export interface BurnerRequest { kind: 'request'; sid: string; ephPub: string }
export interface BurnerAccept { kind: 'accept'; sid: string; ephPub: string; tag: Uint8Array }
export interface BurnerEnd { kind: 'end'; sid: string }
export type BurnerNotice = BurnerRequest | BurnerAccept | BurnerEnd;

export function encodeBurnerRequest(sid: string, ephPub: string): string {
  if (!SID_RE.test(sid) || !b64(ephPub, 32)) throw new Error('Invalid burner request');
  return `${BURNER_PREFIX}r:${sid}:${ephPub}`;
}
export function encodeBurnerAccept(sid: string, ephPub: string, tag: Uint8Array): string {
  if (!SID_RE.test(sid) || !b64(ephPub, 32) || tag.length !== TAG_BYTES) throw new Error('Invalid burner accept');
  return `${BURNER_PREFIX}a:${sid}:${ephPub}:${encodeBase64(tag)}`;
}
export function encodeBurnerEnd(sid: string): string {
  if (!SID_RE.test(sid)) throw new Error('Invalid burner end');
  return `${BURNER_PREFIX}e:${sid}`;
}

export function parseBurnerNotice(text: unknown): BurnerNotice | null {
  if (!isBurnerNotice(text)) return null;
  const f = (text as string).slice(BURNER_PREFIX.length).split(':');
  if (!SID_RE.test(f[1] ?? '')) return null;
  if (f[0] === 'r' && f.length === 3 && b64(f[2], 32)) return { kind: 'request', sid: f[1], ephPub: f[2] };
  if (f[0] === 'a' && f.length === 4 && b64(f[2], 32)) {
    const tag = b64(f[3], TAG_BYTES);
    return tag ? { kind: 'accept', sid: f[1], ephPub: f[2], tag } : null;
  }
  if (f[0] === 'e' && f.length === 2) return { kind: 'end', sid: f[1] };
  return null;
}

/** A fresh one-time key pair; the secret is masked at once and the plain copy overwritten. */
export function newBurnerKeyPair(): { publicKey: string; secret: MaskedKey } {
  const kp = nacl.box.keyPair();
  return { publicKey: encodeBase64(kp.publicKey), secret: maskAndWipe(kp.secretKey) };
}

export interface BurnerParty { account: string; publicKey: string; ephPub: string }
export interface BurnerKeyInput {
  sid: string;
  /** Who sent the request and who accepted it, each with their long-term and one-time public keys. */
  initiator: BurnerParty; responder: BurnerParty;
  /** My one-time secret and my long-term secret. */
  myEphSecret: MaskedKey; mySecret: MaskedKey;
  /** True when I am the initiator. */
  iAmInitiator: boolean;
}

/**
 * Session key and confirmation tag. Throws on malformed input or a degenerate one-time key; the two sides
 * get the same result only when they agree on every bound value.
 */
export function deriveBurnerSession(i: BurnerKeyInput): { key: MaskedKey; tag: Uint8Array } {
  const { sid, initiator, responder } = i;
  const pubs = [initiator.publicKey, responder.publicKey, initiator.ephPub, responder.ephPub].map(p => b64(p, 32));
  if (!SID_RE.test(sid) || pubs.some(p => !p) || !ACCOUNT_RE.test(initiator.account) || !ACCOUNT_RE.test(responder.account)
    || initiator.account === responder.account || initiator.ephPub === responder.ephPub
    || i.myEphSecret.length !== 32 || i.mySecret.length !== 32) throw new Error('Invalid burner handshake');
  const [iPub, rPub, iEph, rEph] = pubs as Uint8Array[];
  const theirEph = i.iAmInitiator ? rEph : iEph, theirPub = i.iAmInitiator ? rPub : iPub;
  const oneTime = withUnmaskedKey(i.myEphSecret, s => nacl.scalarMult(s, theirEph));
  const longTerm = withUnmaskedKey(i.mySecret, s => nacl.box.before(theirPub, s));
  const ikm = new Uint8Array(64);
  let okm: Uint8Array | null = null, confirm: Uint8Array | null = null;
  try {
    // A low-order point gives an all-zero result that anyone could predict.
    if (oneTime.every(b => b === 0)) throw new Error('Invalid burner handshake');
    ikm.set(oneTime); ikm.set(longTerm, 32);
    const head = enc.encode(`EPH1\0${sid}\0${initiator.account}\0${responder.account}\0`);
    const info = new Uint8Array(head.length + 128);
    info.set(head); info.set(iPub, head.length); info.set(rPub, head.length + 32); info.set(iEph, head.length + 64); info.set(rEph, head.length + 96);
    okm = hkdf(sha256, ikm, enc.encode('CHEESECrypt burner v1'), info, 64);
    confirm = okm.slice(32);
    const tag = hmac(sha256, confirm, enc.encode('EPH1 confirm')).slice(0, TAG_BYTES);
    return { key: maskAndWipe(okm.slice(0, 32)), tag };
  } finally { wipeBytes(oneTime, longTerm, ikm, okm, confirm); }
}

/** Compares without an early exit. */
export function sameTag(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Seals text under a session key in the same padded CRYPT2 shape and length as every other memo. */
export function sealBurnerMemo(text: string, key: MaskedKey, size = MAX_PLAINTEXT_BYTES): string {
  if (!text) throw new Error('Message is empty');
  if (!key || key.wiped || key.length !== BURNER_KEY_BYTES) throw new Error('This burner session has ended.');
  const bytes = decodeUTF8(text);
  if (bytes.length > size) throw new Error(`Message is longer than ${size} bytes`);
  const nonce = nacl.randomBytes(24);
  const padded = padPlaintext(bytes, size);
  return `${MSG_PREFIX_V2}${encodeBase64(nonce)}:${encodeBase64(withUnmaskedKey(key, k => nacl.secretbox(padded, nonce, k)))}`;
}

/** Plain bytes of a memo sealed under this session key; null for anything else (including an overwritten key). */
export function openBurnerMemo(memo: string, key: MaskedKey | null | undefined): Uint8Array | null {
  if (!key || key.wiped || key.length !== BURNER_KEY_BYTES || typeof memo !== 'string' || !memo.startsWith(MSG_PREFIX_V2)) return null;
  const [n, c] = memo.slice(MSG_PREFIX_V2.length).split(':');
  try {
    const cipher = decodeBase64(c), nonce = decodeBase64(n);
    if (nonce.length !== 24) return null;
    const opened = withUnmaskedKey(key, k => nacl.secretbox.open(cipher, nonce, k));
    return opened ? unpadPlaintext(opened) : null;
  } catch { return null; }
}

// ---- What the chat history says about sessions between two friends ----

export interface BurnerEntry { from: string; to: string; time: number; txId: string; text: string | null; missing: number }
export interface ChainPoint { time: number; txId: string }
export interface BurnerHandshake {
  sid: string;
  /** Account that sent the request. */
  initiator: string;
  request: ChainPoint & { ephPub: string };
  accept?: ChainPoint & { ephPub: string; tag: Uint8Array };
  end?: ChainPoint & { from: string };
}
export interface BurnerView {
  /** Oldest request first. */
  handshakes: BurnerHandshake[];
  /** Chain-time spans in which an accepted session was open. */
  windows: { from: number; to: number }[];
}
export const EMPTY_BURNER_VIEW: BurnerView = { handshakes: [], windows: [] };

export const chainBefore = (a: ChainPoint, b: ChainPoint) => a.time < b.time || (a.time === b.time && a.txId < b.txId);

/**
 * Reads the complete notices between exactly these two accounts. A session id is used once; an accept counts
 * only from the other person, after the request, within the request's lifetime and before any end; an end
 * counts from either person after the request. Everything else is ignored.
 */
export function deriveBurnerView(entries: readonly BurnerEntry[], account: string, peer: string): BurnerView {
  const rows = entries.filter(e => e && e.missing === 0 && isBurnerNotice(e.text)
    && ((e.from === account && e.to === peer) || (e.from === peer && e.to === account)))
    .slice().sort((a, b) => a.time - b.time || (a.txId < b.txId ? -1 : a.txId > b.txId ? 1 : 0));
  const byId = new Map<string, BurnerHandshake>();
  for (const e of rows) {
    const n = parseBurnerNotice(e.text);
    if (!n) continue;
    const at = { time: e.time, txId: e.txId };
    const h = byId.get(n.sid);
    if (n.kind === 'request') {
      if (!h) byId.set(n.sid, { sid: n.sid, initiator: e.from, request: { ...at, ephPub: n.ephPub } });
    } else if (!h || !chainBefore(h.request, at)) {
      continue;
    } else if (n.kind === 'accept') {
      if (h.accept || h.end || e.from === h.initiator || n.ephPub === h.request.ephPub || e.time - h.request.time > BURNER_REQUEST_TTL_MS) continue;
      h.accept = { ...at, ephPub: n.ephPub, tag: n.tag };
    } else if (!h.end) {
      h.end = { ...at, from: e.from };
    }
  }
  const handshakes = [...byId.values()];
  const windows = handshakes.flatMap(h => h.accept
    ? [{ from: h.accept.time, to: Math.min(h.end?.time ?? Infinity, h.accept.time + BURNER_MAX_SESSION_MS) }] : []);
  return { handshakes, windows };
}

/** True when `time` falls inside a span in which a burner session between the two was open. */
export const inBurnerWindow = (view: BurnerView, time: number) => view.windows.some(w => time >= w.from && time <= w.to);

export interface BurnerHeld { sid: string; request: ChainPoint }
export interface BurnerPendingInfo { sid: string; createdAt: number }
export type BurnerPhase =
  | { phase: 'none' }
  | { phase: 'outgoing'; sid: string; expiresAt: number }
  | { phase: 'active'; sid: string; expiresAt: number }
  /** History shows an open session whose key this tab does not hold. */
  | { phase: 'lost'; sid: string };
export interface BurnerStatus { state: BurnerPhase; /** A fresh request from the friend that I can accept. */ incoming: BurnerHandshake | null }

/**
 * What to show for one friend. `held` is the session key this tab holds (if any), `pending` my request
 * still waiting, `startedAt` when the held session began when history does not show its accept yet.
 */
export function burnerStatus(view: BurnerView, o: { account: string; peer: string; now: number; held: (BurnerHeld & { startedAt: number }) | null; pending: BurnerPendingInfo | null; ignored?: ReadonlySet<string> }): BurnerStatus {
  const { account, peer, now, held, pending } = o;
  const of = (sid: string) => view.handshakes.find(h => h.sid === sid);
  const heldHs = held ? of(held.sid) : undefined;
  const heldStart = heldHs?.accept?.time ?? held?.startedAt ?? 0;
  const heldLive = !!held && !heldHs?.end && now < heldStart + BURNER_MAX_SESSION_MS;
  const fresh = view.handshakes.filter(h => h.initiator === peer && !h.accept && !h.end
    && now - h.request.time < BURNER_REQUEST_TTL_MS - BURNER_ACCEPT_MARGIN_MS && !o.ignored?.has(h.sid)
    && (!heldLive || chainBefore(held!.request, h.request)));
  const incoming = fresh.reduce<BurnerHandshake | null>((m, h) => !m || chainBefore(m.request, h.request) ? h : m, null);
  if (heldLive) return { state: { phase: 'active', sid: held!.sid, expiresAt: heldStart + BURNER_MAX_SESSION_MS }, incoming };
  const pendingHs = pending ? of(pending.sid) : undefined;
  const pendingLive = !!pending && !pendingHs?.end && now - pending.createdAt < BURNER_REQUEST_TTL_MS;
  // The newest accepted session decides whether one is still open somewhere.
  const open = view.handshakes.filter(h => h.accept).reduce<BurnerHandshake | null>((m, h) => !m || chainBefore(m.accept!, h.accept!) ? h : m, null);
  const openNow = open && !open.end && now < open.accept!.time + BURNER_MAX_SESSION_MS ? open : null;
  // A request of mine that was just accepted is completed by the caller in the same pass, so it still reads as waiting.
  if (pendingLive) return { state: { phase: 'outgoing', sid: pending!.sid, expiresAt: pending!.createdAt + BURNER_REQUEST_TTL_MS }, incoming };
  if (openNow) return { state: { phase: 'lost', sid: openNow.sid }, incoming };
  return { state: { phase: 'none' }, incoming };
}
