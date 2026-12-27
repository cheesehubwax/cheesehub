/**
 * Chain-footprint settings and helpers (device-local, never sent anywhere).
 *
 * Stealth delivery: a private chat's copies are addressed to eosio.null instead of the friend, exactly like
 * shared-key room copies, so the chain no longer names the recipient. The friend finds them by reading the
 * same account-blind crypt.cheese stream every user reads and trying only the keys of friends who sent a copy;
 * nothing is looked up per account. The sender stays visible (they sign the transaction), and so does the
 * time and the number of parts.
 *
 * Size padding (a per-chat choice; a shared-key room's owner may set the room default, which each member can
 * override): extra filler parts round a send up to a fixed size class, so the number of parts no longer
 * tracks the exact length. A filler is an ordinary encrypted part whose text is an unknown CG2 control, which
 * every decoder (current and earlier) already drops without showing it.
 */
import { cryptStorage } from '@/lib/cryptStorage';
import { bytesToText, decryptMemoBytesAny, KEY_PUBLISH_TO, MAX_PARTS, PART_BODY_BYTES, MSG_PREFIX_V2, type ChainMemo, type MessagingKey } from '@/lib/cheeseCrypt';
import { isChainMemo } from '@/lib/cryptHistoryValidation';
import { isBurnerNotice } from '@/lib/cryptBurner';

/** Where stealth copies are addressed: the same account shared-key room copies use. */
export const STEALTH_TO = KEY_PUBLISH_TO;

export type StealthChoice = 'on' | 'off';
export type PadChoice = 'on' | 'off';
/**
 * `stealth` holds `account|friend` keys. A missing key means "not chosen": off until that friend writes this way.
 * `pad` holds `account|friend` and `account|group:<room id>` keys. A missing key means "not chosen": off in a
 * private chat, and the owner's room default in a shared-key room.
 */
export interface FootprintSettings { stealth: Record<string, StealthChoice>; pad: Record<string, PadChoice> }
export const FOOTPRINT_EVENT = 'cheesecrypt-footprint-changed';
const FOOTPRINT_KEY = 'cheesecrypt-chain-footprint';
const MAX_CHATS = 2000;
export const DEFAULT_FOOTPRINT: FootprintSettings = { stealth: {}, pad: {} };
const PAD_CHAT = /^[a-z1-5.]{1,12}\|(?:[a-z1-5.]{1,12}|group:[a-f0-9]{16})$/;

export function normalizeFootprint(raw: unknown): FootprintSettings {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as { stealth?: unknown; pad?: unknown } : {};
  const stealth: Record<string, StealthChoice> = {};
  if (r.stealth && typeof r.stealth === 'object' && !Array.isArray(r.stealth)) {
    for (const [k, v] of Object.entries(r.stealth as Record<string, unknown>).slice(0, MAX_CHATS))
      if (/^[a-z1-5.]{1,12}\|[a-z1-5.]{1,12}$/.test(k) && (v === 'on' || v === 'off')) stealth[k] = v;
  }
  // The earlier all-chats switch (a boolean) is not carried over: padding is chosen per chat only.
  const pad: Record<string, PadChoice> = {};
  if (r.pad && typeof r.pad === 'object' && !Array.isArray(r.pad)) {
    for (const [k, v] of Object.entries(r.pad as Record<string, unknown>).slice(0, MAX_CHATS))
      if (PAD_CHAT.test(k) && (v === 'on' || v === 'off')) pad[k] = v;
  }
  return { stealth, pad };
}
export function loadFootprint(): FootprintSettings {
  try { const raw = cryptStorage.getItem(FOOTPRINT_KEY); return raw ? normalizeFootprint(JSON.parse(raw)) : { stealth: {}, pad: {} }; }
  catch { return { stealth: {}, pad: {} }; }
}
export function saveFootprint(s: FootprintSettings): FootprintSettings {
  const n = normalizeFootprint(s);
  try { cryptStorage.setItem(FOOTPRINT_KEY, JSON.stringify(n)); } catch { /* storage blocked */ }
  try { window.dispatchEvent(new Event(FOOTPRINT_EVENT)); } catch { /* no window */ }
  return n;
}
export const stealthChatKey = (account: string, friend: string) => `${account}|${friend}`;
export const isStealthChat = (s: FootprintSettings, account: string, friend: string) => s.stealth[stealthChatKey(account, friend)] === 'on';
export const setChatStealth = (s: FootprintSettings, account: string, friend: string, on: boolean): FootprintSettings =>
  ({ ...s, stealth: { ...s.stealth, [stealthChatKey(account, friend)]: on ? 'on' : 'off' } });
