import { cryptStorage } from '@/lib/cryptStorage';
/**
 * Wallet-locked CHEESECrypt key files (CHEESECrypt's own scheme, never WAXCrypt's).
 * The messaging secret key is sealed with a key derived from an Anchor signature over a fixed,
 * already-expired, zero-amount CHEESE transfer that is never broadcast. Only the WAX account's own
 * wallet can reproduce that signature, so a copied locked file is useless on its own.
 */
import nacl from 'tweetnacl';
import { decodeBase64, encodeBase64, decodeUTF8 } from 'tweetnacl-util';
import { parseAvatar, type CryptAvatar } from '@/lib/cryptAvatar';
import { parseCryptBio, parseCryptName } from '@/lib/cryptNames';
import { lockSessionKeys, type MessagingKey, type RetiredKey } from '@/lib/cheeseCrypt';
import { openPqc, parseSealedPqc, sealPqc, wipePqc, type SealedPqc } from '@/lib/cryptPqcState';
import { clearPqcMemo } from '@/lib/cryptPqcHandshake';
import { clearBurner } from '@/lib/cryptBurnerState';
import { domainSealKey, maskAndWipe, sameKey, wipeBytes, wipeKey, withUnmaskedKey, type MaskedKey } from '@/lib/cryptMaskedKey';

export const LOCK_SCHEME = 'cheesecrypt-anchor-sig-v1';
const DOMAIN = 'CHEESECrypt-keylock-v1';
/** Fixed past expiry: the lock transaction can never be accepted by the chain. */
export const LOCK_TX_EXPIRATION = '2020-01-01T00:00:00';
export const LOCK_TOKEN_CONTRACT = 'cheeseburger';
export const LOCK_QUANTITY = '0.0000 CHEESE';
export const LOCK_MEMO_PREFIX = 'CHEESECrypt key lock v1 ';

// A stored envelope is not proof of unlocking. Only successful sealing/opening grants session access.
const verifiedKeys = new Map<string, { publicKey: string; secretKey: MaskedKey }>();
export const isVerifiedKey = (k: MessagingKey) => {
  const verified = verifiedKeys.get(k.account);
  // An overwritten key is never verified: sameKey is false once either side was wiped.
  return !!verified && verified.publicKey === k.publicKey && sameKey(verified.secretKey, k.secretKey);
};
export const clearVerifiedKeys = () => verifiedKeys.clear();

/**
 * Lock (Lock now, Esc Esc, Ctrl/Cmd+Shift+L, idle timer): overwrites every unlocked secret this tab holds —
 * messaging keys, retired keys, Quantum Shield seeds and root keys, and every key derived from them — for
 * all accounts, and forgets that any key was verified. Best effort: see cryptMaskedKey for what cannot be overwritten.
 */
export function wipeUnlockedSecrets(): void {
  verifiedKeys.clear();
  clearPqcMemo();
  clearBurner();
  lockSessionKeys();
}

export interface KeyLock { scheme: typeof LOCK_SCHEME; salt: string; nonce: string; ciphertext: string }

/**
 * A retired key inside a locked file. Its secret is sealed with a key derived from the ACTIVE secret, which is
 * itself sealed by Anchor, so one unlock opens the whole ring and nothing extra is ever signed.
 */
export interface SealedRetiredKey { publicKey: string; nonce: string; box: string; retiredAt: string; expiresAt: string | null }
const RETIRED_DOMAIN = 'CHEESECrypt-retired-v1';
const RETIRED_DOMAIN_BYTES = decodeUTF8(RETIRED_DOMAIN);
/** Throws KeyWipedError (sealing nothing) if any key was overwritten: a locked file never silently loses a key. */
export function sealRetired(retired: RetiredKey[], activeSecret: MaskedKey): SealedRetiredKey[] {
  const k = domainSealKey(RETIRED_DOMAIN_BYTES, activeSecret);
  try {
    return retired.map(r => {
      const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
      return { publicKey: r.publicKey, nonce: encodeBase64(nonce), box: encodeBase64(withUnmaskedKey(r.secretKey, secret => nacl.secretbox(secret, nonce, k))), retiredAt: r.retiredAt, expiresAt: r.expiresAt };
    });
  } finally { wipeBytes(k); }
}
/** Opens every retired entry; throws if any is damaged or does not match its public key. */
export function openRetired(sealed: SealedRetiredKey[], activeSecret: MaskedKey): RetiredKey[] {
  const k = domainSealKey(RETIRED_DOMAIN_BYTES, activeSecret);
  const out: RetiredKey[] = [];
  try {
    for (const r of sealed) {
      let secret: Uint8Array | null = null;
      try { secret = nacl.secretbox.open(decodeBase64(r.box), decodeBase64(r.nonce), k); } catch { secret = null; }
      if (!secret || secret.length !== nacl.box.secretKeyLength || encodeBase64(nacl.box.keyPair.fromSecretKey(secret).publicKey) !== r.publicKey) {
        wipeBytes(secret);
        throw new Error('Key file is damaged: a retired key does not open');
      }
      out.push({ publicKey: r.publicKey, secretKey: maskAndWipe(secret), retiredAt: r.retiredAt, expiresAt: r.expiresAt });
    }
    return out;
  } catch (e) {
    wipeKey(...out.map(r => r.secretKey));
    throw e;
  } finally { wipeBytes(k); }
}
const isoOrNull = (v: unknown) => v === null || (typeof v === 'string' && !Number.isNaN(Date.parse(v)));
function parseSealedRetired(raw: unknown): SealedRetiredKey[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 64) return null;
  const out: SealedRetiredKey[] = [];
  for (const v of raw) {
    const r = v as Record<string, unknown> | null;
    if (!r || !b64Len(r.publicKey, 32) || !b64Len(r.nonce, nacl.secretbox.nonceLength) || !b64Len(r.box, 32 + nacl.secretbox.overheadLength)) return null;
    if (typeof r.retiredAt !== 'string' || Number.isNaN(Date.parse(r.retiredAt)) || !isoOrNull(r.expiresAt)) return null;
    out.push({ publicKey: r.publicKey as string, nonce: r.nonce as string, box: r.box as string, retiredAt: r.retiredAt, expiresAt: (r.expiresAt as string | null) ?? null });
  }
  return out;
}

