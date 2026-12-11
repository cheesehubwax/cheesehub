import { describe, expect, it } from 'vitest';
import nacl from 'tweetnacl';
import { decodeBase64, decodeUTF8, encodeBase64, encodeUTF8 } from 'tweetnacl-util';
import {
  base64Ascii, base64FromAscii, domainSealKey, jsonForDisk, KeyWipedError, liveMaskedKeyCount, MaskedKey, maskAndWipe, maskKey,
  sameKey, wipeAllMaskedKeys, wipeKey, withUnmaskedKey,
} from '@/lib/cryptMaskedKey';
import {
  decryptMemo, decryptMemoBytes, decryptMemoBytesAny, encryptMemo, generateKey, loadKey, saveKey, type MessagingKey,
} from '@/lib/cheeseCrypt';
import { fromLockedFile, isVerifiedKey, lockSecret, openRetired, sealKey, sealRetired, toLockedFile, wipeUnlockedSecrets } from '@/lib/cryptKeyLock';
import { rotatedRing, withoutRetired } from '@/lib/cryptKeyRing';
import { messageKeyFromRoot, newPqcMaterial, openPqc, sealPqc, type PqcSession } from '@/lib/cryptPqcState';
import { readGroupBackup, writeGroupBackup } from '@/lib/cryptGroupBackup';
import type { DirHandle } from '@/lib/cryptVault';
import { secretB64, secretBytes } from './cryptTestKeys';

const bytes = (n: number, start = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + start) & 255);

describe('masked keys', () => {
  it('gives the secret back only inside the callback and overwrites the working copy afterwards', () => {
    const secret = bytes(32);
    const k = maskKey(secret);
    let seen: Uint8Array | null = null;
    const copy = withUnmaskedKey(k, plain => { seen = plain; return plain.slice(); });
    expect(Array.from(copy)).toEqual(Array.from(secret));
    expect(Array.from(seen!)).toEqual(new Array(32).fill(0));
    expect(() => withUnmaskedKey(k, plain => { seen = plain; throw new Error('boom'); })).toThrow('boom');
    expect(Array.from(seen!)).toEqual(new Array(32).fill(0));
  });

  it('never exposes the secret through its fields, text or JSON', () => {
    const secret = bytes(32);
    const k = maskKey(secret);
    const b64 = encodeBase64(secret);
    expect(Object.keys(k).sort()).toEqual(['id', 'length']);
    expect(JSON.stringify({ key: k })).not.toContain(b64);
    expect(String(k)).not.toContain(b64);
    expect(JSON.stringify(structuredClone({ ...k }))).not.toContain(b64);
    // The two halves are random-looking: neither enumerable value equals the secret.
    for (const v of Object.values(k)) expect(v).not.toEqual(secret);
  });

  it('refuses callbacks that would let the working copy outlive the call', () => {
    const k = maskKey(bytes(32));
    expect(() => withUnmaskedKey(k, plain => plain)).toThrow(TypeError);
    expect(() => withUnmaskedKey(k, async plain => plain.length)).toThrow(TypeError);
  });

  it('maskAndWipe overwrites the source buffer; maskKey leaves it to the caller', () => {
    const a = bytes(32), b = bytes(32);
    maskKey(a); expect(a.some(x => x !== 0)).toBe(true);
    const k = maskAndWipe(b);
    expect(b.every(x => x === 0)).toBe(true);
    expect(Array.from(secretBytes(k))).toEqual(Array.from(a));
  });

  it('a wiped key throws on use, compares unequal and stays wiped', () => {
    const k = maskKey(bytes(32)), twin = maskKey(bytes(32));
    expect(sameKey(k, twin)).toBe(true);
    expect(sameKey(k, maskKey(bytes(32, 2)))).toBe(false);
    expect(sameKey(k, maskKey(bytes(31)))).toBe(false);
    wipeKey(k); wipeKey(k);
    expect(k.wiped).toBe(true);
    expect(() => withUnmaskedKey(k, p => p.length)).toThrow(KeyWipedError);
    expect(sameKey(k, twin)).toBe(false);
    expect(sameKey(k, k)).toBe(false);
  });

  it('wipeAllMaskedKeys overwrites every live handle', () => {
    wipeAllMaskedKeys();
    const keys = [maskKey(bytes(32)), maskKey(bytes(64)), maskKey(bytes(5))];
    expect(liveMaskedKeyCount()).toBe(3);
    expect(wipeAllMaskedKeys()).toBe(3);
    expect(keys.every(k => k.wiped)).toBe(true);
    expect(liveMaskedKeyCount()).toBe(0);
  });

  it('rejects empty or non-byte secrets', () => {
    expect(() => maskKey(new Uint8Array(0))).toThrow(TypeError);
    expect(() => maskKey('secret' as unknown as Uint8Array)).toThrow(TypeError);
  });
});

