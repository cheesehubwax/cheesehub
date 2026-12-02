import type { Cg2Event, InviteGroup } from '@/lib/cryptInviteGroups';
import type { EditedMessage } from '@/lib/cryptEdits';
import { deriveModeration, restrictedAt, type RoomModeration } from '@/lib/cryptModeration';
import { quoteOf } from '@/lib/cryptReply';
import type { ChainMemo } from '@/lib/cheeseCrypt';
import { cryptStorage } from '@/lib/cryptStorage';
import { isChainMemo } from '@/lib/cryptHistoryValidation';
import type { PrivacyMode } from '@/lib/cryptNetworkPrivacy';

export const PIN_HISTORY_MAX = 3000;
const historyKey = (account: string, mode: PrivacyMode) => `cheesecrypt-pin-history-${mode}-${account}`;
function ciphertextRows(rows: unknown, account: string): ChainMemo[] {
  if (!Array.isArray(rows)) return [];
  return rows.filter(isChainMemo).filter(r => (r.from === account || r.to === account || r.to === 'eosio.null') && r.memo.startsWith('CRYPT2:'))
    .map(({ txId, time, from, to, quantity, memo }) => ({ txId, time, from, to, quantity, memo }))
    .sort((a, b) => b.time - a.time).slice(0, PIN_HISTORY_MAX);
}
export function mergePinHistory(account: string, old: ChainMemo[], incoming: ChainMemo[]): ChainMemo[] {
  const rows = [...new Map([...old, ...incoming].map(r => [`${r.txId}:${r.memo}`, r])).values()];
  const next = ciphertextRows(rows, account);
  return JSON.stringify(next) === JSON.stringify(old) ? old : next;
}
/** Only already-decrypted target ciphertext is supplied by the caller; never store excerpts or keys. */
export function loadPinHistory(account: string, mode: PrivacyMode): ChainMemo[] {
  if (mode === 'maximum') return [];
  try { return ciphertextRows(JSON.parse(cryptStorage.getItem(historyKey(account, mode)) || '[]'), account); } catch { return []; }
}
export function savePinHistory(account: string, mode: PrivacyMode, rows: ChainMemo[]) {
  if (mode !== 'maximum') cryptStorage.setItem(historyKey(account, mode), JSON.stringify(ciphertextRows(rows, account)));
}

export interface RoomPin {
  id: string; author: string; target: string; messageTime: number;
  on: boolean; by: string; at: number; txId: string;
}
export interface RoomPinView {
  pin: RoomPin; message?: EditedMessage; snippet: string; hidden: boolean;
}
/** Reuse the moderation timeline: later appointments never authorize earlier pins. */
export function deriveRoomPins(events: Cg2Event[], invites: Record<string, InviteGroup>, me: string) {
  const pins: Record<string, RoomPin[]> = {};
  deriveModeration(events, invites, me, pins);
  return pins;
}
/** One entry per message, including unpinned messages; re-pinning moves it to the top. */
export function latestPins(events: RoomPin[]): RoomPin[] {
  const latest = new Map<string, RoomPin>();
  for (const pin of [...events].sort((a, b) => a.at - b.at || a.txId.localeCompare(b.txId))) latest.set(`${pin.author}:${pin.target}`, pin);
  return [...latest.values()].sort((a, b) => b.at - a.at || b.txId.localeCompare(a.txId));
}
/** Never trust an excerpt supplied by a control; resolve original identity, then display current edited content. */
export function resolvePin(pin: RoomPin, messages: EditedMessage[], targets: ReadonlyMap<string, string>, state: RoomModeration | undefined, moderator: boolean): RoomPinView {
  const matches = messages.filter(m => m.igroup === pin.id && m.from === pin.author && m.time === pin.messageTime && targets.get(m.key) === pin.target && !m.missing);
  const original = matches.length === 1 ? matches[0] : undefined;
  const hidden = restrictedAt(state, pin.author, pin.messageTime) || !!state?.collapses[`${pin.author}:${pin.target}`] && !moderator;
  const message = hidden ? undefined : original;
  return { pin, message, hidden, snippet: hidden ? 'Message hidden by moderation' : message ? quoteOf(message.text, !!message.voice) : 'Message not loaded' };
}