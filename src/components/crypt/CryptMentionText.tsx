import { Fragment, type ReactNode } from 'react';
import { parseMentions } from '@/lib/cryptMentions';
import { findLinks, isAllowedChatLink } from '@/lib/cryptLinks';
import { cn } from '@/lib/utils';

/**
 * Presentation only: parsing never fetches profiles or adds anything to the encrypted wire.
 * Web addresses become links that load nothing by themselves; on /crypt the link shield warns before one opens.
 */
export function CryptMentionText({ text, account }: { text: string; account: string }) {
  const links = findLinks(text);
  const marks = [
    ...links.map(link => ({ start: link.start, end: link.end, href: link.href, account: '' })),
    ...parseMentions(text).filter(mention => !links.some(link => mention.start < link.end && mention.end > link.start))
      .map(mention => ({ start: mention.start, end: mention.end, href: '', account: mention.account })),
  ].sort((a, b) => a.start - b.start);
  let end = 0;
  const parts: ReactNode[] = marks.map(mark => {
    const before = text.slice(end, mark.start);
    end = mark.end;
    const shown = text.slice(mark.start, mark.end);
    return <Fragment key={mark.start}>{before}{mark.href && isAllowedChatLink(mark.href)
      ? <a href={mark.href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer"
          className="break-all font-semibold text-cheese underline underline-offset-2 hover:text-cheese/80">{shown}</a>
      : mark.href ? <span className="break-all">{shown}</span> : <span className={cn('font-semibold text-reply',
          mark.account === account && 'rounded bg-reply/15 px-0.5 ring-1 ring-reply/30')}>{shown}</span>}</Fragment>;
  });
  return <>{parts}{text.slice(end)}</>;
}
