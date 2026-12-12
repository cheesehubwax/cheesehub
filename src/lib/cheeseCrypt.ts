import { cryptStorage } from '@/lib/cryptStorage';
/**
 * CHEESECrypt — on-chain encrypted messaging (migrated from gpkonwax/collection-manager).
 * Messages are memos on CHEESE transfers with a same-transaction fee nulled to eosio.null,
 * encrypted with nacl.box (X25519 + XSalsa20-Poly1305). Box keys are symmetric between the
 * pair, so the sender can also read their own sent messages.
 *
 * New memos use the CHEESECrypt prefixes (CRYPT1: / CRYPTKEY1:). Readers also accept the
 * original GPKM1: / GPKMKEY1: prefixes so existing messages and published keys keep working.
 * Key file types (gpk-msg-key / gpk-msg-pubkey) are unchanged so backups keep loading.
 */
import { loadRouterCache, saveRouterTx } from "./cryptRouterCache";
import nacl from 'tweetnacl';
import { parseCryptBio, parseCryptName, saveCryptBio, saveCryptName } from '@/lib/cryptNames';
import { CryptAvatar, parseAvatar } from '@/lib/cryptAvatar';
import { decodeBase64, encodeBase64, decodeUTF8, encodeUTF8 } from 'tweetnacl-util';
import { benchEndpoint, normalizeEndpoint } from '@/lib/endpointHealth';
import { cryptHistoryEndpoints, fetchCryptHistoryJson } from '@/lib/cryptNetworkPrivacy';
import { TIP_MEMO } from '@/lib/cryptTips';
import { isChainMemo } from '@/lib/cryptHistoryValidation';
import { clearHybridKeys, hybridRecvKeys, hybridSendKey, syncHybridKeys } from '@/lib/cryptPqcRegistry';
import { type PqcMaterial } from '@/lib/cryptPqcState';
import { KeyWipedError, MaskedKey, maskAndWipe, wipeAllMaskedKeys, wipeKey, withUnmaskedKey } from '@/lib/cryptMaskedKey';

export const MSG_PREFIX = 'CRYPT1:';
/** Padded messages: plaintext is ISO/IEC 7816-4 padded (0x80 then zeros) so every memo has the same length. */
export const MSG_PREFIX_V2 = 'CRYPT2:';
export const KEY_PREFIX = 'CRYPTKEY1:';
export const LEGACY_MSG_PREFIX = 'GPKM1:';
export const LEGACY_KEY_PREFIX = 'GPKMKEY1:';
/** The message prefix a memo carries (new or legacy), or null if it is not a message. */
export const msgPrefixOf = (memo: string) => memo.startsWith(MSG_PREFIX_V2) ? MSG_PREFIX_V2 : memo.startsWith(MSG_PREFIX) ? MSG_PREFIX : memo.startsWith(LEGACY_MSG_PREFIX) ? LEGACY_MSG_PREFIX : null;
export const keyPrefixOf = (memo: string) => memo.startsWith(KEY_PREFIX) ? KEY_PREFIX : memo.startsWith(LEGACY_KEY_PREFIX) ? LEGACY_KEY_PREFIX : null;
export const MEMO_MAX_BYTES = 256;
export const KEY_PUBLISH_TO = 'eosio.null';
/** Blind atomic fee router account (contracts/cheesecrypt), live on mainnet. */
export const CRYPT_ROUTER_ACCOUNT = 'crypt.cheese';
export const FEE_MEMO = 'CHEESECrypt messaging fee';
export const KEY_CREATION_MEMO = 'CHEESECrypt key creation fee';
export const KEY_CREATION_QUANTITY = '500.0000 CHEESE';
export const LIQUIDITY_FEE_TO = 'xcheeseliqst';

export const MESSAGE_RECIPIENT_QUANTITY = '0.0001 CHEESE';
export const MESSAGE_FEE_QUANTITY = '0.0100 CHEESE';
export const MESSAGE_TOTAL_QUANTITY = '0.0101 CHEESE';
/** NFT messages pay the same platform fee as text so the amount never reveals that an NFT was sent. */
export const NFT_FEE_QUANTITY = MESSAGE_FEE_QUANTITY;
const units = (q: string) => Math.round(parseFloat(q) * 10000);

export interface MessagingKey {
  type: 'gpk-msg-key';
  version: 1;
  account: string;
  publicKey: string;
  /** Masked in memory; opened only through withUnmaskedKey and overwritten on lock. Never text. */
  secretKey: MaskedKey;
  created: string;
  avatar?: CryptAvatar;
  displayName?: string;
  /** Profile quote/bio, up to 500 characters. */
  bio?: string;
  /** Session-only: retired key pairs still kept for reading (sealed inside the locked file, never stored plain). */
  retired?: RetiredKey[];
  /** Session-only: Quantum Shield seed and sessions (sealed inside the locked file, never stored plain). */
  pqc?: PqcMaterial;
}
/** A retired key pair. `expiresAt` null = kept until destroyed by hand. */
export interface RetiredKey { publicKey: string; secretKey: MaskedKey; retiredAt: string; expiresAt: string | null }

/** Every secret this key ring can read with: the active one first, then retired ones. */
export const keySecrets = (k: Pick<MessagingKey, 'secretKey' | 'retired'>) => [k.secretKey, ...(k.retired ?? []).map(r => r.secretKey)];

/** Tries the active secret, then every retired one. */
export function decryptMemoBytesAny(memo: string, theirPublic: string, key: Pick<MessagingKey, 'secretKey' | 'retired'>): Uint8Array | null {
  const secrets = keySecrets(key);
  for (let i = 0; i < secrets.length; i++) {
    // A destroyed retired key reads nothing; a missing active key means the tab is locked (decryptMemoBytes throws).
    if (i > 0 && secrets[i].wiped) continue;
    const out = decryptMemoBytes(memo, theirPublic, secrets[i]);
    if (out) return out;
  }
  return null;
}

/**
 * The key pair others know me by. Invite rooms pin my public key in their roster, so traffic to a room must
 * keep using that (possibly retired) pair; anything else uses the active key.
 */
export function senderKey(key: MessagingKey, pinnedPublicKey?: string): MessagingKey {
  if (!pinnedPublicKey || pinnedPublicKey === key.publicKey) return key;
  const r = key.retired?.find(x => x.publicKey === pinnedPublicKey);
  return r ? { ...key, publicKey: r.publicKey, secretKey: r.secretKey } : key;
}
export interface PublicKeyFile {
  type: 'gpk-msg-pubkey';
  version: 1;
  account: string;
  publicKey: string;
  avatar?: CryptAvatar;
  displayName?: string;
  bio?: string;
}

const keyStore = (a: string) => `cheesecrypt-key-${a}`;
// Unsealed keys are session-only. Old browser copies remain readable for explicit migration.
const sessionKeys = new Map<string, MessagingKey>();