/** Friends whose chat with this account is set to stealth delivery. */
export const stealthFriends = (s: FootprintSettings, account: string): string[] =>
  Object.entries(s.stealth).flatMap(([k, v]) => v === 'on' && k.startsWith(`${account}|`) ? [k.slice(account.length + 1)] : []);
/**
 * A friend who writes with stealth delivery gets stealth replies, unless this device already chose for that
 * chat (an explicit "off" is kept). Returns the same object when nothing changes.
 */
export function adoptStealth(s: FootprintSettings, account: string, friends: readonly string[]): FootprintSettings {
  const fresh = friends.filter(f => s.stealth[stealthChatKey(account, f)] === undefined);
  if (!fresh.length) return s;
  const stealth = { ...s.stealth };
  for (const f of fresh) stealth[stealthChatKey(account, f)] = 'on';
  return { ...s, stealth };
}

/** This device's own padding choice for one chat (`chat` is the friend's account or `group:<room id>`). */
export const padChoice = (s: FootprintSettings, account: string, chat: string): PadChoice | undefined => s.pad[`${account}|${chat}`];
export const setChatPad = (s: FootprintSettings, account: string, chat: string, on: boolean): FootprintSettings =>
  ({ ...s, pad: { ...s.pad, [`${account}|${chat}`]: on ? 'on' : 'off' } });
/**
 * Whether padding applies in a chat: this device's own choice always wins; without one, a shared-key room
 * follows its owner's default (`byRoom`) and every other chat stays unpadded.
 */
export function chatPadding(s: FootprintSettings, account: string, chat: string, roomDefault = false): { on: boolean; byRoom: boolean } {
  const own = padChoice(s, account, chat);
  return own ? { on: own === 'on', byRoom: false } : { on: roomDefault, byRoom: roomDefault };
}

/** Size classes for text sends, in parts. */
export const MAX_PADDED_PARTS = 10;
export const PAD_BUCKETS = [1, 2, 4, 8, MAX_PADDED_PARTS] as const;
export const PAD_LIMIT_WARNING = 'Delete some text to fit within the 10-part padded message limit.';
/** Preserve wrapper overhead from the conversation's size estimate. Count real UTF-8 parts, not characters. */
/** Shown instead when padding is on only because the room's owner made it the default. */
export const PAD_ROOM_DEFAULT_WARNING = `${PAD_LIMIT_WARNING} Message padding is on by default in this room. You can switch it off for yourself in this room's ⋯ menu → Privacy.`;
export const padLimitWarning = (byRoom: boolean) => byRoom ? PAD_ROOM_DEFAULT_WARNING : PAD_LIMIT_WARNING;
export function paddedMessageSize(size: { bytes: number; parts: number; maxBytes: number }, padded: boolean, byRoom = false) {
  const maxParts = padded ? MAX_PADDED_PARTS : MAX_PARTS;
  const maxBytes = size.maxBytes - (MAX_PARTS - maxParts) * PART_BODY_BYTES;
  const tooLong = size.bytes > maxBytes || size.parts > maxParts;
  return { ...size, maxBytes, maxParts, tooLong, padded, warning: padded ? padLimitWarning(byRoom) : '', fillerParts: padded && !tooLong ? padCount(size.parts || 1) : 0 };
}
/** Sender-side check before encrypting; never silently send an oversized message without its requested padding. */
export function assertPaddedParts(parts: number, padded: boolean, byRoom = false) {
  if (padded && parts > MAX_PADDED_PARTS) throw new Error(padLimitWarning(byRoom));
}
/** Smallest size class that holds `parts`; a send already above every class is left as it is. */
export function padTarget(parts: number): number {
  if (!Number.isInteger(parts) || parts < 1) return parts;
  return PAD_BUCKETS.find(b => b >= parts) ?? parts;
}
/** Filler parts that round `parts` up to its size class. */
export const padCount = (parts: number): number => Math.max(0, padTarget(parts) - parts);
/**
 * Filler plaintext: CG2-prefixed with a kind no decoder knows and no room id, so parseCg2 rejects it and the
 * conversation and room-stream decoders drop it silently. The prefix is spelled out here (it equals
 * CG2_PREFIX in cryptInviteGroups, pinned by a test) so the message builders can use it without
 * depending on room code.
 */
