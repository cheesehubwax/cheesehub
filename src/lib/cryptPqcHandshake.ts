/**
 * Quantum Shield one-time handshake between two friends, carried as hidden encrypted notices
 * (`\u0002PQ1:`) inside ordinary padded CRYPT2 direct memos.
 *
 *   offer  A→B: o:<hid>:<A classical pub>:<B classical pub>:<A ML-KEM-768 public key>
 *   accept B→A: a:<hid>:<ML-KEM ciphertext>:<16-byte confirmation tag>
 *
 * The ML-KEM key comes from each side's sealed 64-byte seed. B's encapsulation randomness is derived
 * from B's own seed, so both sides can re-derive the session from history alone. Pure functions.
 */
import nacl from 'tweetnacl';
import { decodeBase64, encodeBase64 } from 'tweetnacl-util';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { decapsulate, deriveHybridRootKey, encapsulate, generatePqcKeyPair, PQC_CIPHERTEXT_BYTES, PQC_PUBLIC_KEY_BYTES, wipe } from '@/lib/cryptPqc';
import { PQC_SEED_BYTES, type PqcSession } from '@/lib/cryptPqcState';

export const PQ_PREFIX = '\u0002PQ1:';
const HID_RE = /^[0-9a-f]{16}$/;
const TAG_BYTES = 16;
const enc = new TextEncoder();

export const isPqcNotice = (text: unknown): boolean => typeof text === 'string' && text.startsWith(PQ_PREFIX);

export const newHandshakeId = () => [...nacl.randomBytes(8)].map(b => b.toString(16).padStart(2, '0')).join('');

const b64 = (v: string, len: number): Uint8Array | null => {
  try { const d = decodeBase64(v); return d.length === len ? d : null; } catch { return null; }
};

export interface PqcOffer { kind: 'offer'; hid: string; initiatorPub: string; responderPub: string; pqPub: Uint8Array }
export interface PqcAccept { kind: 'accept'; hid: string; ciphertext: Uint8Array; tag: Uint8Array }

export function encodeOffer(o: Omit<PqcOffer, 'kind'>): string {
  if (!HID_RE.test(o.hid) || !b64(o.initiatorPub, 32) || !b64(o.responderPub, 32) || o.pqPub.length !== PQC_PUBLIC_KEY_BYTES) throw new Error('Invalid quantum offer');
  return `${PQ_PREFIX}o:${o.hid}:${o.initiatorPub}:${o.responderPub}:${encodeBase64(o.pqPub)}`;
}
export function encodeAccept(a: Omit<PqcAccept, 'kind'>): string {
  if (!HID_RE.test(a.hid) || a.ciphertext.length !== PQC_CIPHERTEXT_BYTES || a.tag.length !== TAG_BYTES) throw new Error('Invalid quantum accept');
  return `${PQ_PREFIX}a:${a.hid}:${encodeBase64(a.ciphertext)}:${encodeBase64(a.tag)}`;
}

export function parsePqcNotice(text: unknown): PqcOffer | PqcAccept | null {
  if (!isPqcNotice(text)) return null;
  const f = (text as string).slice(PQ_PREFIX.length).split(':');
  if (f[0] === 'o' && f.length === 5 && HID_RE.test(f[1])) {
    const ip = b64(f[2], 32), rp = b64(f[3], 32), pq = b64(f[4], PQC_PUBLIC_KEY_BYTES);
    return ip && rp && pq && f[2] !== f[3] ? { kind: 'offer', hid: f[1], initiatorPub: f[2], responderPub: f[3], pqPub: pq } : null;
  }
  if (f[0] === 'a' && f.length === 4 && HID_RE.test(f[1])) {
    const ct = b64(f[2], PQC_CIPHERTEXT_BYTES), tag = b64(f[3], TAG_BYTES);
    return ct && tag ? { kind: 'accept', hid: f[1], ciphertext: ct, tag } : null;
  }
  return null;
}

