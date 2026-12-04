import { describe, expect, it } from "vitest";
import nacl from "tweetnacl";
import {
  CLASSICAL_SECRET_BYTES, PQC_CIPHERTEXT_BYTES, PQC_PUBLIC_KEY_BYTES, PQC_SHARED_SECRET_BYTES,
  decapsulate, deriveHybridRootKey, encapsulate, generatePqcKeyPair, wipe,
} from "@/lib/cryptPqc";

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const fill = (n: number, v: number) => new Uint8Array(n).fill(v);

function handshake() {
  const alice = nacl.box.keyPair();
  const bob = nacl.box.keyPair();
  const classicalA = nacl.scalarMult(alice.secretKey, bob.publicKey);
  const classicalB = nacl.scalarMult(bob.secretKey, alice.publicKey);
  const pq = generatePqcKeyPair();
  const { ciphertext, sharedSecret } = encapsulate(pq.publicKey);
  const opened = decapsulate(ciphertext, pq.secretKey);
  return { classicalA, classicalB, pq, ciphertext, sharedSecret, opened };
}

describe("cryptPqc", () => {
  it("uses the standard ML-KEM-768 sizes", () => {
    const h = handshake();
    expect(h.pq.publicKey.length).toBe(PQC_PUBLIC_KEY_BYTES);
    expect(PQC_PUBLIC_KEY_BYTES).toBe(1184);
    expect(h.ciphertext.length).toBe(PQC_CIPHERTEXT_BYTES);
    expect(PQC_CIPHERTEXT_BYTES).toBe(1088);
    expect(h.sharedSecret.length).toBe(PQC_SHARED_SECRET_BYTES);
  });

  it("both sides derive the identical root key", () => {
    const h = handshake();
    expect(hex(h.opened)).toBe(hex(h.sharedSecret));
    const base = { initiator: "alice.cheese", responder: "bob.cheese", pqPublicKey: h.pq.publicKey, pqCiphertext: h.ciphertext };
    const a = deriveHybridRootKey({ ...base, classicalSecret: h.classicalA, pqSecret: h.sharedSecret });
    const b = deriveHybridRootKey({ ...base, classicalSecret: h.classicalB, pqSecret: h.opened, initiator: "alice.cheese", responder: "bob.cheese" });
    expect(a.length).toBe(32);
    expect(hex(a)).toBe(hex(b));
  });

  it("account order does not matter but account identity does", () => {
    const h = handshake();
    const base = { classicalSecret: h.classicalA, pqSecret: h.sharedSecret, pqPublicKey: h.pq.publicKey, pqCiphertext: h.ciphertext };
    const ab = deriveHybridRootKey({ ...base, initiator: "alice.cheese", responder: "bob.cheese" });
    const ba = deriveHybridRootKey({ ...base, initiator: "bob.cheese", responder: "alice.cheese" });
    const ac = deriveHybridRootKey({ ...base, initiator: "alice.cheese", responder: "carol.cheese" });
    expect(hex(ab)).toBe(hex(ba));
    expect(hex(ab)).not.toBe(hex(ac));
  });

  it("any change to either secret or the transcript changes the key", () => {
    const h = handshake();
    const base = { classicalSecret: h.classicalA, pqSecret: h.sharedSecret, initiator: "alice.cheese", responder: "bob.cheese", pqPublicKey: h.pq.publicKey, pqCiphertext: h.ciphertext };
    const ref = hex(deriveHybridRootKey(base));
    const flip = (b: Uint8Array) => { const c = b.slice(); c[0] ^= 1; return c; };
    expect(hex(deriveHybridRootKey({ ...base, classicalSecret: flip(h.classicalA) }))).not.toBe(ref);
    expect(hex(deriveHybridRootKey({ ...base, pqSecret: flip(h.sharedSecret) }))).not.toBe(ref);
    expect(hex(deriveHybridRootKey({ ...base, pqPublicKey: flip(h.pq.publicKey) }))).not.toBe(ref);
    expect(hex(deriveHybridRootKey({ ...base, pqCiphertext: flip(h.ciphertext) }))).not.toBe(ref);
  });

  it("a tampered ciphertext does not yield the sender's secret", () => {
    const h = handshake();
    const bad = h.ciphertext.slice(); bad[10] ^= 0xff;
    expect(hex(decapsulate(bad, h.pq.secretKey))).not.toBe(hex(h.sharedSecret));
  });

  it("rejects malformed inputs", () => {
    const h = handshake();
    expect(() => encapsulate(new Uint8Array(100))).toThrow();
    expect(() => decapsulate(new Uint8Array(1087), h.pq.secretKey)).toThrow();
    expect(() => decapsulate(h.ciphertext, new Uint8Array(10))).toThrow();
    const base = { classicalSecret: h.classicalA, pqSecret: h.sharedSecret, initiator: "alice.cheese", responder: "bob.cheese", pqPublicKey: h.pq.publicKey, pqCiphertext: h.ciphertext };
    expect(() => deriveHybridRootKey({ ...base, classicalSecret: new Uint8Array(31) })).toThrow();
    expect(() => deriveHybridRootKey({ ...base, classicalSecret: new Uint8Array(CLASSICAL_SECRET_BYTES) })).toThrow();
    expect(() => deriveHybridRootKey({ ...base, responder: "alice.cheese" })).toThrow();
    expect(() => deriveHybridRootKey({ ...base, initiator: "Not_Valid" })).toThrow();
    expect(() => generatePqcKeyPair(new Uint8Array(10))).toThrow();
  });

  it("matches a fixed known-answer vector so the formula cannot drift", () => {
    const pq = generatePqcKeyPair(fill(64, 7));
    const key = deriveHybridRootKey({
      classicalSecret: fill(32, 1), pqSecret: fill(32, 2),
      initiator: "alice.cheese", responder: "bob.cheese",
      pqPublicKey: pq.publicKey, pqCiphertext: fill(1088, 3),
    });
    expect(hex(key)).toBe("87e93df22fbac92105f8261896b0477044a8ce9172db7de0fd47eed461746bb6");
  });

  it("wipe zeroes buffers", () => {
    const b = fill(8, 9); wipe(b);
    expect(Array.from(b).every((x) => x === 0)).toBe(true);
  });
});
