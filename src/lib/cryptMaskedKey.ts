/**
 * In-memory handling of CHEESECrypt secrets (messaging keys, Quantum Shield seeds and root keys).
 *
 * A secret never rests in this tab as text or as plain bytes. `MaskedKey` keeps it XOR-split across two
 * separate buffers (a random mask and the masked bytes); `withUnmaskedKey` joins them in a short-lived
 * buffer for one synchronous operation and overwrites that buffer straight away. Locking overwrites both
 * halves, so the secret is gone immediately instead of whenever the browser frees the memory.
 *
 * Limits (never describe this as a guarantee): JavaScript cannot overwrite text, so the wallet's lock
 * signature, decrypted messages and anything a library copied internally (tweetnacl keeps private
 * working copies during a key exchange) stay until the browser reuses that memory. Code running inside
 * the page while it is unlocked can still use the key.
 */
import nacl from 'tweetnacl';

/** Thrown when a secret is used after it was overwritten (the tab was locked or the key destroyed). */
export class KeyWipedError extends Error {
  constructor() {
    super('This key is no longer held in memory. Unlock CHEESECrypt and try again.');
    this.name = 'KeyWipedError';
  }
}

interface Ref { deref(): MaskedKey | undefined }
const live = new Set<Ref>();
const SWEEP_EVERY = 256;
let nextId = 1;
let sinceSweep = 0;

function track(key: MaskedKey): Ref {
  // WeakRef lets unused handles be collected; without it (very old browsers) handles are held until wiped.
  const Weak = (globalThis as { WeakRef?: new (target: MaskedKey) => Ref }).WeakRef;
  const ref: Ref = typeof Weak === 'function' ? new Weak(key) : { deref: () => key };
  live.add(ref);
  // Handles the browser already collected are forgotten so the registry stays small.
  if (++sinceSweep >= SWEEP_EVERY) {
    sinceSweep = 0;
    for (const r of live) if (!r.deref()) live.delete(r);
  }
  return ref;
}

/** Opaque holder of one secret. It has no readable secret fields, cannot be cloned and never serialises its contents. */
export class MaskedKey {
  /** Not secret: tells handles apart (cache keys, change detection). Never reused within a tab. */
  readonly id: number;
  readonly length: number;
  #mask: Uint8Array;
  #masked: Uint8Array;
  #wiped = false;
  #ref: Ref;

  /** Copies `secret`; the caller still owns (and should overwrite) its own buffer. */
  constructor(secret: Uint8Array) {
    if (!(secret instanceof Uint8Array) || secret.length === 0) throw new TypeError('A secret must be non-empty bytes');
    this.id = nextId++;
    this.length = secret.length;
    this.#mask = nacl.randomBytes(secret.length);
    this.#masked = new Uint8Array(secret.length);
    for (let i = 0; i < secret.length; i++) this.#masked[i] = secret[i] ^ this.#mask[i];
    this.#ref = track(this);
  }