export const PAD_TEXT = '\u0002CG2:pad:{}';
/** `count` filler memos, each sealed by the same function that seals the real parts. */
export const padMemos = (count: number, seal: (text: string) => string): string[] =>
  Array.from({ length: Math.max(0, count) }, () => seal(PAD_TEXT));

/** A friend's ephemeral-chat handshake notice found among eosio.null copies, as the direct row it stands for. */
export interface StealthNotice { from: string; to: string; time: number; txId: string; text: string; missing: 0; usedKey: string }
export interface StealthResolved {
  /** Stealth copies that belong to my private chats, rewritten as ordinary direct rows (me ↔ friend). */
  rows: ChainMemo[];
  /** Friends who sent me at least one stealth copy. */
  incoming: string[];
  /** Ephemeral-chat handshake notices to or from friends: never chat rows, and never a reason to switch a chat to stealth. */
  notices: StealthNotice[];
}
/** Remembered outcome per copy: '' (not mine), a friend's account (a chat row), or a handshake notice. */
export type StealthHit = string | { friend: string; text: string; usedKey: string };
export type StealthCache = Map<string, StealthHit>;
const rowId = (r: ChainMemo) => `${r.txId}:${r.from}:${r.memo}`;

/**
 * Finds my private-chat copies among eosio.null copies. An incoming copy counts only when it comes from a
 * friend (the account that authorised it on chain) and opens with that friend's current or earlier key; my
 * own copy is matched to the one friend whose key opens it. Room copies, other people's chats and ephemeral
 * chat text open with none of these and are skipped. `cache` remembers the outcome per copy and must be
 * replaced whenever the key ring, the friends list or their earlier keys change.
 */
export function resolveStealthRows(rows: readonly ChainMemo[], key: MessagingKey, contacts: Record<string, string>,
  previous: Record<string, string[]> = {}, cache: StealthCache = new Map()): StealthResolved {
  const friends = Object.keys(contacts).filter(f => f !== key.account && contacts[f]);
  const open = (memo: string, friend: string): StealthHit => {
    for (const pub of [contacts[friend], ...(previous[friend] ?? [])]) {
      const bytes = pub ? decryptMemoBytesAny(memo, pub, key) : null;
      if (!bytes) continue;
      const text = bytes[0] === 2 ? bytesToText(bytes) : null;
      return text !== null && isBurnerNotice(text) ? { friend, text, usedKey: pub } : friend;
    }
    return '';
  };
  const out: ChainMemo[] = [];
  const notices: StealthNotice[] = [];
  const incoming = new Set<string>();
  const seen = new Set<string>();
  for (const r of rows) {
    if (!isChainMemo(r) || r.to !== STEALTH_TO || !r.memo.startsWith(MSG_PREFIX_V2)) continue;
    const id = rowId(r);
    if (seen.has(id)) continue;
    seen.add(id);
    let hit = cache.get(id);
    if (hit === undefined) {
      hit = '';
      if (r.from === key.account) { for (const f of friends) { hit = open(r.memo, f); if (hit) break; } }
      else if (contacts[r.from]) hit = open(r.memo, r.from);
      cache.set(id, hit);
    }
    if (!hit) continue;
    const mine = r.from === key.account;
    if (typeof hit !== 'string') notices.push({ from: r.from, to: mine ? hit.friend : key.account, time: r.time, txId: r.txId, text: hit.text, missing: 0, usedKey: hit.usedKey });
    else if (mine) out.push({ ...r, to: hit });
    else { out.push({ ...r, to: key.account }); incoming.add(r.from); }
  }
  return { rows: out, incoming: [...incoming].sort(), notices };
}
