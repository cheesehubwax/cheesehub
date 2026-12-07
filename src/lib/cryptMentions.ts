import { parseReply, repliesTo } from '@/lib/cryptReply';
import { parseNftMessage } from '@/lib/cryptNft';
import { splitYoutube } from '@/lib/cryptYoutube';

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

/** One receipt per message even when both a quote-reply and repeated mentions target the reader. */
export const alertsAccount = (text: string | null | undefined, account: string): boolean =>
  repliesTo(text, account) || mentionsAccount(text, account);