// Precomputed pairwise box keys, masked like every other secret. One key exchange per contact pair instead of
// one per message keeps tweetnacl's unreachable working copies of the secret to a minimum.
const SHARED_MAX = 2048;
const sharedKeys = new Map<string, MaskedKey>();
const sharedId = (theirPublic: string, mySecret: MaskedKey) => `${mySecret.id}|${theirPublic}`;
function clearSharedKeys(secretIds?: ReadonlySet<number>) {
  for (const [id, k] of sharedKeys) {
    if (secretIds && !secretIds.has(Number(id.slice(0, id.indexOf('|'))))) continue;
    wipeKey(k); sharedKeys.delete(id);
  }
}
/** Runs `use` with the box key for this pair in a temporary buffer; throws KeyWipedError once my secret is gone. */
function withSharedKey<T>(theirPublic: string, mySecret: MaskedKey, use: (shared: Uint8Array) => T): T {
  if (mySecret.wiped) throw new KeyWipedError();
  const id = sharedId(theirPublic, mySecret);
  let shared = sharedKeys.get(id);
  if (shared?.wiped) { sharedKeys.delete(id); shared = undefined; }
  if (!shared) {
    const theirs = decodeBase64(theirPublic);
    shared = withUnmaskedKey(mySecret, mine => maskAndWipe(nacl.box.before(theirs, mine)));
    if (sharedKeys.size >= SHARED_MAX) {
      const oldest = sharedKeys.keys().next().value as string;
      wipeKey(sharedKeys.get(oldest)); sharedKeys.delete(oldest);
    }
    sharedKeys.set(id, shared);
  }
  return withUnmaskedKey(shared, use);
}

/** Drops this tab's references to unlocked keys without overwriting them (tests; the keys may still be in use). */
export const clearSessionKeys = () => { sessionKeys.clear(); clearHybridKeys(); clearSharedKeys(); };
/**
 * Lock: overwrites every unlocked secret this tab holds, for every account, then drops the references.
 * The wallet-locked envelope stays, so unlocking again takes one signature.
 */
export const lockSessionKeys = () => { sessionKeys.clear(); clearHybridKeys(); clearSharedKeys(); wipeAllMaskedKeys(); };

/** Every secret handle a key ring holds. */
function ringSecrets(k: MessagingKey): MaskedKey[] {
  return [k.secretKey, ...(k.retired ?? []).map(r => r.secretKey), ...(k.pqc ? [k.pqc.seed, ...k.pqc.sessions.map(s => s.root)] : [])];
}
const contactStore = (a: string) => `cheesecrypt-contacts-${a}`;

export function generateKey(account: string, profile: { avatar?: CryptAvatar; displayName?: string; bio?: string } = {}): MessagingKey {
  const kp = nacl.box.keyPair();
  return {
    type: 'gpk-msg-key', version: 1, account,
    publicKey: encodeBase64(kp.publicKey),
    secretKey: maskAndWipe(kp.secretKey),
    created: new Date().toISOString(),
    avatar: parseAvatar(profile.avatar),
    displayName: parseCryptName(profile.displayName),
    bio: parseCryptBio(profile.bio),
  };
}

const validKey = (b64: string, len: number) => {
  try { return decodeBase64(b64).length === len; } catch { return false; }
};

export function parseKeyFile(raw: unknown): MessagingKey | PublicKeyFile | null {
  const o = raw as Record<string, unknown>;
  if (!o || typeof o.account !== 'string' || typeof o.publicKey !== 'string') return null;
  if (!validKey(o.publicKey, 32)) return null;
  if (o.type === 'gpk-msg-key') {
    // the public key must belong to the secret key
    const matches = (secret: Uint8Array) => encodeBase64(nacl.box.keyPair.fromSecretKey(secret).publicKey) === o.publicKey;
    let secretKey: MaskedKey;
    if (o.secretKey instanceof MaskedKey) {
      // An already-unlocked key passed back in for validation keeps its handle.
      if (o.secretKey.wiped || o.secretKey.length !== 32 || !withUnmaskedKey(o.secretKey, matches)) return null;
      secretKey = o.secretKey;
    } else {
      // Legacy plain key file: the text copy cannot be overwritten, so the working copy is masked at once.
      if (typeof o.secretKey !== 'string' || !validKey(o.secretKey, 32)) return null;
      const bytes = decodeBase64(o.secretKey);
      if (!matches(bytes)) { bytes.fill(0); return null; }
      secretKey = maskAndWipe(bytes);
    }
    // Plain key files never carry retired keys; those only live sealed inside locked files.
    const { retired: _retired, pqc: _pqc, ...plain } = o;
    return { ...plain, secretKey, avatar: parseAvatar(o.avatar), displayName: parseCryptName(o.displayName), bio: parseCryptBio(o.bio) } as unknown as MessagingKey;
  }
  if (o.type === 'gpk-msg-pubkey') return { ...o, avatar: parseAvatar(o.avatar), displayName: parseCryptName(o.displayName), bio: parseCryptBio(o.bio) } as unknown as PublicKeyFile;
  return null;
}

export const toPublicFile = (k: MessagingKey): PublicKeyFile =>
  ({ type: 'gpk-msg-pubkey', version: 1, account: k.account, publicKey: k.publicKey, ...(k.avatar ? { avatar: k.avatar } : {}), ...(parseCryptName(k.displayName) ? { displayName: parseCryptName(k.displayName) } : {}), ...(parseCryptBio(k.bio) ? { bio: parseCryptBio(k.bio) } : {}) });

export function loadKey(account: string): MessagingKey | null {
  const current = sessionKeys.get(account);
  if (current) return current;
  try {
    const v = parseKeyFile(JSON.parse(cryptStorage.getItem(keyStore(account)) || 'null'));
    return v && v.type === 'gpk-msg-key' && v.account === account ? v : null;
  } catch { return null; }
}
export const saveKey = (k: MessagingKey) => {
  const old = sessionKeys.get(k.account);
  sessionKeys.set(k.account, k); syncHybridKeys(k); cryptStorage.removeItem(keyStore(k.account));
  // Secrets the new ring no longer holds (a destroyed retired key, its Quantum Shield sessions, a replaced key)
  // are overwritten now rather than left for the browser to free.
  if (old && old !== k) {
    const kept = new Set(ringSecrets(k));
    const dropped = ringSecrets(old).filter(s => !kept.has(s));
    if (dropped.length) { clearSharedKeys(new Set(dropped.map(s => s.id))); wipeKey(...dropped); }
  }
};