export const pqcKeyPairFromSeed = (seedB64: string) => {
  const seed = b64(seedB64, PQC_SEED_BYTES);
  if (!seed) throw new Error('Quantum key is damaged');
  return generatePqcKeyPair(seed);
};

/** Responder randomness from its own sealed seed: reproducible for it, unknowable to anyone else. */
export function responderEncapsulate(seedB64: string, hid: string, pqPub: Uint8Array) {
  const seed = b64(seedB64, PQC_SEED_BYTES);
  if (!seed || !HID_RE.test(hid)) throw new Error('Quantum key is damaged');
  const info = new Uint8Array([...enc.encode(`CRYPTPQ1 enc\0${hid}\0`), ...sha256(pqPub)]);
  const msg = hkdf(sha256, seed, undefined, info, 32);
  try { return encapsulate(pqPub, msg); } finally { wipe(msg, seed); }
}

export const confirmTag = (root: Uint8Array) => hmac(sha256, root, enc.encode('CRYPTPQ1 confirm')).slice(0, TAG_BYTES);
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

export function classicalShared(theirPub: string, mySecret: string): Uint8Array {
  return nacl.box.before(decodeBase64(theirPub), decodeBase64(mySecret));
}

/** Builds the accept for a peer's offer (I am the responder). */
export function buildAccept(offer: PqcOffer, ctx: { account: string; peer: string; mySecret: string; seed: string }): { text: string; root: Uint8Array } {
  const { ciphertext, sharedSecret } = responderEncapsulate(ctx.seed, offer.hid, offer.pqPub);
  const classical = classicalShared(offer.initiatorPub, ctx.mySecret);
  try {
    const root = deriveHybridRootKey({ classicalSecret: classical, pqSecret: sharedSecret, initiator: ctx.peer, responder: ctx.account, pqPublicKey: offer.pqPub, pqCiphertext: ciphertext });
    return { text: encodeAccept({ hid: offer.hid, ciphertext, tag: confirmTag(root) }), root };
  } finally { wipe(classical, sharedSecret); }
}

export interface PqcEntry { from: string; to: string; time: number; txId: string; text: string | null; missing: number }
export interface PqcContext { account: string; peer: string; myPub: string; mySecret: string; theirPub: string; seed: string | null }
export interface PqcPairState {
  sessions: PqcSession[];
  /** Peer offer I should answer (newest, winning). */
  incoming: (PqcOffer & { time: number; txId: string }) | null;
  /** My own offer still waiting for an answer. */
  outgoing: (PqcOffer & { time: number; txId: string }) | null;
}

const before = (a: { time: number; txId: string }, b: { time: number; txId: string }) => a.time < b.time || (a.time === b.time && a.txId < b.txId);

// Decapsulation is ~1 ms; keep results so redraws never redo it. Keyed by every input that matters.
const memo = new Map<string, string | null>();
const MEMO_MAX = 500;
function cached(k: string, f: () => string | null) {
  if (memo.has(k)) return memo.get(k) ?? null;
  const v = f();
  if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value as string);
  memo.set(k, v);
  return v;
}
export const clearPqcMemo = () => memo.clear();

/**
 * Re-derives every completed session and the pending offers for one friend from decrypted direct history.
 * Only complete notices between exactly these two accounts on their current classical keys count;
 * duplicates, unknown ids, mismatched keys and failed confirmations are ignored.
 */
