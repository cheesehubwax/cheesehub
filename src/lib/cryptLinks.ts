// Web links in decrypted chat text and the "leaving CHEESECrypt" check. Pure: nothing here
// fetches, previews or resolves an address; a link only ever opens after the reader clicks it.

export type LinkSegment = { type: 'text'; text: string } | { type: 'link'; text: string; href: string };
export interface LinkSpan { start: number; end: number; href: string }

// Exact hosts only: neither arbitrary subdomains nor lookalike suffixes inherit approval.
const CHAT_LINK_HOSTS = new Set([
  'alcor.exchange', 'www.alcor.exchange', 'explorer.alcor.exchange',
  'atomichub.io', 'www.atomichub.io', 'wax.atomichub.io',
  'wax.io', 'www.wax.io',
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com',
  'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be',
]);

/** Clickability policy, not a content/legality verdict. Never contacts the destination. */
export function isAllowedChatLink(href: string): boolean {
  try {
    const url = new URL(href);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
      && CHAT_LINK_HOSTS.has(url.hostname);
  } catch { return false; }
}

/** Include malformed web URLs and non-web link forms, which remain inert text. */
export function hasUnverifiedChatLinks(text: string): boolean {
  for (const match of text.matchAll(CANDIDATE)) {
    if (!isAllowedChatLink(trimTrailing(match[0]))) return true;
  }
  const remainder = text.replace(CANDIDATE, '');
  return /(?:\b(?:www\.|[a-z0-9-]+\.onion\b)|\b(?:magnet:|ipfs:\/\/|ftp:\/\/))/i.test(remainder);
}

// Stops at whitespace, quotes, angle brackets, control characters and invisible/direction-changing characters.
const CANDIDATE = /https?:\/\/[^\s<>"'`\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/gi;
const CLOSERS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

/** Sentence punctuation and unmatched closing brackets after an address are not part of it. */
function trimTrailing(raw: string): string {
  let out = raw;
  for (;;) {
    const last = out[out.length - 1];
    if (!last) return out;
    if (/[.,;:!?…*_~|]/.test(last)) { out = out.slice(0, -1); continue; }
    const opener = CLOSERS[last];
    if (opener && out.split(last).length > out.split(opener).length) { out = out.slice(0, -1); continue; }
    return out;
  }
}

/** http(s) addresses with a real host and no embedded sign-in name; anything else stays plain text. */
export function findLinks(text: string): LinkSpan[] {
  const spans: LinkSpan[] = [];
  for (const match of text.matchAll(CANDIDATE)) {
    const start = match.index ?? 0;
    if (start > 0 && /[\p{L}\p{N}_]/u.test(text[start - 1])) continue;
    const raw = trimTrailing(match[0]);
    let url: URL;
    try { url = new URL(raw); } catch { continue; }
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname || url.username || url.password) continue;
    spans.push({ start, end: start + raw.length, href: url.href });
  }
  return spans;
}

export function splitLinks(text: string): LinkSegment[] {
  const out: LinkSegment[] = [];
  let at = 0;
  for (const span of findLinks(text)) {
    if (span.start > at) out.push({ type: 'text', text: text.slice(at, span.start) });
    out.push({ type: 'link', text: text.slice(span.start, span.end), href: span.href });
    at = span.end;
  }
  if (at < text.length) out.push({ type: 'text', text: text.slice(at) });
  return out;
}

export interface ExternalTarget {
  url: string;
  /** The host the browser will really contact, in its plain-letter (punycode) form. */
  host: string;
  /** Not encrypted in transit. */
  insecure: boolean;
  /** The name is written with non-English letters that can imitate another site. */
  lookalike: boolean;
}

/** A web address on another site, or null for this site, non-web schemes and unreadable addresses. */
export function externalTarget(href: string | null | undefined, origin: string): ExternalTarget | null {
  if (!href) return null;
  let url: URL;
  try { url = new URL(href, origin); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.origin === origin) return null;
  return { url: url.href, host: url.host, insecure: url.protocol === 'http:', lookalike: /(^|\.)xn--/i.test(url.hostname) };
}

export type NetworkExposure = 'direct' | 'backup' | 'server' | 'helper';
const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/;

/**
 * Who sees this device's internet address for CHEESECrypt's own requests, from saved settings alone
 * (no network check): only an exclusive helper on this computer avoids direct connections, and even
 * that cannot prove Tor itself is connected.
 */
export function networkExposure(custom: string | null, only: boolean): NetworkExposure {
  if (!custom) return 'direct';
  if (!only) return 'backup';
  return LOOPBACK.test(custom) ? 'helper' : 'server';
}
