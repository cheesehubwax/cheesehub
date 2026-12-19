import { parseReply, repliesTo } from '@/lib/cryptReply';
import { parseNftMessage } from '@/lib/cryptNft';
import { splitYoutube } from '@/lib/cryptYoutube';
import { parseRain } from '@/lib/cryptRain';

export interface CryptMention { account: string; start: number; end: number }

/** Exact lowercase WAX identities, not email addresses, URLs or prefixes of longer names. */
export function parseMentions(text: string): CryptMention[] {
  const mentions: CryptMention[] = [];
  const tokens = /@([A-Za-z0-9_.-]+)/g;
  for (const match of text.matchAll(tokens)) {
    const start = match.index;
    const before = start > 0 ? text[start - 1] : '';
    if (before && /[\p{L}\p{N}_@/.:+\-]/u.test(before)) continue;
    const wordStart = text.slice(0, start).search(/\S*$/);
    if (/https?:\/\/|www\./i.test(text.slice(wordStart, start))) continue;
    const account = match[1].replace(/\.+$/, '');
    if (!/^[a-z1-5][a-z1-5.]{0,11}$/.test(account)) continue;
    if (/[\p{L}\p{N}_]/u.test(text[start + match[0].length] ?? '')) continue;
    mentions.push({ account, start, end: start + account.length + 1 });
  }
  return mentions;
}

/** Quotes and embedded media addresses are not summons; only the visible message body is. */
export function mentionsAccount(text: string | null | undefined, account: string): boolean {
  if (!text || !account) return false;
  const body = parseReply(text)?.body ?? text;
  return parseNftMessage(body).some(segment => segment.type === 'text' &&
    splitYoutube(segment.text).some(part => part.type === 'text' &&
      parseMentions(part.text).some(mention => mention.account === account)));
}

/** One receipt per message for replies, mentions and rain recipients; never parse display names. */
export const alertsAccount = (text: string | null | undefined, account: string): boolean =>
  repliesTo(text, account) || mentionsAccount(text, account)
  || !!parseRain(parseReply(text)?.body ?? text)?.recipients.some(r => r.account === account);

export interface MentionQuery { start: number; end: number; query: string }

/** The "@partial" being typed at the caret, under the same boundary rules as parseMentions (no emails, URLs or "@@"). */
export function mentionQuery(text: string, caret: number): MentionQuery | null {
  const before = text.slice(0, caret);
  const match = /@([A-Za-z0-9.]{0,12})$/.exec(before);
  if (!match) return null;
  const start = match.index;
  const prev = start > 0 ? text[start - 1] : '';
  if (prev && /[\p{L}\p{N}_@/.:+\-]/u.test(prev)) return null;
  const wordStart = before.slice(0, start).search(/\S*$/);
  if (/https?:\/\/|www\./i.test(before.slice(wordStart, start))) return null;
  const rest = /^[A-Za-z0-9_.-]*/.exec(text.slice(caret))?.[0].length ?? 0;
  return { start, end: caret + rest, query: match[1].toLowerCase() };
}

export interface MentionCandidate { account: string; name: string }

/** Account-prefix matches first, then name-word prefixes, then anything containing the query; roster order within each. */
export function rankMentionCandidates(query: string, candidates: MentionCandidate[], limit = 8): MentionCandidate[] {
  const q = query.toLowerCase();
  const score = (c: MentionCandidate) => {
    if (!q) return 0;
    const name = c.name.toLowerCase();
    if (c.account.startsWith(q)) return 0;
    if (name.split(/\s+/).some(word => word.startsWith(q))) return 1;
    if (c.account.includes(q) || name.includes(q)) return 2;
    return -1;
  };
  return candidates.map((c, i) => ({ c, i, s: score(c) })).filter(x => x.s >= 0)
    .sort((a, b) => a.s - b.s || a.i - b.i).slice(0, limit).map(x => x.c);
}

/** Replaces the partial with the exact account and leaves the caret after one following space. */
export function applyMention(text: string, at: MentionQuery, account: string): { text: string; caret: number } {
  const after = text.slice(at.end);
  const head = `${text.slice(0, at.start)}@${account}`;
  return { text: head + (after.startsWith(' ') ? '' : ' ') + after, caret: head.length + 1 };
}
