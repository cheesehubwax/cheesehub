import { Fragment } from 'react';
import { parseMentions } from '@/lib/cryptMentions';
import { cn } from '@/lib/utils';

/** Presentation only: parsing never fetches profiles or adds anything to the encrypted wire. */
export function CryptMentionText({ text, account }: { text: string; account: string }) {
  let end = 0;
  const parts = parseMentions(text).map(mention => {
    const before = text.slice(end, mention.start);
    end = mention.end;
    return <Fragment key={mention.start}>{before}<span className={cn('font-semibold text-reply',
      mention.account === account && 'rounded bg-reply/15 px-0.5 ring-1 ring-reply/30')}>{text.slice(mention.start, mention.end)}</span></Fragment>;
  });
  return <>{parts}{text.slice(end)}</>;
}