export function loadContacts(account: string): Record<string, string> {
  try { return JSON.parse(cryptStorage.getItem(contactStore(account)) || '{}') || {}; } catch { return {}; }
}
export function loadContactAvatars(account: string): Record<string, CryptAvatar> {
  try {
    const raw = JSON.parse(cryptStorage.getItem(`cheesecrypt-avatars-${account}`) || '{}');
    const result: Record<string, CryptAvatar> = {};
    for (const [name, value] of Object.entries(raw || {})) {
      const avatar = parseAvatar(value);
      if (avatar) result[name] = avatar;
    }
    return result;
  } catch { return {}; }
}
export function loadRemovedContacts(account: string): string[] {
  try {
    const raw: unknown = JSON.parse(cryptStorage.getItem(`cheesecrypt-removed-contacts-${account}`) || '[]');
    return Array.isArray(raw) ? raw.filter((value): value is string => typeof value === 'string') : [];
  } catch { return []; }
}
export function removeContact(account: string, contact: string) {
  const contacts = loadContacts(account);
  delete contacts[contact];
  cryptStorage.setItem(contactStore(account), JSON.stringify(contacts));
  const avatars = loadContactAvatars(account);
  delete avatars[contact];
  cryptStorage.setItem(`cheesecrypt-avatars-${account}`, JSON.stringify(avatars));
  saveCryptName(account, contact, '');
  saveCryptName(account, contact, '', 'nicknames');
  saveCryptBio(account, contact, '');
  cryptStorage.setItem(`cheesecrypt-removed-contacts-${account}`, JSON.stringify([...new Set([...loadRemovedContacts(account), contact])]));
}
/** Keys a friend has rotated away from (oldest first). They still open past chats but never become current again. */
const previousStore = (a: string) => `cheesecrypt-previous-keys-${a}`;
export function loadPreviousKeys(account: string): Record<string, string[]> {
  try {
    const raw = JSON.parse(cryptStorage.getItem(previousStore(account)) || '{}') as Record<string, unknown>;
    const out: Record<string, string[]> = {};
    for (const [name, list] of Object.entries(raw || {})) {
      if (Array.isArray(list)) { const keys = list.filter((k): k is string => typeof k === 'string' && validKey(k, 32)); if (keys.length) out[name] = keys; }
    }
    return out;
  } catch { return {}; }
}
/** Records a friend's verified key change: the old key moves to their previous keys. */
export function applyContactRotation(account: string, contact: string, newPublicKey: string) {
  const c = loadContacts(account);
  const old = c[contact];
  if (!old || old === newPublicKey || !validKey(newPublicKey, 32)) return false;
  const prev = loadPreviousKeys(account);
  if (prev[contact]?.includes(newPublicKey)) return false;
  prev[contact] = [...(prev[contact] ?? []).filter(k => k !== old), old];
  cryptStorage.setItem(previousStore(account), JSON.stringify(prev));
  c[contact] = newPublicKey;
  cryptStorage.setItem(contactStore(account), JSON.stringify(c));
  return true;
}
export function saveContact(account: string, contact: string, publicKey: string, avatar?: CryptAvatar, displayName?: string, bio?: string) {
  const c = loadContacts(account);
  // A key the friend has already rotated away from (e.g. an old friends/ file or listing) never replaces the current one.
  if (!(c[contact] && loadPreviousKeys(account)[contact]?.includes(publicKey))) c[contact] = publicKey;
  cryptStorage.setItem(contactStore(account), JSON.stringify(c));
  cryptStorage.setItem(`cheesecrypt-removed-contacts-${account}`, JSON.stringify(loadRemovedContacts(account).filter(name => name !== contact)));
  if (displayName !== undefined) saveCryptName(account, contact, displayName);
  if (bio !== undefined) saveCryptBio(account, contact, bio);
  if (avatar) {
    const avatars = loadContactAvatars(account);
    avatars[contact] = avatar;
    cryptStorage.setItem(`cheesecrypt-avatars-${account}`, JSON.stringify(avatars));
  }
}

const utf8Len = (s: string) => new TextEncoder().encode(s).length;

/** Largest raw box input (bytes) whose memo fits `budget` bytes. */
function rawCapacity(budget: number): number {
  // memo = prefix + b64(nonce 24) + ':' + b64(len + 16)
  for (let n = 256; n > 0; n--) {
    const len = MSG_PREFIX_V2.length + 32 + 1 + 4 * Math.ceil((n + 16) / 3);
    if (len <= budget) return n;
  }
  return 0;
}

/** Largest plaintext (bytes) that fits one memo; one byte is reserved for the padding marker. */
export const MAX_PLAINTEXT_BYTES = rawCapacity(MEMO_MAX_BYTES) - 1;

/** Content capacity of a memo that must leave `reserved` bytes free after the ciphertext. */
export const plaintextCapacity = (reserved: number) => rawCapacity(MEMO_MAX_BYTES - reserved) - 1;

export const plaintextBytes = utf8Len;

/** Pad to exactly `size + 1` bytes: content, 0x80, zeros. */
export function padPlaintext(bytes: Uint8Array, size = MAX_PLAINTEXT_BYTES): Uint8Array {
  if (bytes.length > size) throw new Error(`Message is longer than ${size} bytes`);
  const out = new Uint8Array(size + 1);
  out.set(bytes);
  out[bytes.length] = 0x80;
  return out;
}

/** Strip 7816-4 padding; null when it is malformed. */
export function unpadPlaintext(bytes: Uint8Array): Uint8Array | null {
  let i = bytes.length - 1;
  while (i >= 0 && bytes[i] === 0) i--;
  if (i < 0 || bytes[i] !== 0x80) return null;
  return bytes.slice(0, i);
}

/** Encrypt raw bytes (at most `size`) into a padded CRYPT2: memo whose length depends only on `size`. */
export function encryptBytesMemo(bytes: Uint8Array, theirPublic: string, mySecret: MaskedKey, size = MAX_PLAINTEXT_BYTES): string {
  if (!bytes.length) throw new Error('Message is empty');
  if (bytes.length > size) throw new Error(`Message is longer than ${size} bytes`);
  const nonce = nacl.randomBytes(24);
  // nacl.box is exactly box.before + box.after, so the bytes on the wire are unchanged.
  const padded = padPlaintext(bytes, size);
  const box = withSharedKey(theirPublic, mySecret, shared => nacl.box.after(padded, nonce, shared));
  return `${MSG_PREFIX_V2}${encodeBase64(nonce)}:${encodeBase64(box)}`;
}

export function encryptMemo(text: string, theirPublic: string, mySecret: MaskedKey, size = MAX_PLAINTEXT_BYTES): string {
  if (!text) throw new Error('Message is empty');
  if (utf8Len(text) > size) throw new Error(`Message is longer than ${size} bytes`);
  return encryptBytesMemo(decodeUTF8(text), theirPublic, mySecret, size);
}

/**
 * Direct (1:1) memo: uses the friend's completed Quantum Shield session when there is one, else the
 * classical box. Same padded CRYPT2 length either way, so the chain can't tell them apart.
 */
export function encryptDirectMemo(text: string, theirPublic: string, mySecret: MaskedKey, size = MAX_PLAINTEXT_BYTES): string {
  const k = hybridSendKey(theirPublic, mySecret);
  if (!k) return encryptMemo(text, theirPublic, mySecret, size);
  if (!text) throw new Error('Message is empty');
  if (utf8Len(text) > size) throw new Error(`Message is longer than ${size} bytes`);
  const nonce = nacl.randomBytes(24);
  const padded = padPlaintext(decodeUTF8(text), size);
  return `${MSG_PREFIX_V2}${encodeBase64(nonce)}:${encodeBase64(withUnmaskedKey(k, session => nacl.secretbox(padded, nonce, session)))}`;
}

/**
 * Seals text under an explicit Quantum Shield message key (room key delivery, cryptRoomShield.ts).
 * Same padded CRYPT2 shape and length as every other memo; never falls back to the classical box.
 */
export function encryptShieldedMemo(text: string, messageKey: MaskedKey, size = MAX_PLAINTEXT_BYTES): string {
  if (!text) throw new Error('Message is empty');
  if (utf8Len(text) > size) throw new Error(`Message is longer than ${size} bytes`);
  if (!messageKey || messageKey.wiped || messageKey.length !== 32) throw new Error('Quantum Shield key is missing');
  const nonce = nacl.randomBytes(24);
  const padded = padPlaintext(decodeUTF8(text), size);
  return `${MSG_PREFIX_V2}${encodeBase64(nonce)}:${encodeBase64(withUnmaskedKey(messageKey, session => nacl.secretbox(padded, nonce, session)))}`;
}

/**
 * Text of a memo that opens ONLY under a Quantum Shield session key for this pair. Null when the classical
 * box of any of my key pairs opens it (so it was not shielded), or when nothing opens it.
 */
