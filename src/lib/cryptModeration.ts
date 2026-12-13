import { cryptStorage } from '@/lib/cryptStorage';
import type { ChainMemo } from '@/lib/cheeseCrypt';
import type { ConversationEntry } from '@/lib/cryptGroups';
import { MAX_INVITE_MEMBERS, eventFromMember, policySnapshotValid, roomPolicyValid, type Cg2Event, type InviteGroup } from '@/lib/cryptInviteGroups';
import { encodeReply, parseReply } from '@/lib/cryptReply';
import { editTarget } from '@/lib/cryptEdits';
import type { RoomPin } from '@/lib/cryptPins';

export interface RoomModeration {
  listed: boolean; protected: string[]; bans: Record<string, number>;
  mutes: Record<string, { from: number; until: number }[]>;
  /** Current owner-appointed admins (replayed in chain order, so authority is checked at each control's time). */
  admins: string[];
  /** `${author}:${editTarget}` → first valid collapse. */
  collapses: Record<string, { by: string; at: number }>;
}
/** Founder rosters travel in fixed-size room/policy controls, so grants stop at this total (owner included). */
export const MAX_FOUNDERS = MAX_INVITE_MEMBERS;
export type ModRole = 'owner' | 'admin' | 'member';
/** Owner: mute, ban (not founders), collapse anything, appoint admins. Admin: mute anyone but the owner;
 * collapse only post-public members' messages; never ban or appoint. Muted/removed admins act as members. */
export function roomRole(state: RoomModeration | undefined, g: InviteGroup, account: string, at: number): ModRole {
  if (account === g.creator) return 'owner';
  return state?.listed && state.admins.includes(account) && !restrictedAt(state, account, at) ? 'admin' : 'member';
}
export function canCollapseAuthor(state: RoomModeration | undefined, g: InviteGroup, mod: string, author: string, at: number) {
  const role = roomRole(state, g, mod, at);
  if (!state?.listed || !g.members.some(m => m.account === author)) return false;
  return role === 'owner' || (role === 'admin' && author !== g.creator && !state.protected.includes(author));
}
export function canMuteMember(state: RoomModeration | undefined, g: InviteGroup, mod: string, target: string, at: number) {
  const role = roomRole(state, g, mod, at);
  return target !== g.creator && target !== mod && g.members.some(m => m.account === target) && (role === 'owner' || (role === 'admin' && !!state?.listed));
}
export function canPinMessage(state: RoomModeration | undefined, g: InviteGroup, account: string, at: number) {
  return !restrictedAt(state, account, at) && roomRole(state, g, account, at) !== 'member';
}
/** Owner controls are authenticated pairwise copies. The first public roster is immutable across relistings.
 * A membership update carries the original policy to new members. Missing policy means no bans,
 * never an inferred unprotected roster. Controls use blockchain time, not device-time claims. */