  get wiped(): boolean { return this.#wiped; }

  /** Runs `use` with the secret in a temporary buffer that is overwritten before this returns. */
  use<T>(use: (secret: Uint8Array) => T): T {
    if (this.#wiped) throw new KeyWipedError();
    const plain = new Uint8Array(this.length);
    try {
      for (let i = 0; i < plain.length; i++) plain[i] = this.#mask[i] ^ this.#masked[i];
      const result = use(plain);
      if (result as unknown === plain) throw new TypeError('The unmasked buffer must not leave withUnmaskedKey');
      if (result && typeof (result as { then?: unknown }).then === 'function') throw new TypeError('withUnmaskedKey callbacks must be synchronous');
      return result;
    } finally {
      plain.fill(0);
    }
  }

  /** Overwrites both halves. Safe to call more than once. */
  wipe(): void {
    this.#mask.fill(0);
    this.#masked.fill(0);
    this.#wiped = true;
    live.delete(this.#ref);
  }

  /** Never the secret: keeps accidental JSON output and state comparisons harmless. */
  toJSON(): string { return `[masked-key:${this.id}]`; }
  toString(): string { return this.toJSON(); }
}

/** Masks a copy of `secret`. */
export const maskKey = (secret: Uint8Array): MaskedKey => new MaskedKey(secret);

/** Masks `secret` and overwrites the caller's buffer, for secrets that were just produced. */
export function maskAndWipe(secret: Uint8Array): MaskedKey {
  try { return new MaskedKey(secret); } finally { secret.fill(0); }
}

/** Synchronous, closure-scoped access to a secret; the temporary buffer is overwritten on return or throw. */
export const withUnmaskedKey = <T>(key: MaskedKey, use: (secret: Uint8Array) => T): T => key.use(use);

export function wipeKey(...keys: (MaskedKey | null | undefined)[]): void {
  for (const k of keys) k?.wipe();
}

/** Overwrites every secret this tab still holds. Returns how many were overwritten. */
export function wipeAllMaskedKeys(): number {
  let n = 0;
  for (const ref of [...live]) {
    const k = ref.deref();
    if (k) { k.wipe(); n++; } else live.delete(ref);
  }
  return n;
}

/** Secrets currently held (not yet overwritten or collected). For tests and diagnostics; never secret. */
export function liveMaskedKeyCount(): number {
  let n = 0;
  for (const ref of live) if (ref.deref()) n++;
  return n;
}

/** Same secret bytes? False when either was overwritten. Compares without an early exit. */
export function sameKey(a: MaskedKey | null | undefined, b: MaskedKey | null | undefined): boolean {
  if (!a || !b || a.wiped || b.wiped || a.length !== b.length) return false;
  if (a === b) return true;
  return a.use(x => b.use(y => {
    let diff = 0;
    for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
    return diff === 0;
  }));
}

/** Best-effort overwrite of plain working buffers. */
export function wipeBytes(...buffers: (Uint8Array | null | undefined)[]): void {
  for (const b of buffers) b?.fill(0);
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_CODES = Uint8Array.from(B64, c => c.charCodeAt(0));
const B64_VALUES = (() => {
  const t = new Int16Array(256).fill(-1);
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
  return t;
})();
const PAD = 61;

/** Standard padded Base64 as ASCII bytes, so a secret can be encoded without ever becoming text. */
export function base64Ascii(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(bytes.length / 3) * 4);
  let o = 0;
  for (let i = 0; i < bytes.length; i += 3) {
    const has1 = i + 1 < bytes.length, has2 = i + 2 < bytes.length;
    const a = bytes[i], b = has1 ? bytes[i + 1] : 0, c = has2 ? bytes[i + 2] : 0;
    out[o++] = B64_CODES[a >> 2];
    out[o++] = B64_CODES[((a & 3) << 4) | (b >> 4)];
    out[o++] = has1 ? B64_CODES[((b & 15) << 2) | (c >> 6)] : PAD;
    out[o++] = has2 ? B64_CODES[c & 63] : PAD;
  }
  return out;
}

/** Strict decoder for padded Base64 held as ASCII bytes in `ascii[start, end)`. Null when it is not valid. */
export function base64FromAscii(ascii: Uint8Array, start = 0, end = ascii.length): Uint8Array | null {
  const len = end - start;
  if (len < 0 || len % 4 !== 0) return null;
  if (len === 0) return new Uint8Array(0);
  const pad = ascii[end - 1] === PAD ? (ascii[end - 2] === PAD ? 2 : 1) : 0;
  const out = new Uint8Array((len / 4) * 3 - pad);
  let o = 0;
  for (let i = start; i < end; i += 4) {
    const last = i + 4 === end;
    const a = B64_VALUES[ascii[i]], b = B64_VALUES[ascii[i + 1]];
    const c = last && pad === 2 ? 0 : B64_VALUES[ascii[i + 2]];
    const d = last && pad >= 1 ? 0 : B64_VALUES[ascii[i + 3]];
    if (a < 0 || b < 0 || c < 0 || d < 0) { out.fill(0); return null; }
    // Unused trailing bits must be zero, as every standard encoder writes them.
    if (last && ((pad === 2 && (b & 15)) || (pad === 1 && (c & 3)))) { out.fill(0); return null; }
    out[o++] = (a << 2) | (b >> 4);
    if (o < out.length) out[o++] = ((b & 15) << 4) | (c >> 2);
    if (o < out.length) out[o++] = ((c & 3) << 6) | d;
  }
  return out;
}

/**
 * Seal key bound to a domain label: SHA-512(label ‖ secret) truncated to 32 bytes.
 * The caller overwrites the returned key after use.
 */
export function domainSealKey(domainUtf8: Uint8Array, secret: MaskedKey): Uint8Array {
  return secret.use(s => {
    const buf = new Uint8Array(domainUtf8.length + s.length);
    buf.set(domainUtf8); buf.set(s, domainUtf8.length);
    const h = nacl.hash(buf);
    try { return h.slice(0, nacl.secretbox.keyLength); } finally { buf.fill(0); h.fill(0); }
  });
}

/** JSON for files and downloads: refuses to write an unlocked key instead of saving a useless placeholder. */
export function jsonForDisk(data: unknown, space?: number): string {
  return JSON.stringify(data, function (this: Record<string, unknown>, k: string, v: unknown) {
    if (this[k] instanceof MaskedKey) throw new Error('An unlocked key cannot be saved. Only wallet-locked key files are written.');
    return v;
  }, space);
}