export function shieldedOnlyText(memo: string, theirPublic: string, key: Pick<MessagingKey, 'secretKey' | 'retired'>): string | null {
  if (!memo.startsWith(MSG_PREFIX_V2)) return null;
  if (key.secretKey.wiped) throw new KeyWipedError();
  const [n, c] = memo.slice(MSG_PREFIX_V2.length).split(':');
  try {
    const cipher = decodeBase64(c), nonce = decodeBase64(n);
    const secrets = keySecrets(key).filter(s => !s.wiped);
    for (const s of secrets) if (withSharedKey(theirPublic, s, shared => nacl.box.open.after(cipher, nonce, shared))) return null;
    for (const s of secrets) for (const k of hybridRecvKeys(theirPublic, s)) {
      const opened = withUnmaskedKey(k, session => nacl.secretbox.open(cipher, nonce, session));
      const bytes = opened && unpadPlaintext(opened);
      if (bytes) return bytesToText(bytes);
    }
    return null;
  } catch (e) {
    if (e instanceof KeyWipedError) throw e;
    return null;
  }
}

/** Decrypt a CRYPT2: (padded), CRYPT1: or legacy GPKM1: memo to raw bytes; null if it is not readable with these keys. */
export function decryptMemoBytes(memo: string, theirPublic: string, mySecret: MaskedKey): Uint8Array | null {
  const prefix = msgPrefixOf(memo);
  if (!prefix) return null;
  // A locked tab must never report "unreadable": that would be recorded as fact about the message.
  if (mySecret.wiped) throw new KeyWipedError();
  const [n, c] = memo.slice(prefix.length).split(':');
  try {
    const cipher = decodeBase64(c), nonce = decodeBase64(n);
    let opened = withSharedKey(theirPublic, mySecret, shared => nacl.box.open.after(cipher, nonce, shared));
    // Quantum Shield direct messages use the same padded CRYPT2 shape under a hybrid session key.
    if (!opened && prefix === MSG_PREFIX_V2) {
      for (const k of hybridRecvKeys(theirPublic, mySecret)) { opened = withUnmaskedKey(k, session => nacl.secretbox.open(cipher, nonce, session)); if (opened) break; }
    }
    if (!opened) return null;
    return prefix === MSG_PREFIX_V2 ? unpadPlaintext(opened) : opened;
  } catch (e) {
    if (e instanceof KeyWipedError) throw e;
    return null;
  }
}

/** UTF-8 text from decrypted bytes, or null when they are not valid text. */
/**
 * First byte of the retired voice-note format. CHEESECrypt carries text and reactions only: a memo that opens
 * to bytes starting with this marker is dropped by every decoder and is never assembled, shown or played.
 * The value stays reserved so no future format reuses it.
 */
export const RETIRED_AUDIO_MARK = 0x03;
export const isRetiredAudio = (bytes: Uint8Array): boolean => bytes[0] === RETIRED_AUDIO_MARK;

export function bytesToText(bytes: Uint8Array): string | null {
  try { return encodeUTF8(bytes); } catch { return null; }
}

export function decryptMemo(memo: string, theirPublic: string, mySecret: MaskedKey): string | null {
  const out = decryptMemoBytes(memo, theirPublic, mySecret);
  return out ? bytesToText(out) : null;
}

// ---- Multi-part messages ----
// A long message is split into parts sent as separate memos in ONE transaction. Each part's
// plaintext starts with a 9-byte header: \u0001 + 6-char id + part index + part count (base36).
// Single-part messages carry no header, so they stay identical to the original wire format.
export const PART_MARK = '\u0001';
export const PART_HEADER_BYTES = 9;
export const MAX_PARTS = 20;
export const PART_BODY_BYTES = MAX_PLAINTEXT_BYTES - PART_HEADER_BYTES;
export const MAX_MESSAGE_BYTES = PART_BODY_BYTES * MAX_PARTS;

/** Split text into bodies of at most `max` UTF-8 bytes without cutting a character. */
function splitBytes(text: string, max: number): string[] {
  const out: string[] = [];
  let cur = '', curLen = 0;
  for (const ch of text) {
    const l = utf8Len(ch);
    if (curLen + l > max) { out.push(cur); cur = ''; curLen = 0; }
    cur += ch; curLen += l;
  }
  if (cur) out.push(cur);
  return out;
}

/** Number of parts (transfers) a message needs; 0 for empty text. */
export function partCount(text: string): number {
  if (!text) return 0;
  if (utf8Len(text) <= MAX_PLAINTEXT_BYTES) return 1;
  return splitBytes(text, PART_BODY_BYTES).length;
}

/** Plaintext payloads to encrypt, one per memo. */
export function splitMessage(text: string, id = randomId(), maxParts = MAX_PARTS): string[] {
  if (!text) throw new Error('Message is empty');
  if (utf8Len(text) <= MAX_PLAINTEXT_BYTES) return [text];
  const bodies = splitBytes(text, PART_BODY_BYTES);
  if (bodies.length > maxParts || maxParts > 35) throw new Error(`Message is longer than ${maxParts} parts`);
  return bodies.map((b, i) => `${PART_MARK}${id}${i.toString(36)}${bodies.length.toString(36)}${b}`);
}

function randomId(): string {
  const b = nacl.randomBytes(6);
  return Array.from(b, (x) => (x % 36).toString(36)).join('');
}

export interface MessagePart { id: string; index: number; total: number; body: string }
export function parsePart(plain: string): MessagePart | null {
  if (!plain.startsWith(PART_MARK) || plain.length < PART_HEADER_BYTES) return null;
  const id = plain.slice(1, 7), index = parseInt(plain[7], 36), total = parseInt(plain[8], 36);
  if (!/^[0-9a-z]{6}$/.test(id) || !(total >= 2) || !(index >= 0 && index < total)) return null;
  return { id, index, total, body: plain.slice(PART_HEADER_BYTES) };
}

export interface DecodedMemo { txId: string; time: number; from: string; to: string; quantity: string; memo: string; text: string | null }
export interface AssembledMessage {
  key: string; txId: string; time: number; from: string; to: string;
  text: string | null; parts: number; missing: number;
}

/** Join multi-part memos back into single messages (grouped by sender + part id). */
export function assembleMessages(memos: DecodedMemo[]): AssembledMessage[] {
  const out: AssembledMessage[] = [];
  const groups = new Map<string, { m: DecodedMemo; p: MessagePart }[]>();
  for (const m of memos) {
    const p = m.text != null ? parsePart(m.text) : null;
    if (!p) {
      out.push({ key: m.txId + m.memo, txId: m.txId, time: m.time, from: m.from, to: m.to, text: m.text, parts: 1, missing: 0 });
      continue;
    }
    const k = `${m.txId}:${m.from}:${p.id}:${m.to}`;
    const group = groups.get(k);
    if (group) group.push({ m, p });
    else groups.set(k, [{ m, p }]);
  }
  for (const [k, g] of groups) {
    const total = g[0].p.total;
    const byIndex = new Map<number, string>();
    g.forEach(({ p }) => { if (p.total === total && !byIndex.has(p.index)) byIndex.set(p.index, p.body); });
    const text = Array.from({ length: total }, (_, i) => byIndex.get(i) ?? ' […] ').join('');
    const first = g.reduce((a, b) => (b.m.time < a.m.time ? b : a)).m;
    out.push({ key: k, txId: first.txId, time: first.time, from: first.from, to: first.to, text, parts: total, missing: total - byIndex.size });
  }
  return out.sort((a, b) => a.time - b.time);
}

/** Total CHEESE for a message of `parts` parts (each part pays the full per-message price). */
export function messageCost(parts: number, hasNft = false): string {
  const total = units(MESSAGE_TOTAL_QUANTITY) * parts + (hasNft ? units(NFT_FEE_QUANTITY) - units(MESSAGE_FEE_QUANTITY) : 0);
  return `${(total / 10000).toFixed(4)} CHEESE`;
}