export function deriveModeration(events: Cg2Event[], invites: Record<string, InviteGroup>, me: string, pins?: Record<string, RoomPin[]>): Record<string, RoomModeration> {
  const out: Record<string, RoomModeration> = {};
  const seen = new Set<string>();
  // Only a fresh explicit appointment may restore a role relinquished on departure.
  const relinquished = new Map<string, Set<string>>();
  const priority = (e: Cg2Event) => e.control.kind === 'policy' ? 0 : e.control.kind === 'room' ? 1 : 2;
  for (const e of [...events].sort((a, b) => a.time - b.time || a.txId.localeCompare(b.txId) || priority(a) - priority(b))) {
    const g = eventFromMember(e, invites, me);
    if (!g) continue;
    const c = e.control;
    if (c.kind === 'leave') {
      const gone = relinquished.get(g.id) ?? new Set<string>();
      gone.add(e.from);
      relinquished.set(g.id, gone);
      if (out[g.id]) out[g.id].admins = out[g.id].admins.filter(a => a !== e.from);
      continue;
    }
    if (c.kind !== 'room' && c.kind !== 'mute' && c.kind !== 'ban' && c.kind !== 'policy' && c.kind !== 'admin' && c.kind !== 'collapse' && c.kind !== 'founder' && c.kind !== 'pin') continue;
    // Only mutes and collapses may come from an admin; everything else is owner-only.
    if (e.from !== g.creator && c.kind !== 'mute' && c.kind !== 'collapse' && c.kind !== 'pin') continue;
    const fingerprint = `${g.id}:${e.txId}:${JSON.stringify(c)}`;
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    let state = out[g.id];
    if (c.kind === 'pin') {
      if (!pins || !canPinMessage(state, g, e.from, e.time) || c.messageTime > e.time || !g.members.some(m => m.account === c.member)) continue;
      const matching = pins[g.id]?.filter(p => p.author === c.member && p.target === c.target) ?? [];
      const previous = matching[matching.length - 1];
      if ((previous && (previous.on === c.on || previous.messageTime !== c.messageTime)) || (!c.on && !previous)) continue;
      (pins[g.id] ??= []).push({ id: g.id, author: c.member, target: c.target, messageTime: c.messageTime, on: c.on, by: e.from, at: e.time, txId: e.txId });
      continue;
    }
    if (c.kind === 'policy') {
      // Readmission refreshes current policy while preserving immutable founders and historical restrictions.
      const myInvites = events.filter(x => (x.control.kind === 'invite' || x.control.kind === 'admission') && x.control.invite.id === g.id && x.from === g.creator && x.to === e.to && (x.to === me || x.from === me));
      const readmission = events.some(x => x.txId === e.txId && x.to === me && x.from === g.creator && x.control.kind === 'readmit' && x.control.id === g.id && x.control.member === me && eventFromMember(x, invites, me));
      if (!myInvites.some(x => x.txId === e.txId) || !policySnapshotValid(c, g, e.time)) continue;
      if (state || myInvites.some(x => x.time < e.time)) {
        if (!readmission || (state && !roomPolicyValid({ kind: 'room', id: g.id, listed: true, protected: c.protected }, g, state.protected))) continue;
      }
      const gone = relinquished.get(g.id) ?? new Set<string>();
      for (const a of c.left) gone.add(a);
      relinquished.set(g.id, gone);
      const admins = c.admins.filter(a => !gone.has(a));
      if (state || myInvites.some(x => x.time < e.time)) {
        if (state) {
          for (const a of c.protected) if (!state.protected.includes(a) && state.bans[a] === undefined && !c.bans.includes(a)) state.protected.push(a);
          state.admins = admins;
          for (const a of c.bans) state.bans[a] ??= e.time;
          for (const [a, from, until] of c.mutes) if (!state.mutes[a]?.some(m => m.from === from && m.until === until)) state.mutes[a] = [...(state.mutes[a] ?? []), { from, until }];
          continue;
        }
      }
      state = { listed: true, protected: [...c.protected], bans: Object.fromEntries(c.bans.map(a => [a, e.time])), mutes: {}, admins, collapses: {} };
      for (const [a, from, until] of c.mutes) state.mutes[a] = [...(state.mutes[a] ?? []), { from, until }];
      out[g.id] = state;
      continue;
    }
    if (c.kind === 'room') {
      if (!c.protected.includes(g.creator) || c.protected.some(a => !g.members.some(m => m.account === a))) continue;
      // Without a verified newcomer bootstrap, never let a first policy strip my own immunity.
      if (!state && !c.protected.includes(me)) continue;
      if (state && !roomPolicyValid(c, g, state.protected)) continue;
      // Any pre-policy roster received on chain must be included, even if the creator tries omitting it.
      const before = events.filter(x => (x.control.kind === 'invite' || x.control.kind === 'admission') && x.control.invite.id === g.id && x.from === g.creator && x.time <= e.time && x.txId !== e.txId && eventInviteTrusted(x, g, me));
      if (!state && before.some(x => (x.control.kind === 'invite' || x.control.kind === 'admission') && x.control.invite.members.some(m => !c.protected.includes(m.account)))) continue;
      if (!state) { state = { listed: c.listed, protected: [...c.protected], bans: {}, mutes: {}, admins: [], collapses: {} }; out[g.id] = state; }
      else {
        state.listed = c.listed;
        for (const a of c.protected) if (!state.protected.includes(a) && state.bans[a] === undefined) state.protected.push(a);
      }
      continue;
    }
    if (!state?.listed || !g.members.some(m => m.account === c.member)) continue;
    if (c.kind === 'collapse') {
      if (!canCollapseAuthor(state, g, e.from, c.member, e.time)) continue;
      state.collapses[`${c.member}:${c.target}`] ??= { by: e.from, at: e.time };
      continue;
    }
    if (c.member === g.creator) continue;
    if (c.kind === 'founder') {
      if (state.bans[c.member] === undefined && !state.protected.includes(c.member) && state.protected.length < MAX_FOUNDERS) state.protected.push(c.member);
      continue;
    }
    if (c.kind === 'admin') {
      if (c.on && state.bans[c.member] === undefined) {
        relinquished.get(g.id)?.delete(c.member);
        if (!state.admins.includes(c.member)) state.admins.push(c.member);
      }
      if (!c.on) state.admins = state.admins.filter(a => a !== c.member);
      continue;
    }
    if (c.kind === 'ban') {
      if (!state.protected.includes(c.member)) { state.bans[c.member] = Math.min(state.bans[c.member] ?? Infinity, e.time); state.admins = state.admins.filter(a => a !== c.member); }
    } else {
      if (!canMuteMember(state, g, e.from, c.member, e.time)) continue;
      const intervals = state.mutes[c.member] ?? [];
      intervals.push({ from: e.time, until: e.time + c.minutes * 60_000 });
      state.mutes[c.member] = intervals;
    }
  }
  return out;
}
/** Founding members, owner included (admins can be founders too). A listed room without a received roster policy (e.g. listed before
 * policies existed) treats every current member as protected, matching the ban rules. Unlisted rooms show none. */
