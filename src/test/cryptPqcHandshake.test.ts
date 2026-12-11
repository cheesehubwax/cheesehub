import { describe, expect, it } from 'vitest';
import { secretB64, secretBytes } from './cryptTestKeys';
import { decodeBase64, encodeBase64 } from 'tweetnacl-util';
import { decryptMemoBytes, bytesToText, encryptDirectMemo, encryptMemo, generateKey, saveKey, type MessagingKey } from '@/lib/cheeseCrypt';
import { clearHybridKeys } from '@/lib/cryptPqcRegistry';
import { maskKey, sameKey } from '@/lib/cryptMaskedKey';
import { buildAccept, derivePairState, encodeOffer, isPqcNotice, newHandshakeId, parsePqcNotice, pqcKeyPairFromSeed, type PqcEntry } from '@/lib/cryptPqcHandshake';
import { mergeSessions, newPqcMaterial, openPqc, sealPqc, upgradeBannerVisible, UPGRADE_SNOOZE_MS, type PqcSession } from '@/lib/cryptPqcState';
import { fromLockedFile, parseLockedKeyFile, toLockedFile, withPqc, type KeyLock } from '@/lib/cryptKeyLock';
import { withoutRetired } from '@/lib/cryptKeyRing';

const A = 'alice.chz', B = 'bob.chz';
function pair() {
  const a = { ...generateKey(A), pqc: newPqcMaterial() }, b = { ...generateKey(B), pqc: newPqcMaterial() };
  return { a, b };
}
let t = 1_000_000;
const row = (from: string, to: string, text: string, extra: Partial<PqcEntry> = {}): PqcEntry => ({ from, to, text, time: (t += 1000), txId: (t).toString(16).padStart(64, '0'), missing: 0, ...extra });
const offerFrom = (k: MessagingKey, theirPub: string, hid = newHandshakeId()) => {
  const kp = pqcKeyPairFromSeed(k.pqc!.seed);
  return encodeOffer({ hid, initiatorPub: k.publicKey, responderPub: theirPub, pqPub: kp.publicKey });
};
const ctx = (me: MessagingKey, peer: MessagingKey) => ({ account: me.account, peer: peer.account, myPub: me.publicKey, mySecret: me.secretKey, theirPub: peer.publicKey, seed: me.pqc?.seed ?? null });
function complete(a: MessagingKey, b: MessagingKey) {
  const offer = row(A, B, offerFrom(a, b.publicKey));
  const pending = derivePairState([offer], ctx(b, a));
  const accept = row(B, A, buildAccept(pending.incoming!, { account: B, peer: A, mySecret: b.secretKey, seed: b.pqc!.seed }).text);
  return { offer, accept, entries: [offer, accept] };
}