export const keyMemo = (publicKey: string) => `${KEY_PREFIX}${publicKey}`;

function cheeseTransfer(from: string, to: string, quantity: string, memo: string, auth: unknown[]) {
  return { account: 'cheeseburger', name: 'transfer', authorization: auth, data: { from, to, quantity, memo } };
}

/** Integer-unit split of platform fees only; recipient payments are separate. */
export function buildCryptFeeActions(from: string, quantity: string, auth: unknown[], memo = FEE_MEMO) {
  const total = units(quantity);
  if (!Number.isSafeInteger(total) || total <= 0 || total % 5 !== 0) throw new Error('Invalid CHEESECrypt fee');
  return [
    cheeseTransfer(from, KEY_PUBLISH_TO, `${(total * 4 / 5 / 10000).toFixed(4)} CHEESE`, memo, auth),
    cheeseTransfer(from, LIQUIDITY_FEE_TO, `${(total / 5 / 10000).toFixed(4)} CHEESE`, memo, auth),
  ];
}
export function buildCreateKeyActions(from: string, auth: unknown[]) {
  return buildCryptFeeActions(from, KEY_CREATION_QUANTITY, auth, KEY_CREATION_MEMO);
}
/** Group copies explicitly omit per-part platform fees (the caller adds one shared fee per part). */
export function buildSendMessageActions(from: string, to: string, memo: string | string[], auth: unknown[], hasNft = false, includeFee = true) {
  const memos = Array.isArray(memo) ? memo : [memo];
  return memos.flatMap((m, i) => [
    cheeseTransfer(from, to, MESSAGE_RECIPIENT_QUANTITY, m, auth),
    ...(includeFee ? buildCryptFeeActions(from, hasNft && i === 0 ? NFT_FEE_QUANTITY : MESSAGE_FEE_QUANTITY, auth) : []),
  ]);
}

/**
 * Live sending goes through the crypt.cheese blind router. Unit/flow tests keep asserting the
 * legacy direct shape (still used for anything the router cannot express); the adapter has its own tests.
 */
export const CRYPT_ROUTER_ENABLED = import.meta.env.MODE !== 'test';
const ROUTER_MAX_PARTS = 35;
const ROUTER_MAX_RECIPIENTS = 49;
type TransferAction = { account: string; name: string; authorization: unknown; data: { from: string; to: string; quantity: string; memo: string } };

/**
 * Standalone fees (key creation, key publishing, room listing/update/unlist) route through
 * `crypt.cheese::payfee` only once the contract version with that action is deployed. Until then
 * they stay direct, so live wallets never sign an action the deployed contract does not have.
 */
export const CRYPT_PAYFEE_LIVE = true;

/**
 * Converts a direct CHEESECrypt transaction into one exact payment to `crypt.cheese` followed by
 * `payfee` (one per standalone fee memo, in order) and/or `sendmsg` (message copies, including
 * join/rejoin requests). Encrypted bytes, join-key suffixes and fee memos stay
 * untouched; the router never gets a content-type parameter.
 * Only exact shapes convert: every action a CHEESE transfer from one sender; messaging fees (FEE_MEMO)
 * exactly 0.0100 per part, 80/20, only with copies; every recipient the same `parts` copies of 0.0001;
 * every other fee memo an exact 80/20 pair. One sender-authorized fixed-memo tip may accompany
 * message copies; that transfer stays direct and is never included in the router payment.
 * Anything else is returned unchanged (direct path).
 */
export function routeCryptActions<T>(actions: T[], opts: { payfee?: boolean } = {}): T[] | Record<string, unknown>[] {
  const payfee = opts.payfee ?? CRYPT_PAYFEE_LIVE;
  if (!actions.length) return actions;
  const list = actions as unknown as TransferAction[];
  const first = list[0];
  if (!list.every(a => a?.account === 'cheeseburger' && a.name === 'transfer' && a.data && a.data.from === first.data.from
    && JSON.stringify(a.authorization) === JSON.stringify(first.authorization))) return actions;
  const sender = first.data.from;
  const tips: TransferAction[] = [];
  const copies: { to: string; memo: string }[] = [];
  const fees = new Map<string, { nulled: number; liquidity: number }>();
  for (const a of list) {
    const { to, quantity, memo } = a.data;
    if (memo === TIP_MEMO) {
      const q = /^\d+\.\d{4} CHEESE$/.test(quantity) ? units(quantity) : NaN;
      if (tips.length || !Number.isSafeInteger(q) || q <= 0 || q > 10_000_000_000_000
        || !/^[a-z1-5.]{1,12}$/.test(to) || to === CRYPT_ROUTER_ACCOUNT || to === sender
        || !Array.isArray(a.authorization) || !a.authorization.some(x => String(x?.actor) === sender)) return actions;
      tips.push(a);
    } else if (to === KEY_PUBLISH_TO && quantity === MESSAGE_RECIPIENT_QUANTITY && msgPrefixOf(memo)) {
      // Shared-key room copy (cryptRoomKey.ts): an ordinary message copy whose recipient is eosio.null.
      if (new TextEncoder().encode(memo).length > MEMO_MAX_BYTES) return actions;
      copies.push({ to, memo });
    } else if (to === KEY_PUBLISH_TO || to === LIQUIDITY_FEE_TO) {
      const q = /^\d+\.\d{4} CHEESE$/.test(quantity) ? units(quantity) : NaN;
      if (!Number.isSafeInteger(q) || q <= 0 || !memo || new TextEncoder().encode(memo).length > MEMO_MAX_BYTES) return actions;
      const f = fees.get(memo) ?? { nulled: 0, liquidity: 0 };
      if (to === KEY_PUBLISH_TO) f.nulled += q; else f.liquidity += q;
      fees.set(memo, f);
    } else {
      if (to === CRYPT_ROUTER_ACCOUNT || to === sender || quantity !== MESSAGE_RECIPIENT_QUANTITY || !msgPrefixOf(memo)) return actions;
      if (new TextEncoder().encode(memo).length > MEMO_MAX_BYTES) return actions;
      copies.push({ to, memo });
    }
  }
  const messaging = fees.get(FEE_MEMO);
  fees.delete(FEE_MEMO);
  const standalone = [...fees].map(([memo, f]) => ({ memo, fee: f.nulled + f.liquidity, ...f }));
  if (standalone.length && !payfee) return actions;
  if (standalone.some(f => f.fee % 5 !== 0 || f.nulled * 5 !== f.fee * 4)) return actions;
  if (!copies.length && !standalone.length) return actions;
  if (tips.length && !copies.length) return actions;
  let parts = 0;
  const msgFee = messaging ? messaging.nulled + messaging.liquidity : 0;
  if (copies.length) {
    const counts = new Map<string, number>();
    for (const c of copies) counts.set(c.to, (counts.get(c.to) ?? 0) + 1);
    parts = counts.get(copies[0].to) ?? 0;
    if (![...counts.values()].every(n => n === parts) || parts > ROUTER_MAX_PARTS || counts.size > ROUTER_MAX_RECIPIENTS) return actions;
    if (!messaging || msgFee !== parts * units(MESSAGE_FEE_QUANTITY) || messaging.nulled * 5 !== msgFee * 4) return actions;
  } else if (messaging) return actions;
  const total = standalone.reduce((n, f) => n + f.fee, 0) + msgFee + copies.length * units(MESSAGE_RECIPIENT_QUANTITY);
  const cheese = (u: number) => `${(u / 10000).toFixed(4)} CHEESE`;
  return [
    ...tips,
    { account: 'cheeseburger', name: 'transfer', authorization: first.authorization, data: { from: sender, to: CRYPT_ROUTER_ACCOUNT, quantity: cheese(total), memo: FEE_MEMO } },
    // payfee runs first and leaves the rest pending for sendmsg, which refunds any change.
    ...standalone.map(f => ({ account: CRYPT_ROUTER_ACCOUNT, name: 'payfee', authorization: first.authorization, data: { payer: sender, fee: cheese(f.fee), memo: f.memo } })),
    ...(copies.length ? [{ account: CRYPT_ROUTER_ACCOUNT, name: 'sendmsg', authorization: first.authorization, data: { sender, parts, copies } }] : []),
  ];
}