/** Version 2 private key file: the secret is sealed to the owning WAX account's wallet. */
export interface LockedKeyFile {
  type: 'gpk-msg-key';
  version: 2;
  account: string;
  publicKey: string;
  lock: KeyLock;
  created: string;
  avatar?: CryptAvatar;
  displayName?: string;
  bio?: string;
  /** Older key pairs kept for reading; absent in files that never rotated. */
  retired?: SealedRetiredKey[];
  /** Quantum Shield seed + sessions, sealed under the active secret; absent until the upgrade. */
  pqc?: SealedPqc;
}

/** Deterministic transaction the wallet signs; zero amount + 2020 expiry make it doubly unbroadcastable. */
export function buildLockTransaction(account: string, permission: string, publicKey: string) {
  return {
    expiration: LOCK_TX_EXPIRATION,
    ref_block_num: 1,
    ref_block_prefix: 1,
    max_net_usage_words: 0,
    max_cpu_usage_ms: 0,
    delay_sec: 0,
    actions: [{
      account: LOCK_TOKEN_CONTRACT,
      name: 'transfer',
      authorization: [{ actor: account, permission }],
      data: { from: account, to: 'eosio.null', quantity: LOCK_QUANTITY, memo: LOCK_MEMO_PREFIX + publicKey },
    }],
  };
}

const SIG_RE = /^SIG_[A-Z0-9]+_[1-9A-HJ-NP-Za-km-z]+$/;

async function deriveKey(signature: string, salt: Uint8Array): Promise<Uint8Array> {
  if (!SIG_RE.test(signature)) throw new Error('The wallet returned an invalid signature');
  const d = decodeUTF8(DOMAIN), s = decodeUTF8(signature);
  const buf = new Uint8Array(d.length + salt.length + s.length);
  buf.set(d, 0); buf.set(salt, d.length); buf.set(s, d.length + salt.length);
  return new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
}

export async function lockSecret(secretKey: MaskedKey, signature: string): Promise<KeyLock> {
  const salt = nacl.randomBytes(16);
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  const key = await deriveKey(signature, salt);
  try {
    return { scheme: LOCK_SCHEME, salt: encodeBase64(salt), nonce: encodeBase64(nonce), ciphertext: encodeBase64(withUnmaskedKey(secretKey, secret => nacl.secretbox(secret, nonce, key))) };
  } finally { wipeBytes(key); }
}

/** Returns the secret key (masked, never as text), or throws if the signature is wrong or the file was altered. */
export async function unlockSecret(lock: KeyLock, signature: string, publicKeyB64: string): Promise<MaskedKey> {
  if (lock.scheme !== LOCK_SCHEME) throw new Error('Unsupported key lock');
  const key = await deriveKey(signature, decodeBase64(lock.salt));
  let secret: Uint8Array | null = null;
  try { secret = nacl.secretbox.open(decodeBase64(lock.ciphertext), decodeBase64(lock.nonce), key); } catch { secret = null; } finally { wipeBytes(key); }
  if (!secret || secret.length !== nacl.box.secretKeyLength) { wipeBytes(secret); throw new Error('This wallet could not unlock the key file'); }
  if (encodeBase64(nacl.box.keyPair.fromSecretKey(secret).publicKey) !== publicKeyB64) { wipeBytes(secret); throw new Error('Key file is damaged: secret does not match its public key'); }
  return maskAndWipe(secret);
}