export function founderBadges(state: RoomModeration | undefined, g: InviteGroup, listed: boolean): string[] {
  const roster = state ? state.protected : listed ? g.members.map(m => m.account) : [];
  return roster.includes(g.creator) || !roster.length ? roster : [g.creator, ...roster];
}
export interface RoomReport { id: string; author: string; target: string; reporter: string; level: 'admin' | 'owner'; time: number; txId: string }
/** Reports addressed to me that my role lets me act on: owners read both levels, admins (at report time) read member reports.
 * Admin escalations count only when the sender was an admin when sending. Reports never change moderation state. */
export function collectReports(events: Cg2Event[], invites: Record<string, InviteGroup>, moderation: Record<string, RoomModeration>, me: string): RoomReport[] {
  const out = new Map<string, RoomReport>();
  for (const e of events) {
    const c = e.control;
    if (c.kind !== 'report' || e.to !== me || e.from === me) continue;
    const g = eventFromMember(e, invites, me);
    const state = moderation[c.id];
    if (!g || !state?.listed || c.member === g.creator || c.member === e.from || !g.members.some(m => m.account === c.member)) continue;
    if (restrictedAt(state, e.from, e.time)) continue;
    const senderRole = roomRole(state, g, e.from, e.time);
    if (c.level === 'owner' ? me !== g.creator || senderRole !== 'admin' : senderRole !== 'member' || (me !== g.creator && roomRole(state, g, me, e.time) !== 'admin')) continue;
    const k = `${c.id}:${e.from}:${c.member}:${c.target}`;
    if (!out.has(k)) out.set(k, { id: c.id, author: c.member, target: c.target, reporter: e.from, level: c.level, time: e.time, txId: e.txId });
  }
  return [...out.values()].sort((a, b) => a.time - b.time);
}
const reportStore = (account: string) => `cheesecrypt-report-views-${account}`;
export const reportKey = (r: Pick<RoomReport, 'id' | 'reporter' | 'author' | 'target'>) => `${r.id}:${r.reporter}:${r.author}:${r.target}`;
export function loadSeenReports(account: string): string[] {
  try { const raw: unknown = JSON.parse(cryptStorage.getItem(reportStore(account)) || '[]'); return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : []; } catch { return []; }
}
export function saveSeenReports(account: string, keys: string[]) {
  try { cryptStorage.setItem(reportStore(account), JSON.stringify(keys)); } catch { /* viewed-report receipts remain session-local */ }
}
export function restrictedAt(state: RoomModeration | undefined, member: string, at: number) {
  return !!state && ((state.bans[member] !== undefined && at >= state.bans[member]) || !!state.mutes[member]?.some(m => at >= m.from && at < m.until));
}
function eventInviteTrusted(e: Cg2Event, g: InviteGroup, me: string) {
  const partner = e.from === me ? e.to : e.from;
  return (e.from === me || e.to === me) && g.members.find(m => m.account === partner)?.publicKey === e.usedKey;
}
function restrictedSpan(state: RoomModeration | undefined, member: string, start: number, end: number) {
  return restrictedAt(state, member, start) || restrictedAt(state, member, end) || !!state?.mutes[member]?.some(m => start < m.until && end >= m.from);
}
export function mutedUntil(state: RoomModeration | undefined, member: string, now: number) {
  return Math.max(0, ...(state?.mutes[member] ?? []).filter(m => now >= m.from && now < m.until).map(m => m.until));
}
/** Filter before edits and again after them; stripped reply quotes cannot expose hidden originals. */
export function moderateMessages<T extends ConversationEntry>(entries: T[], states: Record<string, RoomModeration>): T[] {
  return entries.filter(m => !m.igroup || !restrictedSpan(states[m.igroup], m.from, m.time, m.time)).map(m => {
    const reply = parseReply(m.text);
    if (!m.igroup || !reply || !restrictedAt(states[m.igroup], reply.author, reply.time)) return m;
    return { ...m, text: encodeReply({ ...reply, quote: '' }, reply.body) };
  });
}
/** Collapses target the authenticated original (pre-edit) row, so compute them before applying edits. */
export function collapsedKeys(originals: ConversationEntry[], states: Record<string, RoomModeration>) {
  const out = new Map<string, { by: string; at: number }>();
  for (const m of originals) {
    const c = m.igroup ? states[m.igroup]?.collapses[`${m.from}:${editTarget(m)}`] : undefined;
    if (c && m.time <= c.at) out.set(m.key, c);
  }
  return out;
}
/** Marks collapsed rows and strips reply quotes of collapsed originals so a quote cannot reveal them. */
export function applyCollapses<T extends ConversationEntry>(entries: T[], collapsed: Map<string, { by: string; at: number }>): (T & { collapsed?: { by: string; at: number } })[] {
  const hidden = new Set(entries.filter(m => collapsed.has(m.key)).map(m => `${m.igroup}:${m.from}:${m.time}`));
  return entries.map(m => {
    const c = collapsed.get(m.key);
    const reply = parseReply(m.text);
    const text = m.igroup && reply && reply.quote && hidden.has(`${m.igroup}:${reply.author}:${reply.time}`) ? encodeReply({ ...reply, quote: '' }, reply.body) : m.text;
    return c ? { ...m, text, collapsed: c } : text === m.text ? m : { ...m, text };
  });
}
// Retain only encrypted moderation/invite controls already authenticated by the caller. History windows
// may move forward; mutes must not disappear when old transfers fall outside that window.
const store = (account: string) => `cheesecrypt-room-controls-${account}`;
export function loadModerationMemos(account: string): ChainMemo[] {
  try {
    const raw: unknown = JSON.parse(cryptStorage.getItem(store(account)) || '[]');
    return Array.isArray(raw) ? raw.filter((m): m is ChainMemo => !!m && typeof m === 'object' && typeof m.txId === 'string' && typeof m.memo === 'string' && typeof m.from === 'string' && typeof m.to === 'string' && typeof m.quantity === 'string' && Number.isFinite(m.time) && (m.from === account || m.to === account)) : [];
  } catch { return []; }
}
export function mergeModerationMemos(old: ChainMemo[], incoming: ChainMemo[]) {
  return [...new Map([...old, ...incoming].map(m => [`${m.txId}:${m.from}:${m.to}:${m.memo}`, m])).values()];
}
export function saveModerationMemos(account: string, memos: ChainMemo[]) {
  cryptStorage.setItem(store(account), JSON.stringify(memos));
}