/**
 * Router deliveries arrive as `crypt.cheese → recipient` transfers. The real sender comes only from the
 * `sendmsg` action in the same transaction, authorized by that sender (the contract also requires it).
 * Returns every authenticated copy as a direct-style row; memo-only claims are never trusted.
 */
export function expandRouterActions(txId: string, time: number, actions: unknown[]): ChainMemo[] {
  const out: ChainMemo[] = [];
  for (const raw of actions) {
    const act = (raw as { act?: { account?: string; name?: string; authorization?: { actor?: string }[]; data?: { sender?: string; copies?: { to?: string; memo?: string }[] } } })?.act;
    if (act?.account !== CRYPT_ROUTER_ACCOUNT || act.name !== 'sendmsg') continue;
    const sender = act.data?.sender;
    const copies = act.data?.copies;
    if (!sender || !act.authorization?.some((a: any) => String(a?.actor) === sender) || !Array.isArray(copies)) continue;
    for (const c of copies) {
      if (typeof c?.to === 'string' && typeof c.memo === 'string' && c.to !== sender)
        out.push({ txId, time, from: sender, to: c.to, memo: c.memo, quantity: MESSAGE_RECIPIENT_QUANTITY });
    }
  }
  return out;
}

/**
 * Sponsored deliveries: `crypt.cheese::sendfree` carries the encrypted copies in its own data and notifies
 * each recipient, so no transaction lookup is needed. The sender comes only from the action data and must
 * have authorized it (the contract requires it); quantity is zero because no recipient transfer exists.
 */