const b64Len = (v: unknown, len: number) => {
  if (typeof v !== 'string') return false;
  try { return decodeBase64(v).length === len; } catch { return false; }
};

/** Strict parse of a v2 locked file; null for anything else (plain v1 files go through parseKeyFile). */
export function parseLockedKeyFile(raw: unknown): LockedKeyFile | null {
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || o.type !== 'gpk-msg-key' || o.version !== 2) return null;
  if (typeof o.account !== 'string' || !o.account || !b64Len(o.publicKey, 32)) return null;
  if ('secretKey' in o) return null;
  const l = o.lock as Record<string, unknown> | null;
  if (!l || l.scheme !== LOCK_SCHEME || !b64Len(l.salt, 16) || !b64Len(l.nonce, nacl.secretbox.nonceLength) || typeof l.ciphertext !== 'string' || !b64Len(l.ciphertext, 32 + nacl.secretbox.overheadLength)) return null;
  const avatar = parseAvatar(o.avatar), displayName = parseCryptName(o.displayName), bio = parseCryptBio(o.bio);
  const retired = parseSealedRetired(o.retired);
  if (!retired || retired.some(r => r.publicKey === o.publicKey)) return null;
  const pqc = parseSealedPqc(o.pqc);
  if (pqc === null) return null;
  return {
    type: 'gpk-msg-key', version: 2, account: o.account, publicKey: o.publicKey as string,
    lock: { scheme: LOCK_SCHEME, salt: l.salt as string, nonce: l.nonce as string, ciphertext: l.ciphertext },
    created: typeof o.created === 'string' ? o.created : '',
    ...(avatar ? { avatar } : {}), ...(displayName ? { displayName } : {}), ...(bio ? { bio } : {}),
    ...(retired.length ? { retired } : {}),
    ...(pqc ? { pqc } : {}),
  };
}

export function toLockedFile(k: MessagingKey, lock: KeyLock): LockedKeyFile {
  const displayName = parseCryptName(k.displayName), bio = parseCryptBio(k.bio);
  const retired = k.retired?.length ? sealRetired(k.retired, k.secretKey) : [];
  return { type: 'gpk-msg-key', version: 2, account: k.account, publicKey: k.publicKey, lock, created: k.created, ...(k.avatar ? { avatar: k.avatar } : {}), ...(displayName ? { displayName } : {}), ...(bio ? { bio } : {}), ...(retired.length ? { retired } : {}), ...(k.pqc ? { pqc: sealPqc(k.pqc, k.secretKey) } : {}) };
}

export function fromLockedFile(f: LockedKeyFile, secretKey: MaskedKey): MessagingKey {
  const retired = f.retired?.length ? openRetired(f.retired, secretKey) : [];
  let pqc: ReturnType<typeof openPqc> | undefined;
  try { pqc = f.pqc ? openPqc(f.pqc, secretKey) : undefined; }
  catch (e) { wipeKey(...retired.map(r => r.secretKey)); throw e; }
  return { type: 'gpk-msg-key', version: 1, account: f.account, publicKey: f.publicKey, secretKey, created: f.created, avatar: f.avatar, displayName: f.displayName, ...(f.bio ? { bio: f.bio } : {}), ...(retired.length ? { retired } : {}), ...(pqc ? { pqc } : {}) };
}

/** Re-seals the retired list of an unlocked key onto its locked file (no signature needed; the Anchor seal is unchanged). */
export function withRetired(f: LockedKeyFile, k: MessagingKey): LockedKeyFile {
  if (f.account !== k.account || f.publicKey !== k.publicKey) throw new Error('Locked file does not match this key');
  const { retired: _r, ...rest } = f;
  const retired = k.retired?.length ? sealRetired(k.retired, k.secretKey) : [];
  return { ...rest, ...(retired.length ? { retired } : {}) };
}

/** Re-seals Quantum Shield material of an unlocked key onto its locked file (no signature needed; the Anchor seal is unchanged). */
export function withPqc(f: LockedKeyFile, k: MessagingKey): LockedKeyFile {
  if (f.account !== k.account || f.publicKey !== k.publicKey) throw new Error('Locked file does not match this key');
  const { pqc: _p, ...rest } = f;
  return { ...rest, ...(k.pqc ? { pqc: sealPqc(k.pqc, k.secretKey) } : {}) };
}

/** Copies the current (unsealed) profile fields onto a locked envelope; the sealed secret never changes. */
export const withProfile = (f: LockedKeyFile, k: Pick<MessagingKey, 'avatar' | 'displayName' | 'bio'>): LockedKeyFile => {
  const { avatar: _a, displayName: _d, bio: _b, ...rest } = f;
  const displayName = parseCryptName(k.displayName), bio = parseCryptBio(k.bio);
  return { ...rest, ...(k.avatar ? { avatar: k.avatar } : {}), ...(displayName ? { displayName } : {}), ...(bio ? { bio } : {}) };
};

