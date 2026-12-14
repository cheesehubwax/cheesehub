/**
 * One-use message keys for an ephemeral chat (a symmetric hash ratchet).
 *
 * The session key agreed in the handshake is split once into two chains, one per direction, and then
 * overwritten. Every message takes the next key of its sender's chain: message key = HMAC(chain, 1), next
 * chain = HMAC(chain, 2), and the old chain and the used message key are overwritten straight away. Chain
 * steps cannot be run backwards, so the keys this tab holds at any moment do not open a message that was
 * already sent or read.
 *
 * Which key a message uses rides in the last 4 bytes of its 24-byte nonce, XORed with a keyed hash of the
 * first 20 random bytes (a separate per-direction index key). Without that key the nonce is
 * indistinguishable from the random nonce of every other memo, so the chain shows no counter and nothing
 * that links two messages of one chat. The memo keeps the ordinary padded CRYPT2 shape and length.
 *
 * Reading: rows reach the app in any order and a sender's cancelled or failed transaction uses up keys, so
 * the reader may step forward up to RATCHET_MAX_AHEAD keys and keeps the keys it stepped over (at most the
 * RATCHET_MAX_SKIPPED newest) until their message arrives. Nothing held changes unless the message opens.
 *
 * Limits, never to be worded away: the text already shown stays in memory (here and on screen) until the
 * chat ends, so this protects recorded ciphertext against a key taken later, not against someone reading
 * the open tab. Keys stepped over for messages that never arrive stay until they age out or the chat ends.
 * Publishing old keys would not make messages deniable (each rides in a transaction its sender's account
 * authorised), so none are published. Not independently reviewed.
 */
import nacl from 'tweetnacl';
import { decodeBase64, decodeUTF8, encodeBase64 } from 'tweetnacl-util';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { MAX_PLAINTEXT_BYTES, MSG_PREFIX_V2, padPlaintext, unpadPlaintext } from '@/lib/cheeseCrypt';
import { maskAndWipe, wipeBytes, wipeKey, type MaskedKey } from '@/lib/cryptMaskedKey';

/** How far past the newest opened message a reader will step for one row. */
export const RATCHET_MAX_AHEAD = 4096;
/** How many stepped-over keys are kept for late rows. */
export const RATCHET_MAX_SKIPPED = 512;
const ENDED = 'This Ephemeral (Burner) Chat has ended.';
const RANDOM_BYTES = 20;
const MAX_INDEX = 0xffffffff;
const enc = new TextEncoder();
const SALT = enc.encode('CHEESECrypt burner ratchet v1');
const MESSAGE = Uint8Array.of(1), NEXT = Uint8Array.of(2);

/** Hides (or recovers) a message index in the nonce's last 4 bytes. */
function indexMask(indexKey: MaskedKey, nonce: Uint8Array): Uint8Array {
  return indexKey.use(k => hmac(sha256, k, nonce.subarray(0, RANDOM_BYTES)));
}

export class BurnerRatchet {
  #send: MaskedKey; #recv: MaskedKey;
  #sendIndexKey: MaskedKey; #recvIndexKey: MaskedKey;
  /** Index of the next message I seal. */
  #sendIndex = 0;
  /** Index of the first message of the other side whose key was not derived yet. */
  #recvNext = 0;
  /** Keys stepped over, waiting for their message. */
  #skipped = new Map<number, MaskedKey>();
  /** Text of this chat already sealed or opened, by memo: its key is gone, so it cannot be opened again. */
  #plain = new Map<string, { bytes: Uint8Array; mine: boolean }>();
  #ended = false;

