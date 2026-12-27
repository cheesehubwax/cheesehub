import { explorerTx } from '@/lib/explorer';
import { useRef, useState } from 'react';
import { copyChatText, selectedChatText } from '@/lib/cryptClipboard';
import { toast } from '@/hooks/use-toast';
import { useQuery } from '@tanstack/react-query';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from '@/components/ui/context-menu';
import { MUTE_MINUTES, type MuteMinutes } from '@/lib/cryptInviteGroups';

const MUTE_LABELS: Record<MuteMinutes, string> = { 15: '15 minutes', 60: '1 hour', 360: '6 hours', 1440: '24 hours' };
import { parseReply, type ReplyRef } from '@/lib/cryptReply';
import { CryptMentionText } from '@/components/crypt/CryptMentionText';
import { CryptUnverifiedLinkNotice } from '@/components/crypt/CryptUnverifiedLinkNotice';
import { CryptNftCard } from '@/components/crypt/CryptNftCard';
import { CryptYoutubeEmbed } from '@/components/crypt/CryptYoutubeEmbed';
import { CryptMessageTranslation } from '@/components/crypt/CryptMessageTranslation';
import { splitYoutube } from '@/lib/cryptYoutube';
import { fetchCryptAsset } from '@/lib/cryptMediaProxy';
import { useClickMedia } from '@/lib/cryptMediaConsent';
import { parseNftMessage } from '@/lib/cryptNft';
import type { CryptAvatar } from '@/lib/cryptAvatar';
import { PixelAvatar } from '@/components/crypt/PixelAvatar';
import { CryptTrustBadge } from '@/components/crypt/CryptTrustBadge';
import { parseRain } from '@/lib/cryptRain';
import { CryptRainCard } from '@/components/crypt/CryptRainCard';
import { parseTip } from '@/lib/cryptTips';
import { CryptTipCard } from '@/components/crypt/CryptTipCard';
import { groupMessageCost, type ConversationEntry, type CryptGroup } from '@/lib/cryptGroups';
import { messageCost } from '@/lib/cheeseCrypt';
import type { EditedMessage } from '@/lib/cryptEdits';
import { REACTION_EMOJIS, isReaction, type ReactionEmoji, type ReactionPill } from '@/lib/cryptReactions';

/** Room role badge: icon centred above a tiny label. */
function RoleChip({ icon, label, title }: { icon: string; label: string; title: string }) {
  return <span title={title} aria-label={title} className="inline-flex flex-col items-center px-0.5 leading-none text-cheese">
    <span aria-hidden className="text-[11px] leading-none">{icon}</span>
    <span aria-hidden className="mt-px text-[7px] font-semibold uppercase tracking-wide leading-none">{label}</span>
  </span>;
}