export function derivePairState(entries: readonly PqcEntry[], ctx: PqcContext): PqcPairState {
  const { account, peer, myPub, theirPub } = ctx;
  const rows = entries.filter(e => e && e.missing === 0 && isPqcNotice(e.text)
    && ((e.from === account && e.to === peer) || (e.from === peer && e.to === account)))
    .slice().sort((a, b) => a.time - b.time || (a.txId < b.txId ? -1 : a.txId > b.txId ? 1 : 0));
  const offers = new Map<string, PqcOffer & { from: string; time: number; txId: string }>();
  const accepts = new Map<string, PqcAccept & { from: string; time: number; txId: string }>();
  for (const e of rows) {
    const n = parsePqcNotice(e.text);
    if (!n) continue;
    if (n.kind === 'offer') {
      if (offers.has(n.hid)) continue;
      const mine = e.from === account;
      if (mine ? n.initiatorPub !== myPub || n.responderPub !== theirPub : n.initiatorPub !== theirPub || n.responderPub !== myPub) continue;
      offers.set(n.hid, { ...n, from: e.from, time: e.time, txId: e.txId });
    } else {
      const o = offers.get(n.hid);
      if (!o || accepts.has(n.hid) || e.from === o.from || !before(o, e)) continue;
      accepts.set(n.hid, { ...n, from: e.from, time: e.time, txId: e.txId });
    }
  }
  const sessions: PqcSession[] = [];
  if (ctx.seed) {
    const seed = ctx.seed;
    const myPq = cached(`kp|${seed}`, () => encodeBase64(pqcKeyPairFromSeed(seed).publicKey));
    for (const [hid, a] of accepts) {
      const o = offers.get(hid);
      if (!o) continue;
      const iAmInitiator = o.from === account;
      const key = `s|${ctx.seed}|${ctx.mySecret}|${theirPub}|${hid}|${encodeBase64(o.pqPub)}|${encodeBase64(a.ciphertext)}|${encodeBase64(a.tag)}|${iAmInitiator}`;
      const root = cached(key, () => {
        let ss: Uint8Array | null = null;
        if (iAmInitiator) {
          if (encodeBase64(o.pqPub) !== myPq) return null;
          const kp = pqcKeyPairFromSeed(seed);
          try { ss = decapsulate(a.ciphertext, kp.secretKey); } catch { ss = null; } finally { wipe(kp.secretKey); }
        } else {
          const re = responderEncapsulate(seed, hid, o.pqPub);
          if (sameBytes(re.ciphertext, a.ciphertext)) ss = re.sharedSecret; else wipe(re.sharedSecret);
        }
        if (!ss) return null;
        const classical = classicalShared(theirPub, ctx.mySecret);
        try {
          const r = deriveHybridRootKey({ classicalSecret: classical, pqSecret: ss, initiator: o.from, responder: a.from, pqPublicKey: o.pqPub, pqCiphertext: a.ciphertext });
          // ML-KEM rejects implicitly (wrong key still yields a secret), so the tag decides.
          return sameBytes(confirmTag(r), a.tag) ? encodeBase64(r) : null;
        } catch { return null; } finally { wipe(classical, ss); }
      });
      if (root) sessions.push({ peer, myPub, theirPub, hid, root, at: a.time });
    }
  }
  const lastSession = sessions.reduce((m, s) => Math.max(m, s.at), 0);
  const open = [...offers.values()].filter(o => !accepts.has(o.hid) && o.time > lastSession);
  const newestOf = (from: string) => open.filter(o => o.from === from).reduce<typeof open[number] | null>((m, o) => !m || before(m, o) ? o : m, null);
  const mineOpen = newestOf(account), theirsOpen = newestOf(peer);
  const strip = (o: typeof open[number] | null) => o ? { kind: 'offer' as const, hid: o.hid, initiatorPub: o.initiatorPub, responderPub: o.responderPub, pqPub: o.pqPub, time: o.time, txId: o.txId } : null;
  // Both started at once: the earlier offer (chain time, then tx id) wins and the other side answers it.
  if (mineOpen && theirsOpen) return before(mineOpen, theirsOpen) ? { sessions, incoming: null, outgoing: strip(mineOpen) } : { sessions, incoming: strip(theirsOpen), outgoing: null };
  return { sessions, incoming: strip(theirsOpen), outgoing: strip(mineOpen) };
}