export const SPONSORED_QUANTITY = '0.0000 CHEESE';
export function expandSponsoredActions(actions: unknown[]): ChainMemo[] {
  const out: ChainMemo[] = [];
  const seen = new Set<string>();
  for (const raw of actions) {
    const a = raw as { trx_id?: string; act?: { account?: string; name?: string; authorization?: { actor?: string }[]; data?: { sender?: string; copies?: { to?: string; memo?: string }[] } } };
    const act = a?.act;
    if (act?.account !== CRYPT_ROUTER_ACCOUNT || act.name !== 'sendfree' || typeof a.trx_id !== 'string') continue;
    const sender = act.data?.sender, copies = act.data?.copies;
    if (typeof sender !== 'string' || !act.authorization?.some((x: any) => String(x?.actor) === sender) || !Array.isArray(copies)) continue;
    // Hyperion returns the same action once per notified account; keep one row per copy.
    const key = `${a.trx_id}:${JSON.stringify(copies)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const time = actionTime(a);
    for (const c of copies) if (typeof c?.to === 'string' && typeof c.memo === 'string' && c.to !== sender)
      out.push({ txId: a.trx_id, time, from: sender, to: c.to, memo: c.memo, quantity: SPONSORED_QUANTITY });
  }
  return out;
}

const routerTxCache = new Map<string, ChainMemo[]>();
async function routerTransaction(txId: string, time: number): Promise<ChainMemo[] | null> {
  const hit = routerTxCache.get(txId) ?? (await loadRouterCache()).get(txId);
  if (hit) return hit;
  for (const raw of await cryptHistoryEndpoints()) {
    const base = normalizeEndpoint(raw);
    try {
      const j = await fetchCryptHistoryJson(base, `/v2/history/get_transaction?id=${encodeURIComponent(txId)}`);
      if (!Array.isArray(j.actions) || !j.actions.length) throw new Error('Transaction not indexed yet');
      const rows = expandRouterActions(txId, time, j.actions);
      if (routerTxCache.size > 5000) routerTxCache.clear();
      routerTxCache.set(txId, rows);
      void saveRouterTx(txId, time, rows);
      return rows;
    } catch { benchEndpoint(base); }
  }
  return null;
}

/** Replaces router-delivered rows with their authenticated sender rows; unresolved ones are dropped until a later poll. */
export async function resolveRouterRows(account: string, rows: ChainMemo[], requireComplete = false): Promise<ChainMemo[]> {
  const direct = rows.filter(r => r.from !== CRYPT_ROUTER_ACCOUNT && r.to !== CRYPT_ROUTER_ACCOUNT);
  const txs = new Map<string, number>();
  for (const r of rows) if (r.from === CRYPT_ROUTER_ACCOUNT || r.to === CRYPT_ROUTER_ACCOUNT) if (!txs.has(r.txId)) txs.set(r.txId, r.time);
  const entries = [...txs];
  const resolved: ChainMemo[] = [];
  await loadRouterCache();
  for (let i = 0; i < entries.length; i += 8) {
    const batch = await Promise.all(entries.slice(i, i + 8).map(([id, time]) => routerTransaction(id, time)));
    if (requireComplete && batch.some(b => b === null)) throw new Error('Message transactions are not fully indexed yet');
    for (const b of batch) if (b) resolved.push(...b.filter(m => m.from === account || m.to === account));
  }
  return direct.concat(resolved);
}

/** Both fee legs carry the key; lookup reads the eosio.null leg. */
export function buildPublishKeyActions(from: string, publicKey: string, auth: unknown[]) {
  return buildCryptFeeActions(from, MESSAGE_FEE_QUANTITY, auth, keyMemo(publicKey));
}

export interface ChainMemo { txId: string; time: number; from: string; to: string; memo: string; quantity: string }

async function hyperionActions(query: string): Promise<any[]> {
  let lastErr: unknown = null;
  for (const raw of await cryptHistoryEndpoints()) {
    const base = normalizeEndpoint(raw);
    try {
      const j = await fetchCryptHistoryJson(base, `/v2/history/get_actions?${query}`);
      if (!Array.isArray(j.actions)) throw new Error('History server returned no actions array');
      return j.actions;
    } catch (e) { lastErr = e; benchEndpoint(base); }
  }
  throw lastErr instanceof Error ? lastErr : new Error('History lookup failed');
}

const actionTime = (a: any) => Date.parse((a['@timestamp'] || a.timestamp) + 'Z');

export async function hyperionTransfers(query: string): Promise<ChainMemo[]> {
  return (await hyperionActions(query)).map((a: any) => ({
    txId: a.trx_id, time: actionTime(a),
    from: a.act?.data?.from, to: a.act?.data?.to, memo: a.act?.data?.memo || '',
    quantity: a.act?.data?.quantity || '',
  }));
}

/**
 * `crypt.cheese::payfee` actions as the equivalent direct eosio.null fee leg: the payer comes only from
 * the action data and must have authorized it (the contract requires it); the quantity is the 80% leg the
 * contract sent, so existing listing/key readers apply unchanged. Malformed actions are dropped.
 */
export function expandPayfeeActions(actions: any[]): ChainMemo[] {
  const out: ChainMemo[] = [];
  for (const a of actions) {
    const act = a?.act;
    if (act?.account !== CRYPT_ROUTER_ACCOUNT || act.name !== 'payfee') continue;
    const payer = act.data?.payer, fee = act.data?.fee, memo = act.data?.memo;
    if (typeof payer !== 'string' || typeof memo !== 'string' || !memo || typeof fee !== 'string') continue;
    if (!Array.isArray(act.authorization) || !act.authorization.some((x: any) => String(x?.actor) === payer)) continue;
    if (!/^\d+\.\d{4} CHEESE$/.test(fee)) continue;
    const u = units(fee);
    if (!Number.isSafeInteger(u) || u <= 0 || u % 5 !== 0) continue;
    out.push({ txId: a.trx_id, time: actionTime(a), from: payer, to: KEY_PUBLISH_TO, memo, quantity: `${(u * 4 / 5 / 10000).toFixed(4)} CHEESE` });
  }
  return out;
}

const PAYFEE_FILTER = `filter=${CRYPT_ROUTER_ACCOUNT}:payfee`;
const newestFirst = (rows: ChainMemo[]) => rows.sort((a, b) => b.time - a.time);

// Continue reading legacy WAX messages and published keys.
const FILTER = 'filter=eosio.token:transfer,cheeseburger:transfer';

/** Newest key the account published on chain (new or legacy prefix), if any. */
export async function lookupPublishedKey(account: string): Promise<string | null> {
  // Direct legacy publishes plus router payfee publishes; both must load so a newer key is never missed.
  const [direct, routed] = await Promise.all([
    hyperionTransfers(`account=${account}&${FILTER}&transfer.to=${KEY_PUBLISH_TO}&sort=desc&limit=100`),
    hyperionActions(`account=${account}&${PAYFEE_FILTER}&sort=desc&limit=100`).then(expandPayfeeActions),
  ]);
  return newestPublishedKey(account, newestFirst([...direct, ...routed]));
}

/** Time (ms) of the account's earliest valid key publication (direct or router), or null if none. */
export async function lookupFirstKeyTime(account: string): Promise<number | null> {
  const [direct, routed] = await Promise.all([
    hyperionTransfers(`account=${account}&${FILTER}&transfer.to=${KEY_PUBLISH_TO}&sort=asc&limit=100`),
    hyperionActions(`account=${account}&${PAYFEE_FILTER}&sort=asc&limit=100`).then(expandPayfeeActions),
  ]);
  let first: number | null = null;
  for (const r of [...direct, ...routed]) {
    const prefix = keyPrefixOf(r.memo);
    if (r.from !== account || !prefix || !Number.isFinite(r.time) || !validKey(r.memo.slice(prefix.length).trim(), 32)) continue;
    if (first == null || r.time < first) first = r.time;
  }
  return first;
}

/** Rows are newest first; the first valid key memo from the account wins, whichever prefix it uses. */
export function newestPublishedKey(account: string, rows: ChainMemo[]): string | null {
  for (const r of rows) {
    const prefix = keyPrefixOf(r.memo);
    if (r.from !== account || !prefix) continue;
    const k = r.memo.slice(prefix.length).trim();
    if (validKey(k, 32)) return k;
  }
  return null;
}

export const HISTORY_PAGE = 500;
export const MAX_HISTORY_PAGES = 4;

/**
 * Encrypted messages sent or received by the account (newest first, deduped).
 * `pages` > 1 reads further back by timestamp.
 */
export async function fetchMessages(account: string, pages = 1, requireComplete = false, pageSize = HISTORY_PAGE): Promise<ChainMemo[]> {
  const limit = Math.min(HISTORY_PAGE, Math.max(1, Math.floor(pageSize)));
  const scan = async (query: string, count: (q: string) => Promise<{ rows: ChainMemo[]; n: number; oldest: number }>) => {
    let rows: ChainMemo[] = [];
    let before: string | null = null;
    for (let p = 0; p < Math.min(Math.max(1, pages), MAX_HISTORY_PAGES); p++) {
      const page = await count(`${query}&sort=desc&limit=${limit}${before ? `&before=${encodeURIComponent(before)}` : ''}`);
      rows = rows.concat(page.rows);
      if (page.n < limit || !Number.isFinite(page.oldest)) break;
      before = new Date(page.oldest).toISOString();
    }
    return rows;
  };
  const transferPage = async (q: string) => { const r = await hyperionTransfers(q); return { rows: r, n: r.length, oldest: Math.min(...r.map(x => x.time).filter(Number.isFinite)) }; };
  // Paging counts raw actions (one per notified account) so the bound and cursor match Hyperion's.
  const sponsoredPage = async (q: string) => { const a = await hyperionActions(q); return { rows: expandSponsoredActions(a), n: a.length, oldest: Math.min(...a.map(actionTime).filter(Number.isFinite)) }; };
  const [transfers, sponsored] = await Promise.all([
    scan(`account=${account}&${FILTER}`, transferPage),
    scan(`account=${account}&filter=${CRYPT_ROUTER_ACCOUNT}:sendfree`, sponsoredPage),
  ]);
  const rows = (await resolveRouterRows(account, transfers, requireComplete)).concat(sponsored);
  const seen = new Set<string>();
  return rows.filter((r) => {
    if (!msgPrefixOf(r.memo) || (r.from !== account && r.to !== account)) return false;
    const id = `${r.txId}:${r.memo}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * Contract-stream reads name only `crypt.cheese`, the same request every CHEESECrypt user makes, so the
 * history server cannot tell which account this browser watches. Filtering happens here, on the device.
 * Rows use the same authentication as account reads: sendfree via expandSponsoredActions, sendmsg via
 * expandRouterActions (sender must have authorized the action); memo-only claims are never trusted.
 */
export const STREAM_FILTER = `filter=${CRYPT_ROUTER_ACCOUNT}:sendfree,${CRYPT_ROUTER_ACCOUNT}:sendmsg`;
export const STREAM_PAGE = 100;
export const STREAM_MAX_PAGES = 5;
/** Re-read this far behind the cursor: late-indexed actions are caught, duplicates are merged away. */
export const STREAM_OVERLAP_MS = 30_000;

/** Restart catch-up includes legacy direct transfers. Offset paging retains equal-timestamp actions.
 * Never advance the saved checkpoint on overflow or an unresolved router transaction. */
export async function fetchMessageDelta(account: string, cursor: number, fetchPage: (q: string) => Promise<any[]> = hyperionActions): Promise<StreamResult> {
  const started = Date.now();
  const after = encodeURIComponent(new Date(Math.max(0, cursor - STREAM_OVERLAP_MS)).toISOString());
  const scan = async (filter: string) => {
    const actions: any[] = [];
    for (let p = 0; p < STREAM_MAX_PAGES; p++) {
      const page = await fetchPage(`account=${account}&filter=${filter}&sort=asc&after=${after}&limit=${STREAM_PAGE}&skip=${p * STREAM_PAGE}`);
      actions.push(...page);
      if (page.length < STREAM_PAGE) return { actions, complete: true };
    }
    return { actions, complete: false };
  };
  const [direct, sponsored] = await Promise.all([scan('eosio.token:transfer,cheeseburger:transfer'), scan(`${CRYPT_ROUTER_ACCOUNT}:sendfree`)]);
  const transfers = direct.actions.map(a => ({ txId: a.trx_id, time: actionTime(a), from: a.act?.data?.from, to: a.act?.data?.to, memo: a.act?.data?.memo || '', quantity: a.act?.data?.quantity || '' }));
  const rows = (await resolveRouterRows(account, transfers, true)).concat(expandSponsoredActions(sponsored.actions))
    .filter(r => !!msgPrefixOf(r.memo) && (r.from === account || r.to === account));
  const complete = direct.complete && sponsored.complete;
  return { rows: mergeMemos([], rows), cursor: complete ? started : cursor, complete };
}

export function streamRows(account: string, actions: any[]): ChainMemo[] {
  const rows = expandSponsoredActions(actions);
  for (const a of actions) if (a?.act?.name === 'sendmsg' && typeof a.trx_id === 'string')
    rows.push(...expandRouterActions(a.trx_id, actionTime(a), [a]));
  return rows.filter(r => !!msgPrefixOf(r.memo) && (r.from === account || r.to === account));
}

/** `nulls` are the eosio.null copies (shared-key rooms, stealth private chats) seen in the same pages. */
export interface StreamResult { rows: ChainMemo[]; cursor: number; complete: boolean; nulls?: ChainMemo[] }

/** New crypt.cheese actions since `cursor` (ms). `complete` is false when the page cap was hit. */
export async function fetchContractStream(account: string, cursor: number, fetchPage: (q: string) => Promise<any[]> = hyperionActions): Promise<StreamResult> {
  const started = Date.now();
  const after = Math.max(0, cursor - STREAM_OVERLAP_MS);
  let newest = cursor;
  const rows: ChainMemo[] = [];
  // Same pages, no extra request: copies addressed to eosio.null are kept apart for the room and stealth readers.
  const nulls: ChainMemo[] = [];
  for (let p = 0; p < STREAM_MAX_PAGES; p++) {
    const page = await fetchPage(`account=${CRYPT_ROUTER_ACCOUNT}&${STREAM_FILTER}&sort=asc&after=${encodeURIComponent(new Date(after).toISOString())}&limit=${STREAM_PAGE}&skip=${p * STREAM_PAGE}`);
    rows.push(...streamRows(account, page));
    nulls.push(...roomStreamRows(page));
    if (page.some(a => !Number.isFinite(actionTime(a)))) throw new Error('History action has no valid timestamp');
    const times = page.map(actionTime).filter(Number.isFinite);
    if (times.length) newest = Math.max(newest, ...times);
    if (page.length < STREAM_PAGE) return { rows, cursor: Math.max(newest, started), complete: true, nulls };
  }
  return { rows, cursor: newest, complete: false, nulls };
}

/** Recent contract history (newest first) without naming the account; used by Maximum privacy. */
export async function fetchStreamHistory(account: string, pages = MAX_HISTORY_PAGES, fetchPage: (q: string) => Promise<any[]> = hyperionActions): Promise<ChainMemo[]> {
  const rows: ChainMemo[] = [];
  let before: string | null = null;
  for (let p = 0; p < Math.max(1, pages); p++) {
    const page = await fetchPage(`account=${CRYPT_ROUTER_ACCOUNT}&${STREAM_FILTER}&sort=desc&limit=${HISTORY_PAGE}${before ? `&before=${encodeURIComponent(before)}` : ''}`);
    rows.push(...streamRows(account, page));
    const oldest = Math.min(...page.map(actionTime).filter(Number.isFinite));
    if (page.length < HISTORY_PAGE || !Number.isFinite(oldest)) break;
    before = new Date(oldest).toISOString();
  }
  return mergeMemos([], rows);
}

/** Shared-key room copies (to eosio.null) from the account-blind crypt.cheese stream, authenticated like streamRows. */
export function roomStreamRows(actions: any[]): ChainMemo[] {
  const rows = expandSponsoredActions(actions);
  for (const a of actions) if (a?.act?.name === 'sendmsg' && typeof a.trx_id === 'string')
    rows.push(...expandRouterActions(a.trx_id, actionTime(a), [a]));
  return rows.filter(r => r.to === KEY_PUBLISH_TO && r.memo.startsWith(MSG_PREFIX_V2));
}

/**
 * Recent room-stream copies, newest first. The request names only crypt.cheese (the same read every
 * CHEESECrypt user makes), so the server cannot tell which rooms or account this browser follows.
 */
export async function fetchRoomStream(pages = MAX_HISTORY_PAGES, fetchPage: (q: string) => Promise<any[]> = hyperionActions): Promise<ChainMemo[]> {
  const rows: ChainMemo[] = [];
  let before: string | null = null;
  for (let p = 0; p < Math.max(1, pages); p++) {
    const page = await fetchPage(`account=${CRYPT_ROUTER_ACCOUNT}&${STREAM_FILTER}&sort=desc&limit=${HISTORY_PAGE}${before ? `&before=${encodeURIComponent(before)}` : ''}`);
    rows.push(...roomStreamRows(page));
    const oldest = Math.min(...page.map(actionTime).filter(Number.isFinite));
    if (page.length < HISTORY_PAGE || !Number.isFinite(oldest)) break;
    before = new Date(oldest).toISOString();
  }
  return mergeMemos([], rows);
}

/** Union by `txId:memo`, newest first; existing rows keep their identity. */
export function mergeMemos(prev: ChainMemo[], incoming: ChainMemo[]): ChainMemo[] {
  const valid = prev.filter(isChainMemo);
  const seen = new Set(valid.map(r => `${r.txId}:${r.memo}`));
  const add = incoming.filter(isChainMemo).filter(r => { const id = `${r.txId}:${r.memo}`; if (seen.has(id)) return false; seen.add(id); return true; });
  if (!add.length) return valid.length === prev.length ? prev : valid;
  return [...valid, ...add].sort((a, b) => b.time - a.time);
}

export const ROOM_SCAN_PAGES = 4;
/** Recent CHEESE transfers to eosio.null whose memo starts with `prefix` (bounded, newest first, deduped). */
export async function fetchRoomMemos(prefix: string, pages = ROOM_SCAN_PAGES): Promise<ChainMemo[]> {
  const scan = async (query: string, read: (q: string) => Promise<ChainMemo[]>) => {
    let rows: ChainMemo[] = [];
    let before: string | null = null;
    for (let p = 0; p < Math.max(1, pages); p++) {
      const page = await read(`${query}&sort=desc&limit=${HISTORY_PAGE}${before ? `&before=${encodeURIComponent(before)}` : ''}`);
      rows = rows.concat(page);
      if (page.length < HISTORY_PAGE) break;
      const oldest = Math.min(...page.map(r => r.time).filter(Number.isFinite));
      if (!Number.isFinite(oldest)) break;
      before = new Date(oldest).toISOString();
    }
    return rows;
  };
  const [direct, routed] = await Promise.all([
    scan(`account=${KEY_PUBLISH_TO}&filter=cheeseburger:transfer&transfer.to=${KEY_PUBLISH_TO}`, hyperionTransfers),
    // Payfee pages are counted in actions (one per fee), so the same page bound applies.
    scan(`account=${CRYPT_ROUTER_ACCOUNT}&${PAYFEE_FILTER}`, async q => expandPayfeeActions(await hyperionActions(q))),
  ]);
  const seen = new Set<string>();
  // Router-sent legs are attributed only through their payfee action, never to crypt.cheese itself.
  return newestFirst([...direct.filter(r => r.from !== CRYPT_ROUTER_ACCOUNT), ...routed]).filter(r => {
    if (r.to !== KEY_PUBLISH_TO || !r.memo.startsWith(prefix)) return false;
    const id = `${r.txId}:${r.from}:${r.memo}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