describe('Quantum Shield handshake', () => {
  it('derives the same session on both sides from history alone', () => {
    const { a, b } = pair();
    const { entries } = complete(a, b);
    const sa = derivePairState(entries, ctx(a, b)), sb = derivePairState(entries, ctx(b, a));
    expect(sa.sessions).toHaveLength(1);
    expect(sb.sessions).toHaveLength(1);
    expect(sameKey(sa.sessions[0].root, sb.sessions[0].root)).toBe(true);
    expect(JSON.stringify(sa.sessions)).not.toContain(secretB64(sa.sessions[0].root));
    expect(sa.incoming).toBeNull(); expect(sa.outgoing).toBeNull();
  });

  it('shows the pending offer to the responder and waiting state to the initiator', () => {
    const { a, b } = pair();
    const offer = row(A, B, offerFrom(a, b.publicKey));
    expect(derivePairState([offer], ctx(b, a)).incoming).not.toBeNull();
    expect(derivePairState([offer], ctx(a, b)).outgoing).not.toBeNull();
  });

  it('rejects a tampered accept', () => {
    const { a, b } = pair();
    const { offer, accept } = complete(a, b);
    const n = parsePqcNotice(accept.text) as { hid: string; ciphertext: Uint8Array; tag: Uint8Array };
    const tag = n.tag.slice(); tag[0] ^= 1;
    const bad = { ...accept, text: `\u0002PQ1:a:${n.hid}:${encodeBase64(n.ciphertext)}:${encodeBase64(tag)}` };
    expect(derivePairState([offer, bad], ctx(a, b)).sessions).toHaveLength(0);
    const ct = n.ciphertext.slice(); ct[5] ^= 1;
    const bad2 = { ...accept, text: `\u0002PQ1:a:${n.hid}:${encodeBase64(ct)}:${encodeBase64(n.tag)}` };
    expect(derivePairState([offer, bad2], ctx(a, b)).sessions).toHaveLength(0);
    expect(derivePairState([offer, bad2], ctx(b, a)).sessions).toHaveLength(0);
  });

  it('ignores offers bound to other keys, partial notices and accepts from the offerer', () => {
    const { a, b } = pair();
    const other = generateKey(B);
    const wrong = row(A, B, offerFrom(a, other.publicKey));
    expect(derivePairState([wrong], ctx(b, a)).incoming).toBeNull();
    const partial = row(A, B, offerFrom(a, b.publicKey), { missing: 1 });
    expect(derivePairState([partial], ctx(b, a)).incoming).toBeNull();
    const { offer, accept } = complete(a, b);
    const selfAccept = { ...accept, from: A, to: B };
    expect(derivePairState([offer, selfAccept], ctx(a, b)).sessions).toHaveLength(0);
  });

  it('counts a repeated accept once', () => {
    const { a, b } = pair();
    const { offer, accept } = complete(a, b);
    const again = { ...accept, time: accept.time + 5000, txId: 'f'.repeat(64) };
    expect(derivePairState([offer, accept, again], ctx(a, b)).sessions).toHaveLength(1);
  });

  it('settles simultaneous offers on the earlier one', () => {
    const { a, b } = pair();
    const first = row(A, B, offerFrom(a, b.publicKey));
    const second = row(B, A, offerFrom(b, a.publicKey));
    const sa = derivePairState([first, second], ctx(a, b)), sb = derivePairState([first, second], ctx(b, a));
    expect(sa.incoming).toBeNull(); expect(sa.outgoing).not.toBeNull();
    expect(sb.incoming?.hid).toBe(parsePqcNotice(first.text)!.hid);
  });

  it('needs the responder to hold a quantum key to derive its side', () => {
    const { a, b } = pair();
    const { entries } = complete(a, b);
    expect(derivePairState(entries, { ...ctx(b, a), seed: null }).sessions).toHaveLength(0);
  });

  it('marks notices so they never show as chat text', () => {
    const { a, b } = pair();
    expect(isPqcNotice(offerFrom(a, b.publicKey))).toBe(true);
    expect(isPqcNotice('hello')).toBe(false);
  });
});

describe('Quantum Shield messages', () => {
  it('encrypt with the session, stay the same length and read on both sides', () => {
    const { a, b } = pair();
    const { entries } = complete(a, b);
    const sessA = derivePairState(entries, ctx(a, b)).sessions, sessB = derivePairState(entries, ctx(b, a)).sessions;
    const classical = encryptMemo('hi there', b.publicKey, a.secretKey);
    saveKey({ ...a, pqc: { ...a.pqc!, sessions: sessA } });
    saveKey({ ...b, pqc: { ...b.pqc!, sessions: sessB } });
    const hybrid = encryptDirectMemo('hi there', b.publicKey, a.secretKey);
    expect(hybrid.length).toBe(classical.length);
    expect(hybrid.startsWith('CRYPT2:')).toBe(true);
    expect(bytesToText(decryptMemoBytes(hybrid, a.publicKey, b.secretKey)!)).toBe('hi there');
    expect(bytesToText(decryptMemoBytes(hybrid, b.publicKey, a.secretKey)!)).toBe('hi there');
    clearHybridKeys(B);
    // Without the session the message is unreadable, even with the classical keys.
    expect(decryptMemoBytes(hybrid, a.publicKey, b.secretKey)).toBeNull();
    clearHybridKeys(A);
    // No session: plain classical box.
    const plain = encryptDirectMemo('hi there', b.publicKey, a.secretKey);
    expect(bytesToText(decryptMemoBytes(plain, a.publicKey, b.secretKey)!)).toBe('hi there');
  });
});