/** Pure sound-effect-NFT posts render without the bubble box — sender header, playback and timestamp stay. */
export function ChatMessageItem({ m, account, keyAvatar, avatars, contacts, active, activeGroup, nameFor, openedAt, onReply, onOpenQuote, highlighted, reactionHighlighted, reactions, onReact, searchHit, editable, onEdit, onCollapse, canReveal, revealed, onReveal, badges, onMute, ban, founderGrant, adminToggle, report, reportHighlighted, friend, delivery, trust, onOpenProfile, pin, pinHighlighted }: {
  m: EditedMessage; account: string; keyAvatar?: CryptAvatar; avatars: Record<string, CryptAvatar>;
  contacts: Record<string, string>; active: string; activeGroup: CryptGroup | null;
  nameFor: (id: string) => string; openedAt: { current: number };
  onReply: (m: ConversationEntry) => void; onOpenQuote: (ref: ReplyRef) => void;
  highlighted: boolean;
  /** Landed on via the 🧀 reaction alert button (separate from reply highlights). */
  reactionHighlighted?: boolean;
  reactions?: ReactionPill[]; onReact?: (emoji: ReactionEmoji) => void;
  /** In-chat search: 'current' is the selected match, 'match' any other hit. */
  searchHit?: 'current' | 'match';
  editable?: boolean; onEdit?: (m: ConversationEntry) => void;
  pin?: { on: boolean; onToggle: () => void }; pinHighlighted?: boolean;
  /** Public-room moderation: collapse action (when allowed) and moderator-only reveal of collapsed rows. */
  onCollapse?: () => void; canReveal?: boolean; revealed?: boolean; onReveal?: () => void;
  /** Room role badges shown right of the sender's name: owner, admin, founder. */
  badges?: { owner?: boolean; admin?: boolean; founder?: boolean };
  /** Public-room moderation of the author, shown only when allowed (mute: owner/admin; ban and admin: owner). */
  onMute?: (minutes: MuteMinutes) => void;
  ban?: { disabled: boolean; onBan: () => void };
  adminToggle?: { isAdmin: boolean; onToggle: () => void };
  founderGrant?: { onGrant: () => void };
  /** Members report to admins; admins report to the owner for a possible ban. */
  report?: { toOwner: boolean; onReport: () => void };
  reportHighlighted?: boolean;
  /** Friend shortcut for another member's message: add (or show a sent request) when not a friend, remove when a friend. */
  friend?: { isFriend: boolean; onAdd?: () => void; onRemove?: () => void; pendingLabel?: string };
  /** My own messages: ✔ in a block, ✔✔ irreversible. */
  delivery?: 'sent' | 'permanent';
  /** Group/room chats: show the author's strength badge beside their name. */
  trust?: boolean;
  /** Opens the author's public profile from their name or picture. */
  onOpenProfile?: (account: string) => void;
}) {
  const selectedText = useRef('');
  const clickMedia = useClickMedia();
  const [canCopy, setCanCopy] = useState(false);
  const hidden = !!m.collapsed && !revealed;
  const reply = parseReply(m.text);
  const body = reply ? reply.body : m.text;
  const tip = parseTip(body);
  const rain = parseRain(body);
  const segments = body != null && !tip && !rain ? parseNftMessage(body) : null;
  const soloAssetId = segments && segments.length === 1 && segments[0].type === 'nft' ? segments[0].assetId : null;
  const translationText = body != null && !tip && !rain && segments?.every(segment => segment.type === 'text') && /[\p{L}]/u.test(body) ? body : null;
  const { data } = useQuery({
    queryKey: ['crypt-nft', soloAssetId], queryFn: () => { if (!soloAssetId) throw new Error('Missing asset'); return fetchCryptAsset(soloAssetId); },
    enabled: !!soloAssetId && !clickMedia && !hidden, staleTime: 3600_000,
  });
  const bare = !!soloAssetId && !!data?.isSfx;
  const canReply = m.text != null && !hidden;
  // Reaction control lines are never chat bubbles, even if one slips past upstream filtering.
  if (isReaction(m.text)) return null;
  return (
    <ContextMenu>
    <ContextMenuTrigger asChild disabled={!canReply && !onCollapse && !onMute && !ban && !adminToggle && !report && !friend && !pin}>
    <li onContextMenu={e => { selectedText.current = hidden ? '' : selectedChatText(e.currentTarget); setCanCopy(!!selectedText.current && !!navigator.clipboard?.writeText); }} data-reply-key={m.key} data-reply-highlighted={highlighted || undefined} data-report-highlighted={reportHighlighted || undefined} className={cn('w-fit max-w-[80%] min-w-0 text-sm',
      bare ? (m.from === account ? 'ml-auto py-1' : 'py-1') : m.from === account
        ? 'ml-auto rounded-lg px-3 py-2 bg-cheese/20 border border-cheese/30' : 'rounded-lg px-3 py-2 bg-muted',
      searchHit === 'match' && 'ring-1 ring-cheese/50', searchHit === 'current' && 'ring-2 ring-cheese bg-cheese/10',
      m.burner && 'border border-dashed border-cheese/70',
      highlighted && 'ring-2 ring-reply bg-reply/10', reactionHighlighted && 'outline outline-2 outline-offset-2 outline-cheese', reportHighlighted && 'ring-2 ring-report bg-report/10', pinHighlighted && 'ring-2 ring-cheese bg-cheese/10')}>
      <div className="flex items-center gap-2 mb-1">
        {onOpenProfile ? <button type="button" onClick={() => onOpenProfile(m.from)} aria-label={`Open ${nameFor(m.from)}'s profile`} className="shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <PixelAvatar account={m.from} avatar={m.from === account ? keyAvatar : avatars[m.from]} className="h-6 w-6" />
        </button> : <PixelAvatar account={m.from} avatar={m.from === account ? keyAvatar : avatars[m.from]} className="h-6 w-6" />}
        <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-1 text-xs font-semibold leading-tight break-words">{onOpenProfile ? <button type="button" onClick={() => onOpenProfile(m.from)} title="Open profile" className="text-left hover:underline focus-visible:outline-none focus-visible:underline">{m.from === account ? `you · ${nameFor(account)}` : nameFor(m.from)}</button> : <span>{m.from === account ? `you · ${nameFor(account)}` : nameFor(m.from)}</span>}{m.burner && <span role="img" aria-label="Ephemeral (Burner) Chat message" title="Ephemeral (Burner) Chat: readable only until it ends">🔥</span>}{badges && (badges.owner || badges.admin || badges.founder) && <span className="inline-flex items-center gap-1">
          {badges.owner && <RoleChip icon="👑" label="Owner" title="Room owner" />}
          {badges.admin && <RoleChip icon="🛡️" label="Admin" title="Room admin" />}
          {badges.founder && <RoleChip icon="⭐" label="Founder" title="Founding member" />}
        </span>}{trust && <CryptTrustBadge account={m.from} variant="inline" />}</p>
        {nameFor(m.from) !== m.from && <p className="text-[9px] font-normal leading-none text-muted-foreground break-words">{m.from}</p>}
        </div>
      </div>
      {hidden ? <p className="italic opacity-70">🙈 Message collapsed by a moderator{canReveal && onReveal && <> · <button type="button" className="not-italic font-semibold text-cheese underline underline-offset-2" onClick={onReveal}>Show</button></>}</p> : <>
      {m.collapsed && <p className="mb-1 text-[10px] text-muted-foreground">🙈 Collapsed by {nameFor(m.collapsed.by)} · visible to moderators</p>}
      {reply && <button type="button" onClick={() => onOpenQuote(reply)} aria-label={`Show the message from ${nameFor(reply.author)} this replies to`}
        className="mb-1 block w-full max-w-full rounded border-l-2 border-reply bg-background/60 px-2 py-1 text-left text-xs hover:bg-background">
        <span className="block font-semibold text-reply">↩️ {reply.author === account ? 'you' : nameFor(reply.author)}</span>
        <span className="block truncate opacity-80">{reply.quote || '…'}</span>
      </button>}
      <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
        {rain ? <CryptRainCard rain={rain} sender={m.from} txId={m.txId} nameFor={nameFor} /> : tip ? <CryptTipCard tip={tip} sender={m.from} txId={m.txId} nameFor={nameFor} /> : body != null ? parseNftMessage(body).map((seg, i) => seg.type === 'nft' ? <CryptNftCard key={i} assetId={seg.assetId} autoplayKey={`${account}|${m.key}:${i}`} txId={m.txId} /> : <span key={i} className="block">{splitYoutube(seg.text).map((y, j) => y.type === 'youtube' ? <CryptYoutubeEmbed key={j} link={y.link} /> : <CryptMentionText key={j} text={y.text} account={account} />)}</span>) : <em className="opacity-70">{contacts[active] ? "Can't read this one: it was sent with a different key." : `Can't read yet: load ${active}'s public key first.`}</em>}
      </div>
      {translationText && <CryptMessageTranslation text={translationText} />}
      {body != null && <CryptUnverifiedLinkNotice text={body} />}
      </>}
      {!hidden && reactions && reactions.length > 0 && <div className="mt-1 flex flex-wrap gap-1">
        {reactions.map(r => {
          // Pills look identical whether or not the 24-hour edit window is still open: a
          // disabled button would fade them, so expired ones render as plain, unstyled-matching text.
          const pill = cn('h-auto rounded-full border px-1.5 py-0.5 text-xs leading-none', r.mine ? 'border-cheese bg-cheese/20' : 'border-border bg-background/60');
          const title = `${r.from.map(nameFor).join(', ')}${r.mine && onReact ? ' · Remove your reaction' : ''}`;
          const label = `${r.emoji} ${r.count}${r.mine ? ', including you' : ''}`;
          return onReact
            ? <Button key={r.emoji} type="button" variant="ghost" onClick={() => onReact(r.emoji)} title={title} aria-label={label} aria-pressed={r.mine}
              className={cn(pill, 'hover:bg-cheese/30')}>{r.emoji} {r.count}</Button>
            : <span key={r.emoji} title={title} aria-label={label} className={cn(pill, 'inline-flex items-center justify-center gap-2 whitespace-nowrap font-medium')}>{r.emoji} {r.count}</span>;
        })}
      </div>}
      <p className="text-[10px] opacity-70 mt-1">
        {delivery && <span className={cn('mr-1 font-semibold', delivery === 'permanent' && 'text-cheese')} role="img"
          aria-label={delivery === 'permanent' ? 'Permanent on chain' : 'Sent, in a block'}
          title={delivery === 'permanent' ? 'Permanent: this block can no longer be undone' : 'Sent: in a block, becoming permanent in a few minutes'}>{delivery === 'permanent' ? '✔✔' : '✔'}</span>}
        {new Date(m.time).toLocaleString()}{m.editedAt && <span title={new Date(m.editedAt).toLocaleString()}> · (edited)</span>}{m.igroup ? null : ' · '}{m.igroup ? null : m.group ? `${groupMessageCost(m.parts, m.group.members.length - 1, !!m.text && parseNftMessage(m.text).some(x => x.type === 'nft'))} at current rate` : messageCost(m.parts, !!m.text && parseNftMessage(m.text).some(x => x.type === 'nft'))}
        {m.parts > 1 && ` · ${m.parts} parts`}
        {m.missing > 0 && <span className="text-destructive"> · {m.missing} part{m.missing > 1 ? 's' : ''} not loaded</span>}
        {m.txId && <> · <a href={explorerTx(m.txId)} target="_blank" rel="noreferrer"
          className="font-semibold text-cheese underline underline-offset-2 hover:text-cheese/80">Tx</a></>}
      </p>
    </li>
    </ContextMenuTrigger>
    <ContextMenuContent onCloseAutoFocus={() => { selectedText.current = ''; }}>
      {canReply && onReact && <div role="group" aria-label="React" className="flex gap-0.5 px-1 py-1">
        {REACTION_EMOJIS.map(e => <ContextMenuItem key={e} aria-label={`${reactions?.some(r => r.emoji === e && r.mine) ? 'Remove' : 'React'} ${e}`} className={cn('px-1.5 text-base', reactions?.some(r => r.emoji === e && r.mine) && 'bg-cheese/20 text-cheese')} onSelect={() => onReact(e)}>{e}</ContextMenuItem>)}
      </div>}
      {canReply && onReact && reactions?.some(r => r.mine) && <ContextMenuItem onSelect={() => { const mine = reactions.find(r => r.mine); if (mine) onReact(mine.emoji); }}>Remove reaction</ContextMenuItem>}
      {canReply && <ContextMenuItem onSelect={() => onReply(m)}>↩️ Reply</ContextMenuItem>}
      {editable && onEdit && !hidden && <ContextMenuItem onSelect={() => onEdit(m)}>✏️ Edit</ContextMenuItem>}
      {pin && <ContextMenuItem onSelect={pin.onToggle}>📌 {pin.on ? 'Unpin message' : 'Pin message'}</ContextMenuItem>}
      {onCollapse && !m.collapsed && <ContextMenuItem onSelect={onCollapse}>🙈 Collapse message</ContextMenuItem>}
      {report && <ContextMenuItem onSelect={report.onReport}>🚩 {report.toOwner ? 'Report to owner' : 'Report to admins'}</ContextMenuItem>}
      {friend && (canReply || onCollapse || report) && <ContextMenuSeparator />}
      {friend && (friend.isFriend
        ? <ContextMenuItem onSelect={friend.onRemove}>➖ Remove friend</ContextMenuItem>
        : friend.onAdd ? <ContextMenuItem onSelect={friend.onAdd}>➕ Add friend</ContextMenuItem>
        : <ContextMenuItem disabled>⏳ {friend.pendingLabel ?? 'Friend request sent'}</ContextMenuItem>)}
      {(onMute || ban || adminToggle) && (canReply || onCollapse || report || friend) && <ContextMenuSeparator />}
      {onMute && <ContextMenuSub>
        <ContextMenuSubTrigger>🔇 Mute user</ContextMenuSubTrigger>
        <ContextMenuSubContent>
          {MUTE_MINUTES.map(d => <ContextMenuItem key={d} onSelect={() => onMute(d)}>{MUTE_LABELS[d]}</ContextMenuItem>)}
        </ContextMenuSubContent>
      </ContextMenuSub>}
      {ban && <ContextMenuItem disabled={ban.disabled} onSelect={ban.onBan} className="flex-col items-start">
        <span>🚫 Ban user</span>
        {ban.disabled && <span className="text-[10px] text-muted-foreground">Founding member — can't be banned</span>}
      </ContextMenuItem>}
      {adminToggle && <ContextMenuItem onSelect={adminToggle.onToggle}>🛡️ {adminToggle.isAdmin ? 'Remove admin' : 'Make admin'}</ContextMenuItem>}
      {founderGrant && <ContextMenuItem onSelect={founderGrant.onGrant}>⭐ Make founder</ContextMenuItem>}
      {(canReply || editable && onEdit && !hidden || pin || onCollapse && !m.collapsed || report || friend || onMute || ban || adminToggle || founderGrant) && <ContextMenuSeparator />}
      <ContextMenuItem disabled={!canCopy} onSelect={() => {
        void copyChatText(selectedText.current).catch(() => toast({ title: 'Copy unavailable', description: 'Allow clipboard access in your browser, or use Ctrl/Cmd+C.', variant: 'destructive' }));
      }}>Copy</ContextMenuItem>
      <ContextMenuItem disabled>Paste</ContextMenuItem>
    </ContextMenuContent>
    </ContextMenu>
  );
}