// The browser remembers the locked envelope (no secret inside) so Back up hands out the locked file.
const envelopeStore = (a: string) => `cheesecrypt-keylock-${a}`;
export function loadLockedEnvelope(account: string, publicKey?: string): LockedKeyFile | null {
  try {
    const f = parseLockedKeyFile(JSON.parse(cryptStorage.getItem(envelopeStore(account)) || 'null'));
    return f && f.account === account && (!publicKey || f.publicKey === publicKey) ? f : null;
  } catch { return null; }
}
export const saveLockedEnvelope = (f: LockedKeyFile) => cryptStorage.setItem(envelopeStore(f.account), JSON.stringify(f));
export const clearLockedEnvelope = (account: string) => cryptStorage.removeItem(envelopeStore(account));

export const ANCHOR_REQUIRED = 'Locking and unlocking keys needs the Anchor wallet.';

interface LockSession {
  actor: { toString(): string };
  permission: { toString(): string };
  walletPlugin: { id: string };
  transact(args: unknown, options: unknown): Promise<{ resolved?: { transaction: { expiration: { toString(): string } } }; signatures: { toString(): string }[] }>;
}

export const isAnchorSession = (s: { walletPlugin?: { id?: unknown } } | null | undefined) => String(s?.walletPlugin?.id ?? '') === 'anchor';

/** Free, never-broadcast Anchor signature over the fixed lock transaction. */
export async function signLock(session: LockSession, publicKey: string): Promise<string> {
  if (!isAnchorSession(session)) throw new Error(ANCHOR_REQUIRED);
  const result = await session.transact(
    buildLockTransaction(String(session.actor), String(session.permission), publicKey),
    { broadcast: false, allowModify: false, transactPlugins: [] },
  );
  if (String(result.resolved?.transaction.expiration) !== LOCK_TX_EXPIRATION) throw new Error('The wallet changed the lock request; nothing was locked');
  if (result.signatures.length !== 1) throw new Error('The wallet did not return exactly one signature');
  return String(result.signatures[0]);
}

/** Signs twice and refuses to lock unless both match and the sealed file reopens to the same secret. */
export async function sealKey(sign: (publicKey: string) => Promise<string>, key: MessagingKey, account: string, checkpoint?: (file: LockedKeyFile) => void): Promise<LockedKeyFile> {
  if (key.account !== account) throw new Error(`This key belongs to ${key.account}, not ${account}`);
  const first = await sign(key.publicKey);
  const file = toLockedFile(key, await lockSecret(key.secretKey, first));
  // Save only a sealed, unverified envelope before the next mobile app switch.
  // Restoring it still requires a matching wallet signature and cryptographic verification.
  checkpoint?.(file);
  const second = await sign(key.publicKey);
  if (first !== second) throw new Error("Your wallet gave two different signatures, so it can't lock keys. Nothing was locked.");
  // Everything reopened here exists only for the comparison and is overwritten straight after it.
  const FAILED = 'Lock check failed. Nothing was locked.';
  const reopenedSecret = await unlockSecret(file.lock, second, file.publicKey);
  try { if (!sameKey(reopenedSecret, key.secretKey)) throw new Error(FAILED); } finally { wipeKey(reopenedSecret); }
  const reopened = file.retired ? openRetired(file.retired, key.secretKey) : [];
  try {
    if (reopened.length !== (key.retired?.length ?? 0) || reopened.some((r, i) => !sameKey(r.secretKey, key.retired?.[i]?.secretKey))) throw new Error(FAILED);
  } finally { wipeKey(...reopened.map(r => r.secretKey)); }
  if (key.pqc) {
    if (!file.pqc) throw new Error(FAILED);
    const reopenedPqc = openPqc(file.pqc, key.secretKey);
    try { if (!sameKey(reopenedPqc.seed, key.pqc.seed)) throw new Error(FAILED); } finally { wipePqc(reopenedPqc); }
  }
  verifiedKeys.set(account, { publicKey: key.publicKey, secretKey: key.secretKey });
  return file;
}

export async function openLockedKey(sign: (publicKey: string) => Promise<string>, file: LockedKeyFile, account: string): Promise<MessagingKey> {
  if (file.account !== account) throw new Error(`This key is locked to ${file.account}. Sign in with that Anchor account to unlock it.`);
  const secret = await unlockSecret(file.lock, await sign(file.publicKey), file.publicKey);
  let key: MessagingKey;
  try { key = fromLockedFile(file, secret); } catch (e) { wipeKey(secret); throw e; }
  verifiedKeys.set(account, { publicKey: key.publicKey, secretKey: key.secretKey });
  return key;
}