describe('byte-level Base64', () => {
  it('matches the text encoder for every length and round-trips', () => {
    for (let n = 0; n <= 70; n++) {
      const raw = nacl.randomBytes(n);
      const ascii = base64Ascii(raw);
      expect(encodeUTF8(ascii)).toBe(encodeBase64(raw));
      expect(Array.from(base64FromAscii(ascii)!)).toEqual(Array.from(raw));
    }
  });
  it('decodes a range inside a larger buffer and rejects malformed input', () => {
    const raw = bytes(32);
    const ascii = decodeUTF8(`{"k":"${encodeBase64(raw)}"}`);
    expect(Array.from(base64FromAscii(ascii, 6, 6 + 44)!)).toEqual(Array.from(raw));
    expect(base64FromAscii(decodeUTF8('AAA'))).toBeNull();
    expect(base64FromAscii(decodeUTF8('AA*A'))).toBeNull();
    expect(base64FromAscii(decodeUTF8('A=AA'))).toBeNull();
    expect(base64FromAscii(decodeUTF8('AB=='))).toBeNull(); // non-zero unused bits
    expect(Array.from(base64FromAscii(decodeUTF8('AA=='))!)).toEqual([0]);
  });
});

describe('unchanged formats', () => {
  it('messages interoperate with plain nacl.box in both directions', () => {
    const a = generateKey('alice'), b = generateKey('bob');
    const memo = encryptMemo('hello', b.publicKey, a.secretKey);
    const [n, c] = memo.slice('CRYPT2:'.length).split(':');
    const opened = nacl.box.open(decodeBase64(c), decodeBase64(n), decodeBase64(a.publicKey), secretBytes(b.secretKey));
    expect(opened).not.toBeNull();
    expect(encodeUTF8(opened!.slice(0, 5))).toBe('hello');
    const nonce = nacl.randomBytes(24);
    const legacy = `CRYPT1:${encodeBase64(nonce)}:${encodeBase64(nacl.box(decodeUTF8('from plain nacl'), nonce, decodeBase64(b.publicKey), secretBytes(a.secretKey)))}`;
    expect(decryptMemo(legacy, a.publicKey, b.secretKey)).toBe('from plain nacl');
    expect(decryptMemo(legacy, b.publicKey, a.secretKey)).toBe('from plain nacl');
    // Repeats use the cached pair key and still agree.
    expect(decryptMemo(memo, a.publicKey, b.secretKey)).toBe('hello');
    expect(decryptMemo(memo, 'not a key', b.secretKey)).toBeNull();
    expect(decryptMemo(memo, generateKey('eve').publicKey, b.secretKey)).toBeNull();
  });

  it('seal keys equal the original SHA-512(label ‖ secret) derivation', () => {
    const secret = bytes(32);
    const label = decodeUTF8('CHEESECrypt-retired-v1');
    const buf = new Uint8Array(label.length + 32); buf.set(label); buf.set(secret, label.length);
    expect(Array.from(domainSealKey(label, maskKey(secret)))).toEqual(Array.from(nacl.hash(buf).slice(0, 32)));
  });

  it('opens retired keys sealed by the original text-based code', () => {
    const active = generateKey('alice'), old = generateKey('alice');
    const label = decodeUTF8('CHEESECrypt-retired-v1'), s = secretBytes(active.secretKey);
    const buf = new Uint8Array(label.length + s.length); buf.set(label); buf.set(s, label.length);
    const k = nacl.hash(buf).slice(0, 32), nonce = nacl.randomBytes(24);
    const sealed = [{ publicKey: old.publicKey, nonce: encodeBase64(nonce), box: encodeBase64(nacl.secretbox(decodeBase64(secretB64(old.secretKey)), nonce, k)), retiredAt: '2026-01-01T00:00:00.000Z', expiresAt: null }];
    const opened = openRetired(sealed, active.secretKey);
    expect(sameKey(opened[0].secretKey, old.secretKey)).toBe(true);
    const again = openRetired(sealRetired(opened, active.secretKey), active.secretKey);
    expect(sameKey(again[0].secretKey, old.secretKey)).toBe(true);
  });

  it('opens Quantum Shield blocks sealed by the original text-based code, and writes the same JSON shape', () => {
    const k = generateKey('alice');
    const seed = nacl.randomBytes(64), root = nacl.randomBytes(32);
    const session = { peer: 'bob', myPub: k.publicKey, theirPub: generateKey('bob').publicKey, hid: 'a'.repeat(16), root: encodeBase64(root), at: 1234 };
    const label = decodeUTF8('CHEESECrypt-pqc-v1'), s = secretBytes(k.secretKey);
    const buf = new Uint8Array(label.length + s.length); buf.set(label); buf.set(s, label.length);
    const sealKeyBytes = nacl.hash(buf).slice(0, 32);
    const seal = (body: string) => { const nonce = nacl.randomBytes(24); return { nonce: encodeBase64(nonce), box: encodeBase64(nacl.secretbox(decodeUTF8(body), nonce, sealKeyBytes)) }; };
    const legacyBody = JSON.stringify({ v: 1, seed: encodeBase64(seed), sessions: [session] });
    for (const body of [legacyBody, JSON.stringify(JSON.parse(legacyBody), null, 2)]) {
      const opened = openPqc(seal(body), k.secretKey);
      expect(Array.from(secretBytes(opened.seed))).toEqual(Array.from(seed));
      expect(opened.sessions).toHaveLength(1);
      expect(Array.from(secretBytes(opened.sessions[0].root))).toEqual(Array.from(root));
      expect({ ...opened.sessions[0], root: null }).toEqual({ ...session, root: null });
    }
    // What the new code writes is byte-for-byte what the original code wrote for the same material.
    const material = { seed: maskKey(seed), sessions: [{ ...session, root: maskKey(root) } as PqcSession] };
    const resealed = sealPqc(material, k.secretKey);
    const plain = nacl.secretbox.open(decodeBase64(resealed.box), decodeBase64(resealed.nonce), sealKeyBytes);
    expect(encodeUTF8(plain!)).toBe(legacyBody);
    expect(() => openPqc(seal('{"v":2}'), k.secretKey)).toThrow('damaged');
    expect(() => openPqc(seal(legacyBody), generateKey('alice').secretKey)).toThrow('damaged');
  });

  it('round-trips many sessions and an empty list', () => {
    const k = generateKey('alice');
    const empty = newPqcMaterial();
    expect(sameKey(openPqc(sealPqc(empty, k.secretKey), k.secretKey).seed, empty.seed)).toBe(true);
    const sessions = Array.from({ length: 5 }, (_, i) => ({ peer: 'bob', myPub: k.publicKey, theirPub: k.publicKey, hid: i.toString(16).padStart(16, '0'), root: maskKey(nacl.randomBytes(32)), at: 100 - i }) as PqcSession);
    const opened = openPqc(sealPqc({ seed: empty.seed, sessions }, k.secretKey), k.secretKey);
    expect(opened.sessions.map(s => s.hid)).toEqual(sessions.map(s => s.hid));
    opened.sessions.forEach((s, i) => expect(sameKey(s.root, sessions[i].root)).toBe(true));
  });

  it('group backups written by the original key derivation still open', async () => {
    const key = generateKey('alice');
    const files = new Map<string, string>();
    const root = {
      name: 'cheesecrypt',
      async getDirectoryHandle() { throw new DOMException('x', 'NotFoundError'); },
      async getFileHandle(n: string, o?: { create?: boolean }) {
        if (!files.has(n) && !o?.create) throw new DOMException('x', 'NotFoundError');
        return { getFile: async () => ({ text: async () => files.get(n) ?? '' }), createWritable: async () => { let staged = ''; return { write: async (d: string) => { staged = d; }, close: async () => { files.set(n, staged); } }; } };
      },
    } as unknown as DirHandle;
    const data = { invites: {}, decisions: { ['a'.repeat(16)]: { status: 'left' as const, at: 5 } }, requests: {}, controls: [] };
    const legacyKey = nacl.hash(decodeUTF8(`CHEESECrypt groups v1:alice:${secretB64(key.secretKey)}`)).slice(0, 32);
    const nonce = nacl.randomBytes(24);
    files.set('alice-cheesecrypt-groups.json', JSON.stringify({ type: 'cheesecrypt-groups', version: 1, account: 'alice', publicKey: key.publicKey, nonce: encodeBase64(nonce), box: encodeBase64(nacl.secretbox(decodeUTF8(JSON.stringify(data)), nonce, legacyKey)) }));
    expect((await readGroupBackup(root, key))?.decisions).toEqual(data.decisions);
    await writeGroupBackup(root, key, data);
    const written = JSON.parse(files.get('alice-cheesecrypt-groups.json')!);
    expect(nacl.secretbox.open(decodeBase64(written.box), decodeBase64(written.nonce), legacyKey)).not.toBeNull();
    expect(files.get('alice-cheesecrypt-groups.json')).not.toContain(secretB64(key.secretKey));
  });
});