  /** Splits the agreed session key into the two chains and overwrites it. */
  constructor(root: MaskedKey, iAmInitiator: boolean) {
    if (!root || root.wiped || root.length !== 32) throw new Error('Invalid burner session key');
    const part = (label: string) => root.use(r => maskAndWipe(hkdf(sha256, r, SALT, enc.encode(label), 32)));
    const [chainI, chainR, indexI, indexR] = ['chain initiator', 'chain responder', 'index initiator', 'index responder'].map(part);
    root.wipe();
    [this.#send, this.#recv] = iAmInitiator ? [chainI, chainR] : [chainR, chainI];
    [this.#sendIndexKey, this.#recvIndexKey] = iAmInitiator ? [indexI, indexR] : [indexR, indexI];
  }

  /** True once the keys were overwritten (End, a lock, expiry). */
  get wiped(): boolean {
    return this.#ended || this.#send.wiped || this.#recv.wiped || this.#sendIndexKey.wiped || this.#recvIndexKey.wiped;
  }

  /** Stepped-over keys currently held. Never secret; for tests and diagnostics. */
  get skippedCount(): number { return this.#skipped.size; }

  /** Seals text with the next one-use key, in the same padded CRYPT2 shape and length as every other memo. */
  seal(text: string, size = MAX_PLAINTEXT_BYTES): string {
    if (!text) throw new Error('Message is empty');
    if (this.wiped || this.#sendIndex > MAX_INDEX) throw new Error(ENDED);
    const bytes = decodeUTF8(text);
    const padded = padPlaintext(bytes, size);
    const index = this.#sendIndex;
    const step = this.#send.use(c => ({ key: hmac(sha256, c, MESSAGE), next: maskAndWipe(hmac(sha256, c, NEXT)) }));
    this.#send.wipe();
    this.#send = step.next;
    this.#sendIndex = index + 1;
    try {
      const nonce = nacl.randomBytes(24);
      const mask = indexMask(this.#sendIndexKey, nonce);
      for (let b = 0; b < 4; b++) nonce[RANDOM_BYTES + b] = ((index >>> (24 - 8 * b)) & 255) ^ mask[b];
      const memo = `${MSG_PREFIX_V2}${encodeBase64(nonce)}:${encodeBase64(nacl.secretbox(padded, nonce, step.key))}`;
      this.#plain.set(memo, { bytes, mine: true });
      return memo;
    } finally { wipeBytes(step.key, padded); }
  }

  /** Text of a memo I sealed in this chat; null for anything else. */
  own(memo: string): Uint8Array | null {
    if (this.wiped) return null;
    const known = this.#plain.get(memo);
    return known?.mine ? known.bytes : null;
  }

  /** Text of a memo the other side sealed in this chat; null for anything else. Its key is overwritten on first use. */
  open(memo: string): Uint8Array | null {
    if (this.wiped || typeof memo !== 'string' || !memo.startsWith(MSG_PREFIX_V2)) return null;
    const known = this.#plain.get(memo);
    if (known) return known.mine ? null : known.bytes;
    let nonce: Uint8Array, cipher: Uint8Array;
    try {
      const [n, c] = memo.slice(MSG_PREFIX_V2.length).split(':');
      nonce = decodeBase64(n); cipher = decodeBase64(c);
    } catch { return null; }
    if (nonce.length !== 24) return null;
    const mask = indexMask(this.#recvIndexKey, nonce);
    let index = 0;
    for (let b = 0; b < 4; b++) index = index * 256 + (nonce[RANDOM_BYTES + b] ^ mask[b]);

    if (index < this.#recvNext) {
      const key = this.#skipped.get(index);
      if (!key || key.wiped) return null;
      const opened = key.use(k => nacl.secretbox.open(cipher, nonce, k));
      if (!opened) return null;
      key.wipe();
      this.#skipped.delete(index);
      return this.#keep(memo, opened);
    }
    if (index - this.#recvNext > RATCHET_MAX_AHEAD) return null;
    // Step forward in working buffers only; what is held changes only if the message opens.
    let chain = this.#recv.use(c => c.slice());
    const passed: [number, Uint8Array][] = [];
    try {
      let opened: Uint8Array | null = null;
      for (let i = this.#recvNext; i <= index; i++) {
        const key = hmac(sha256, chain, MESSAGE), next = hmac(sha256, chain, NEXT);
        chain.fill(0);
        chain = next;
        if (i === index) { opened = nacl.secretbox.open(cipher, nonce, key); key.fill(0); }
        else if (index - i <= RATCHET_MAX_SKIPPED) passed.push([i, key]);
        else key.fill(0);
      }
      if (!opened) return null;
      this.#recv.wipe();
      this.#recv = maskAndWipe(chain);
      this.#recvNext = index + 1;
      for (const [i, key] of passed) this.#skipped.set(i, maskAndWipe(key));
      for (const [i, key] of this.#skipped) if (index - i > RATCHET_MAX_SKIPPED) { key.wipe(); this.#skipped.delete(i); }
      return this.#keep(memo, opened);
    } finally {
      chain.fill(0);
      for (const [, key] of passed) key.fill(0);
    }
  }

  #keep(memo: string, opened: Uint8Array): Uint8Array | null {
    const bytes = unpadPlaintext(opened);
    opened.fill(0);
    if (!bytes) return null;
    this.#plain.set(memo, { bytes, mine: false });
    return bytes;
  }

  /** Overwrites every key and the text held for this chat. Safe to call more than once. */
  wipe(): void {
    this.#ended = true;
    wipeKey(this.#send, this.#recv, this.#sendIndexKey, this.#recvIndexKey, ...this.#skipped.values());
    this.#skipped.clear();
    for (const p of this.#plain.values()) p.bytes.fill(0);
    this.#plain.clear();
  }
}
