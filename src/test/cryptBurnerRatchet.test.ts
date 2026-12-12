import { beforeEach, describe, expect, it } from 'vitest';
import nacl from 'tweetnacl';
import { decodeBase64, encodeBase64 } from 'tweetnacl-util';
import { BurnerRatchet, RATCHET_MAX_AHEAD, RATCHET_MAX_SKIPPED } from '@/lib/cryptBurnerRatchet';
import { liveMaskedKeyCount, maskKey, wipeAllMaskedKeys } from '@/lib/cryptMaskedKey';

/** Both ends of one ephemeral chat: `a` proposed it, `b` accepted. */
function pair() {
  const root = nacl.randomBytes(32);
  return { a: new BurnerRatchet(maskKey(root), true), b: new BurnerRatchet(maskKey(root), false) };
}
const text = (b: Uint8Array | null) => b && new TextDecoder().decode(b);
const nonceOf = (memo: string) => decodeBase64(memo.slice('CRYPT2:'.length).split(':')[0]);
/** The same memo with one ciphertext byte changed. */
function tampered(memo: string): string {
  const [n, c] = memo.slice('CRYPT2:'.length).split(':');
  const bytes = decodeBase64(c);
  bytes[bytes.length - 1] ^= 1;
  return `CRYPT2:${n}:${encodeBase64(bytes)}`;
}

// Every key alive during a test then belongs to that test's chats.
beforeEach(() => { wipeAllMaskedKeys(); });

describe('ephemeral chat one-use keys', () => {
  it('overwrites the agreed session key and gives every message a key that is gone once used', () => {
    const root = maskKey(nacl.randomBytes(32));
    const b = new BurnerRatchet(maskKey(root.use(r => r.slice())), false);
    const a = new BurnerRatchet(root, true);
    expect(root.wiped).toBe(true);
    const held = liveMaskedKeyCount();
    const sent = ['one', 'two', 'three'].map(t => a.seal(t));
    expect(new Set(sent.map(m => m.length)).size).toBe(1);
    expect(sent.map(m => text(b.open(m)))).toEqual(['one', 'two', 'three']);
    expect(text(a.open(b.seal('back')))).toBe('back');
    // Nothing beyond the two chains and two index keys per side is held: every message key was overwritten.
    expect(liveMaskedKeyCount()).toBe(held);
    expect([a.skippedCount, b.skippedCount]).toEqual([0, 0]);
  });

  it('opens rows in whatever order they arrive and keeps a stepped-over key only until its message comes', () => {
    const { a, b } = pair();
    const held = liveMaskedKeyCount();
    const sent = ['m0', 'm1', 'm2', 'm3', 'm4', 'm5'].map(t => a.seal(t));
    expect(text(b.open(sent[5]))).toBe('m5');
    expect(b.skippedCount).toBe(5);
    expect([0, 3, 1, 4, 2].map(i => text(b.open(sent[i])))).toEqual(['m0', 'm3', 'm1', 'm4', 'm2']);
    expect(b.skippedCount).toBe(0);
    expect(liveMaskedKeyCount()).toBe(held);
    // Reading the same row again returns the remembered text; no key is needed or held for it.
    expect(text(b.open(sent[2]))).toBe('m2');
  });

  it('keeps the two directions apart and remembers my own text for my own copy', () => {
    const { a, b } = pair();
    const memo = a.seal('from a');
    expect(a.open(memo)).toBeNull(); // my own memo coming back under the other account's name
    expect(text(a.own(memo))).toBe('from a');
    expect(b.own(memo)).toBeNull();
    expect(text(b.open(memo))).toBe('from a');
    expect(b.own(memo)).toBeNull();
    // Another chat's memo is nothing here.
    const other = pair();
    expect(b.open(other.a.seal('elsewhere'))).toBeNull();
    expect(b.skippedCount).toBe(0);
  });

  it('survives sends that never reached the chain, up to the limit, and changes nothing for a row beyond it', () => {
    const near = pair();
    for (let i = 0; i < RATCHET_MAX_AHEAD; i++) near.a.seal('cancelled');
    expect(text(near.b.open(near.a.seal('arrived')))).toBe('arrived');
    expect(near.b.skippedCount).toBe(RATCHET_MAX_SKIPPED);
    expect(text(near.b.open(near.a.seal('next')))).toBe('next');

    const far = pair();
    const first = far.a.seal('first');
    for (let i = 0; i < RATCHET_MAX_AHEAD; i++) far.a.seal('cancelled');
    const held = liveMaskedKeyCount();
    expect(far.b.open(far.a.seal('too far'))).toBeNull();
    expect(liveMaskedKeyCount()).toBe(held);
    expect(text(far.b.open(first))).toBe('first');
  });

  it('leaves the key in place when a row fails to open, so the real message still does', () => {
    const { a, b } = pair();
    const [m0, m1, m2] = ['m0', 'm1', 'm2'].map(t => a.seal(t));
    for (let i = 0; i < 100; i++) expect(b.open(`CRYPT2:${encodeBase64(nacl.randomBytes(24))}:${encodeBase64(nacl.randomBytes(200))}`)).toBeNull();
    for (const bad of [tampered(m1), 'CRYPT2:x', 'CRYPT2:AAAA:AAAA', 'hello', '']) expect(b.open(bad)).toBeNull();
    expect(b.skippedCount).toBe(0);
    expect(text(b.open(m1))).toBe('m1');
    expect(b.open(tampered(m0))).toBeNull(); // a stepped-over key is not spent on a forgery either
    expect(text(b.open(m0))).toBe('m0');
    expect(text(b.open(m2))).toBe('m2');
  });

  it('shows no message counter in the nonce', () => {
    const { a } = pair();
    const counters = Array.from({ length: 8 }, () => { const n = nonceOf(a.seal('x')); return ((n[20] << 24) | (n[21] << 16) | (n[22] << 8) | n[23]) >>> 0; });
    expect(counters).not.toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(counters.filter(c => c < 8).length).toBeLessThan(8);
  });

  it('opens and seals nothing once it is ended or the tab is locked', () => {
    const { a, b } = pair();
    const memo = a.seal('gone soon');
    const read = b.open(memo)!;
    expect(text(read)).toBe('gone soon');
    b.wipe();
    expect([...read].every(x => x === 0)).toBe(true); // the remembered text was overwritten too
    expect(b.wiped).toBe(true);
    expect(b.open(memo)).toBeNull();
    expect(() => b.seal('late')).toThrow('ended');
    const next = a.seal('unread');
    wipeAllMaskedKeys(); // what every lock does
    expect(a.wiped).toBe(true);
    expect(a.own(next)).toBeNull();
    expect(() => a.seal('late')).toThrow('ended');
  });
});