describe('overwriting on lock and on destroy', () => {
  const session = (k: MessagingKey, hid: string, myPub = k.publicKey): PqcSession => ({ peer: 'bob', myPub, theirPub: generateKey('bob').publicKey, hid, root: maskKey(nacl.randomBytes(32)), at: 9 });

  it('locking overwrites the active key, retired keys, Quantum Shield material and derived keys', async () => {
    const old = generateKey('alice'), bob = generateKey('bob');
    const ring: MessagingKey = { ...rotatedRing(old, generateKey('alice'), Date.now(), 30), pqc: newPqcMaterial() };
    ring.pqc!.sessions = [session(ring, 'a'.repeat(16))];
    await sealKey(async () => 'SIG_K1_abc', ring, 'alice');
    saveKey(ring);
    const memo = encryptMemo('before lock', bob.publicKey, ring.secretKey);
    expect(decryptMemo(memo, bob.publicKey, ring.secretKey)).toBe('before lock');
    const derived = messageKeyFromRoot(ring.pqc!.sessions[0].root);
    wipeUnlockedSecrets();
    for (const k of [ring.secretKey, ring.retired![0].secretKey, ring.pqc!.seed, ring.pqc!.sessions[0].root, derived, bob.secretKey]) expect(k.wiped).toBe(true);
    expect(liveMaskedKeyCount()).toBe(0);
    expect(loadKey('alice')).toBeNull();
    expect(isVerifiedKey(ring)).toBe(false);
    // A locked tab fails loudly: it never reports a message as merely unreadable or sends with a dead key.
    expect(() => decryptMemo(memo, bob.publicKey, ring.secretKey)).toThrow(KeyWipedError);
    expect(() => decryptMemoBytesAny(memo, bob.publicKey, ring)).toThrow(KeyWipedError);
    expect(() => encryptMemo('after lock', bob.publicKey, ring.secretKey)).toThrow(KeyWipedError);
    await expect(lockSecret(ring.secretKey, 'SIG_K1_abc')).rejects.toThrow(KeyWipedError);
  });

  it('the locked file reopens to the same ring after a lock', async () => {
    const old = generateKey('alice');
    const ring: MessagingKey = { ...rotatedRing(old, generateKey('alice'), Date.now(), 30), pqc: newPqcMaterial() };
    const expected = { active: secretB64(ring.secretKey), retired: secretB64(ring.retired![0].secretKey), seed: secretB64(ring.pqc!.seed) };
    const file = await sealKey(async () => 'SIG_K1_abc', ring, 'alice');
    expect(JSON.stringify(file)).not.toContain(expected.active);
    wipeUnlockedSecrets();
    const { openLockedKey } = await import('@/lib/cryptKeyLock');
    const reopened = await openLockedKey(async () => 'SIG_K1_abc', file, 'alice');
    expect({ active: secretB64(reopened.secretKey), retired: secretB64(reopened.retired![0].secretKey), seed: secretB64(reopened.pqc!.seed) }).toEqual(expected);
    expect(isVerifiedKey(reopened)).toBe(true);
  });

  it('destroying a retired key overwrites it and its sessions, and the rest of the ring keeps working', () => {
    const old = generateKey('alice'), bob = generateKey('bob');
    const ring: MessagingKey = { ...rotatedRing(old, generateKey('alice'), Date.now(), 30), pqc: newPqcMaterial() };
    ring.pqc!.sessions = [session(ring, 'a'.repeat(16), old.publicKey), session(ring, 'b'.repeat(16))];
    saveKey(ring);
    const toOld = encryptMemo('to the old key', old.publicKey, bob.secretKey);
    const toNew = encryptMemo('to the new key', ring.publicKey, bob.secretKey);
    expect(decryptMemoBytesAny(toOld, bob.publicKey, ring)).not.toBeNull();
    const next = withoutRetired(ring, [old.publicKey]);
    saveKey(next);
    expect(old.secretKey.wiped).toBe(true);
    expect(ring.pqc!.sessions[0].root.wiped).toBe(true);
    expect(next.secretKey.wiped).toBe(false);
    expect(next.pqc!.seed.wiped).toBe(false);
    expect(next.pqc!.sessions[0].root.wiped).toBe(false);
    expect(decryptMemoBytesAny(toNew, bob.publicKey, next)).not.toBeNull();
    expect(decryptMemoBytesAny(toOld, bob.publicKey, next)).toBeNull();
    // A stale copy of the old ring reads with the live key and skips the destroyed one instead of failing.
    expect(decryptMemoBytesAny(toNew, bob.publicKey, ring)).not.toBeNull();
    expect(decryptMemoBytesAny(toOld, bob.publicKey, ring)).toBeNull();
    // It can be saved again without breaking, but never seals a destroyed key into a file.
    expect(() => saveKey(ring)).not.toThrow();
    expect(() => sealRetired(ring.retired!, ring.secretKey)).toThrow(KeyWipedError);
    expect(decryptMemoBytes(toNew, bob.publicKey, ring.secretKey)).not.toBeNull();
  });

  it('saving the same ring again or a profile edit overwrites nothing', () => {
    const k: MessagingKey = { ...generateKey('alice'), pqc: newPqcMaterial() };
    saveKey(k); saveKey(k); saveKey({ ...k, displayName: 'Alice' });
    expect(k.secretKey.wiped).toBe(false);
    expect(k.pqc!.seed.wiped).toBe(false);
  });

  it('a sealing check leaves no extra unlocked copies behind', async () => {
    wipeAllMaskedKeys();
    const old = generateKey('alice');
    const ring: MessagingKey = { ...rotatedRing(old, generateKey('alice'), Date.now(), 30), pqc: newPqcMaterial() };
    const before = liveMaskedKeyCount();
    const file = await sealKey(async () => 'SIG_K1_abc', ring, 'alice');
    expect(liveMaskedKeyCount()).toBe(before);
    const reopened = fromLockedFile(file, ring.secretKey);
    expect(liveMaskedKeyCount()).toBe(before + 2); // one retired key and one seed, nothing else
    expect(sameKey(reopened.retired![0].secretKey, old.secretKey)).toBe(true);
    expect(toLockedFile(ring, file.lock).publicKey).toBe(ring.publicKey);
  });
});
