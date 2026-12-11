/**
 * Quantum Shield for public rooms (experimental, not independently reviewed).
 *
 * A room whose owner requires Quantum Shield sends text once, under the shared room key (cryptRoomKey.ts).
 * That key reaches each member only inside a memo sealed with the hybrid ML-KEM-768 + Curve25519 session key
 * the member and the owner agreed in the existing one-time handshake (cryptPqcHandshake.ts, unchanged wire
 * format). A join request carries the applicant's offer; the owner's admission carries the accept.
 *
 * Only room text and reactions are covered. Rosters, moderation notices, names and voice notes keep the
 * ordinary pairwise encryption. Pure functions except the small per-account device store at the end.
 */
import {
  assembleMessages, buildSendMessageActions, bytesToText, decryptMemoBytesAny, encryptShieldedMemo, partCount, senderKey, shieldedOnlyText,
  type ChainMemo, type DecodedMemo, type MessagingKey,
} from '@/lib/cheeseCrypt';
import { parseCg2, type Cg2Event } from '@/lib/cryptInviteGroups';
import { isPqcNotice, type PqcEntry } from '@/lib/cryptPqcHandshake';
import type { MaskedKey } from '@/lib/cryptMaskedKey';
import { cryptStorage } from '@/lib/cryptStorage';

/** One owner↔member link: the other account and the exact key pair both sides are pinned to. */
export interface ShieldPair { peer: string; theirPub: string; myPub: string }
export const shieldPairId = (p: ShieldPair) => `${p.peer}|${p.theirPub}|${p.myPub}`;

/** Handshake notices always span many parts; shorter sends are never decrypted here. */
export const SHIELD_MIN_PARTS = 5;

/**
 * Complete Quantum Shield handshake notices exchanged with one account, read with one of its keys.
 * Nothing else comes out: ordinary text, room controls and voice parts opened along the way are dropped,
 * so a self-introduced join key can never surface a message.
 */
export function decodePqNotices(memos: readonly ChainMemo[], key: MessagingKey, peer: string, theirPub: string): PqcEntry[] {
  const me = key.account;
  if (!peer || peer === me || !theirPub) return [];
  const sends = new Map<string, ChainMemo[]>();
  for (const m of memos) {
    if (!((m.from === me && m.to === peer) || (m.from === peer && m.to === me))) continue;
    const id = `${m.txId}:${m.from}`;
    const list = sends.get(id);
    if (list) list.push(m); else sends.set(id, [m]);
  }
  const decoded: DecodedMemo[] = [];
  for (const list of sends.values()) {
    if (list.length < SHIELD_MIN_PARTS) continue;
    for (const m of list) {
      const bytes = decryptMemoBytesAny(m.memo, theirPub, key);
      if (!bytes || bytes[0] === 3) continue;
      const text = bytesToText(bytes);
      if (text !== null) decoded.push({ ...m, text });
    }
  }
  return assembleMessages(decoded).filter(m => m.missing === 0 && isPqcNotice(m.text))
    .map(m => ({ from: m.from, to: m.to, time: m.time, txId: m.txId, text: m.text, missing: 0 }));
}

/**
 * Keys of the `roomkey` events whose own memo opens only under a Quantum Shield session key and holds exactly
 * that control. A copy the classical box can open is never counted, whoever sent it.
 */
export function shieldedRoomKeyEvents(events: readonly Cg2Event[], memos: readonly ChainMemo[], key: MessagingKey): Set<string> {
  const out = new Set<string>();
  const wanted = events.filter(e => e.control.kind === 'roomkey');
  if (!wanted.length) return out;
  const txs = new Set(wanted.map(e => e.txId));
  const byTx = new Map<string, ChainMemo[]>();
  for (const m of memos) {
    if (!txs.has(m.txId)) continue;
    const list = byTx.get(m.txId);
    if (list) list.push(m); else byTx.set(m.txId, [m]);
  }
  for (const e of wanted) {
    if (e.control.kind !== 'roomkey') continue;
    for (const m of byTx.get(e.txId) ?? []) {
      if (m.from !== e.from || m.to !== e.to) continue;
      const c = parseCg2(shieldedOnlyText(m.memo, e.usedKey, key));
      if (c?.kind === 'roomkey' && c.id === e.control.id && c.epoch === e.control.epoch && c.key === e.control.key) { out.add(e.key); break; }
    }
  }
  return out;
}

/**
 * One transaction: a single-part control sealed for every recipient under that recipient's Quantum Shield key.
 * Throws when any recipient has no shield key, so a copy can never silently fall back to ordinary encryption.
 * Fees match buildCg2Actions: the platform fee once, on the first recipient's copy.
 */
export function buildShieldedCg2Actions(ringKey: MessagingKey, recipients: string[], keys: Record<string, string>, payload: string, auth: unknown[], keyFor: (account: string) => MaskedKey | null, includeFee = true) {
  const key = senderKey(ringKey, keys[ringKey.account]);
  if (!recipients.length) throw new Error('Nobody to send to yet.');
  if (new Set(recipients).size !== recipients.length || recipients.includes(key.account)) throw new Error('Invalid recipients.');
  if (partCount(payload) !== 1) throw new Error('Too long for a shielded control.');
  return recipients.flatMap((to, i) => {
    const k = keyFor(to);
    if (!k) throw new Error(`${to} has no Quantum Shield link yet.`);
    return buildSendMessageActions(key.account, to, [encryptShieldedMemo(payload, k)], auth, false, includeFee && i === 0);
  });
}

// ---- per-account device memory of which rooms require Quantum Shield ----
// Remembered from the owner's own listing so a failed listing read never drops a room back to ordinary sending.
export interface QuantumRoomFlag { on: boolean; at: number }
const ID = /^[a-f0-9]{16}$/;
const store = (account: string) => `cheesecrypt-quantum-rooms-${account}`;
export function loadQuantumRooms(account: string): Record<string, QuantumRoomFlag> {
  const out: Record<string, QuantumRoomFlag> = {};
  try {
    const raw: unknown = JSON.parse(cryptStorage.getItem(store(account)) || '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
      const o = v as Partial<QuantumRoomFlag> | null;
      if (ID.test(id) && o && typeof o.on === 'boolean' && typeof o.at === 'number' && Number.isFinite(o.at) && o.at >= 0) out[id] = { on: o.on, at: o.at };
    }
  } catch { /* unreadable store: nothing remembered */ }
  return out;
}
/** Newest record wins; returns the same object when nothing changed. */
export function mergeQuantumRooms(current: Record<string, QuantumRoomFlag>, updates: readonly { id: string; on: boolean; at: number }[]): Record<string, QuantumRoomFlag> {
  let next = current;
  for (const u of updates) {
    if (!ID.test(u.id) || !Number.isFinite(u.at) || u.at < 0) continue;
    const held = next[u.id];
    if (held && held.at >= u.at) continue;
    next = { ...next, [u.id]: { on: u.on, at: u.at } };
  }
  return next;
}
export function saveQuantumRooms(account: string, rooms: Record<string, QuantumRoomFlag>) {
  cryptStorage.setItem(store(account), JSON.stringify(rooms));
}
