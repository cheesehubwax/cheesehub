/**
 * CHEESECrypt post-quantum building block (Quantum Shield, step 1).
 *
 * Hybrid root key = HKDF-SHA256 over (Curve25519 secret ∥ ML-KEM-768 secret),
 * domain-separated with the CRYPTPQ1 label, bound to both accounts (sorted)
 * and to the handshake transcript (PQ public key ∥ ciphertext).
 * Pure functions: no network, storage or chain access. Malformed input throws.
 */
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

export const PQC_LABEL = "CRYPTPQ1";
export const PQC_PUBLIC_KEY_BYTES = 1184;
export const PQC_SECRET_KEY_BYTES = 2400;
export const PQC_CIPHERTEXT_BYTES = 1088;
export const PQC_SHARED_SECRET_BYTES = 32;
export const CLASSICAL_SECRET_BYTES = 32;
export const ROOT_KEY_BYTES = 32;

const ACCOUNT_RE = /^[a-z1-5.]{1,12}$/;
const enc = new TextEncoder();

function assertBytes(v: unknown, len: number, name: string): asserts v is Uint8Array {
  if (!(v instanceof Uint8Array)) throw new TypeError(`${name} must be bytes`);
  if (v.length !== len) throw new RangeError(`${name} must be ${len} bytes, got ${v.length}`);
}

function assertAccount(v: unknown, name: string): asserts v is string {
  if (typeof v !== "string" || !ACCOUNT_RE.test(v)) throw new TypeError(`${name} is not a valid WAX account`);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export interface PqcKeyPair { publicKey: Uint8Array; secretKey: Uint8Array }

export function generatePqcKeyPair(seed?: Uint8Array): PqcKeyPair {
  if (seed !== undefined) assertBytes(seed, 64, "seed");
  const kp = ml_kem768.keygen(seed);
  assertBytes(kp.publicKey, PQC_PUBLIC_KEY_BYTES, "publicKey");
  assertBytes(kp.secretKey, PQC_SECRET_KEY_BYTES, "secretKey");
  return { publicKey: kp.publicKey, secretKey: kp.secretKey };
}

/** `msg` (32 bytes) makes encapsulation reproducible; it must come from a secret only the caller holds. */
export function encapsulate(publicKey: Uint8Array, msg?: Uint8Array): { ciphertext: Uint8Array; sharedSecret: Uint8Array } {
  assertBytes(publicKey, PQC_PUBLIC_KEY_BYTES, "publicKey");
  if (msg !== undefined) assertBytes(msg, 32, "msg");
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(publicKey, msg);
  assertBytes(cipherText, PQC_CIPHERTEXT_BYTES, "ciphertext");
  assertBytes(sharedSecret, PQC_SHARED_SECRET_BYTES, "sharedSecret");
  return { ciphertext: cipherText, sharedSecret };
}

export function decapsulate(ciphertext: Uint8Array, secretKey: Uint8Array): Uint8Array {
  assertBytes(ciphertext, PQC_CIPHERTEXT_BYTES, "ciphertext");
  assertBytes(secretKey, PQC_SECRET_KEY_BYTES, "secretKey");
  const ss = ml_kem768.decapsulate(ciphertext, secretKey);
  assertBytes(ss, PQC_SHARED_SECRET_BYTES, "sharedSecret");
  return ss;
}

export interface HybridRootInput {
  classicalSecret: Uint8Array;
  pqSecret: Uint8Array;
  initiator: string;
  responder: string;
  pqPublicKey: Uint8Array;
  pqCiphertext: Uint8Array;
}

export function deriveHybridRootKey(input: HybridRootInput): Uint8Array {
  const { classicalSecret, pqSecret, initiator, responder, pqPublicKey, pqCiphertext } = input;
  assertBytes(classicalSecret, CLASSICAL_SECRET_BYTES, "classicalSecret");
  assertBytes(pqSecret, PQC_SHARED_SECRET_BYTES, "pqSecret");
  assertAccount(initiator, "initiator");
  assertAccount(responder, "responder");
  if (initiator === responder) throw new Error("initiator and responder must differ");
  assertBytes(pqPublicKey, PQC_PUBLIC_KEY_BYTES, "pqPublicKey");
  assertBytes(pqCiphertext, PQC_CIPHERTEXT_BYTES, "pqCiphertext");
  if (classicalSecret.every((b) => b === 0)) throw new Error("classicalSecret is all zero");

  const [a, b] = [initiator, responder].sort();
  const salt = sha256(enc.encode(`${PQC_LABEL}\0${a}\0${b}`));
  const info = concat(enc.encode(`${PQC_LABEL} root\0`), sha256(concat(pqPublicKey, pqCiphertext)));
  const ikm = concat(classicalSecret, pqSecret);
  try {
    return hkdf(sha256, ikm, salt, info, ROOT_KEY_BYTES);
  } finally {
    ikm.fill(0);
  }
}

/** Best-effort zeroing of secret material once no longer needed. */
export function wipe(...buffers: Uint8Array[]): void {
  for (const b of buffers) b.fill(0);
}