describe('Quantum Shield key file', () => {
  const lock: KeyLock = { scheme: 'cheesecrypt-anchor-sig-v1', salt: encodeBase64(new Uint8Array(16)), nonce: encodeBase64(new Uint8Array(24)), ciphertext: encodeBase64(new Uint8Array(48)) };

  it('upgrades an old file without touching the sealed classical key', () => {
    const k = { ...generateKey(A), pqc: newPqcMaterial() }; const { pqc: _p, ...old } = k;
    const v2 = toLockedFile(old as MessagingKey, lock);
    expect(v2.pqc).toBeUndefined();
    expect(parseLockedKeyFile(JSON.parse(JSON.stringify(v2)))).not.toBeNull();
    const upgraded = withPqc(v2, { ...old, pqc: newPqcMaterial() } as MessagingKey);
    expect(upgraded.lock).toEqual(v2.lock);
    expect(upgraded.publicKey).toBe(v2.publicKey);
    const parsed = parseLockedKeyFile(JSON.parse(JSON.stringify(upgraded)))!;
    expect(fromLockedFile(parsed, k.secretKey).pqc?.seed).toBeTruthy();
  });

  it('refuses a damaged or foreign quantum block', () => {
    const k = { ...generateKey(A), pqc: newPqcMaterial() }, other = generateKey(A);
    const sealed = sealPqc(k.pqc!, k.secretKey);
    expect(() => openPqc(sealed, other.secretKey)).toThrow();
    expect(sameKey(openPqc(sealed, k.secretKey).seed, k.pqc!.seed)).toBe(true);
    const f = toLockedFile(k, lock);
    expect(parseLockedKeyFile({ ...f, pqc: { nonce: 'x', box: 'y' } })).toBeNull();
  });

  it('drops sessions of a destroyed key', () => {
    const k = { ...generateKey(A), pqc: newPqcMaterial() };
    const s = (myPub: string, hid: string): PqcSession => ({ peer: B, myPub, theirPub: k.publicKey, hid, root: maskKey(new Uint8Array(32).fill(1)), at: 5 });
    const old = encodeBase64(decodeBase64(generateKey(A).publicKey));
    const ring = { ...k, retired: [{ publicKey: old, secretKey: k.secretKey, retiredAt: new Date().toISOString(), expiresAt: null }], pqc: { ...k.pqc!, sessions: [s(old, 'a'.repeat(16)), s(k.publicKey, 'b'.repeat(16))] } };
    expect(withoutRetired(ring, [old]).pqc!.sessions.map(x => x.hid)).toEqual(['b'.repeat(16)]);
  });

  it('merges sessions by handshake id, newest first', () => {
    const base = { peer: B, myPub: encodeBase64(new Uint8Array(32)), theirPub: encodeBase64(new Uint8Array(32)), root: maskKey(new Uint8Array(32).fill(7)) };
    const m = mergeSessions([{ ...base, hid: '1'.repeat(16), at: 1 }], [{ ...base, hid: '2'.repeat(16), at: 9 }, { ...base, hid: '1'.repeat(16), at: 50 }]);
    expect(m.map(x => [x.hid[0], x.at])).toEqual([['2', 9], ['1', 1]]);
  });
});

describe('Quantum Shield upgrade prompt', () => {
  it('shows until upgraded, and Later hides it for a week', () => {
    const now = 10 * UPGRADE_SNOOZE_MS;
    expect(upgradeBannerVisible(false, null, now)).toBe(true);
    expect(upgradeBannerVisible(true, null, now)).toBe(false);
    expect(upgradeBannerVisible(false, now - 1000, now)).toBe(false);
    expect(upgradeBannerVisible(false, now - UPGRADE_SNOOZE_MS, now)).toBe(true);
  });
});
