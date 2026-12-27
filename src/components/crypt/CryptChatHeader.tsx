import type { ReactNode } from 'react';
import { ChevronDown, MoreHorizontal, Pencil, Search, UserPlus } from 'lucide-react';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useEffect, useState } from 'react';
import { JITTER_EVENT, isJitterOnForChat, jitterChatKey, loadSendJitter, saveSendJitter, setChatJitter } from '@/lib/cryptNetworkPrivacy';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { PixelAvatar } from '@/components/crypt/PixelAvatar';
import { CryptTrustBadge } from '@/components/crypt/CryptTrustBadge';
import { cn } from '@/lib/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import type { CryptAvatar } from '@/lib/cryptAvatar';
import type { CryptGroup } from '@/lib/cryptGroups';
import { declineFriendRequest, type InviteGroupView } from '@/lib/cryptInviteGroups';
import { FRIENDS_DIR } from '@/lib/cryptVault';
import type { VerifyState } from '@/lib/cryptSafety';

type Notice = { kind: 'joined' | 'leave' | 'friend' | 'friend-ok' | 'profile'; id: string; to?: string };

/** Chat title bar: friend or group title, Members dropdown and per-chat actions. State lives in Messenger. */
export function CryptChatHeader({
  account, active, activeGroup, activeInvite, keyAvatar, avatars, contacts, blocked, friendDeclines, setFriendDeclines,
  nameFor, membersOpen, setMembersOpen, setPendingNotice, setEditingInvite, setEditingFriend, saveFriend, blockAccount, admins = [], onReportRoom, verify, onVerify, onOpenProfile, lockSlot, instantReady = false, sharedKey, onSearch, onMarkRead, quantum, stealth, burner, ephemeral, padding, roomPadding,
}: {
  account: string; active: string | null; activeGroup: CryptGroup | undefined; activeInvite: InviteGroupView | undefined;
  keyAvatar?: CryptAvatar; avatars: Record<string, CryptAvatar>; contacts: Record<string, string>; blocked: string[];
  friendDeclines: string[]; setFriendDeclines: (v: string[]) => void; nameFor: (id: string) => string;
  membersOpen: boolean; setMembersOpen: (v: boolean) => void; setPendingNotice: (n: Notice) => void;
  setEditingInvite: (v: { id: string; name: string; avatar?: CryptAvatar }) => void; setEditingFriend: (v: string) => void;
  saveFriend: (name: string, ask: boolean) => Promise<unknown>; blockAccount: (name: string) => void;
  /** Current public-room admins (badge only). */
  admins?: string[];
  /** Report this public room to CHEESEHub moderators (covers owner/admin misconduct). */
  onReportRoom?: () => void;
  /** Safety-number state for the open direct chat (needs the friend's key). */
  verify?: VerifyState; onVerify?: () => void;
  /** Opens a member's public profile from their name or picture. */
  onOpenProfile?: (account: string) => void;
  /** Panic lock button, shown at the right of every open chat's header. */
  lockSlot?: ReactNode;
  /** Instant Messaging ready (only used for a recommendation in the Privacy submenu). */
  instantReady?: boolean;
  /** Shared room key state; `onSend` only for the owner (turn on, or change the key). */
  sharedKey?: { on: boolean; onSend?: () => void; onDisable?: () => void; /** The room requires Quantum Shield. */ quantum?: boolean };
  /** Opens the in-chat search bar; the bar stays collapsed until pressed. */
  onSearch?: () => void;
  /** Clears unread messages, replies and reactions in the open chat. */
  onMarkRead?: () => void;
  /** Quantum Shield for the open direct chat; `onStart` only when a handshake can be sent now. */
  quantum?: { on: boolean; onStart?: () => void };
  /** Burner session for the open private chat (cryptBurner.ts); `onStart` only when a request can be sent now. */
  /** Private chat with a friend: offers proposing an ephemeral chat. */
  burner?: { onStart?: () => void };
  /** The open chat is the temporary ephemeral thread with this account. */
  ephemeral?: { account: string; name: string };
  /** Stealth delivery for the open private chat (cryptStealth.ts); absent for groups and rooms. */
  stealth?: { on: boolean; onChange: (on: boolean) => void };
  /** Size padding for the open private chat or shared-key room (cryptStealth.ts): this device's choice. `byRoom`: on only because of the owner's room default. */
  padding?: { on: boolean; byRoom?: boolean; roomDefault?: boolean; onChange: (on: boolean) => void };
  /** Owner of a shared-key room: the room's padding default, sent to members as a private notice. */
  roomPadding?: { on: boolean; cost?: string; onChange: (on: boolean) => void };
}) {
  // Per-chat random send delay; the master mode and delay range live in Privacy settings.
  const [jitter, setJitter] = useState(loadSendJitter);
  useEffect(() => { const f = () => setJitter(loadSendJitter()); window.addEventListener(JITTER_EVENT, f); window.addEventListener('storage', f); return () => { window.removeEventListener(JITTER_EVENT, f); window.removeEventListener('storage', f); }; }, []);
  const searchButton = onSearch ? <Button size="sm" variant="ghost" className="h-7 w-7 p-0" aria-label="Search this chat" title="Search this chat" onClick={onSearch}><Search className="h-4 w-4" /></Button> : undefined;
  // On a phone the chat menu sits at the screen edge and a side submenu would open off-screen, so the Privacy
  // choices are listed inside the menu itself there.
  const mobile = useIsMobile();
  const privacySub = (chat: string) => {
    const mine = jitter.chats.includes(jitterChatKey(account, chat));
    const items = <>
        <DropdownMenuCheckboxItem checked={jitter.mode === 'all' || (jitter.mode === 'chat' && mine)} disabled={jitter.mode === 'all'}
          onSelect={e => e.preventDefault()} onCheckedChange={on => setJitter(saveSendJitter(setChatJitter(loadSendJitter(), account, chat, on === true)))}>
          <span>⏱️ Random send delay (jitter){jitter.mode === 'all' && <span className="block text-[10px] text-muted-foreground">On for all chats in Privacy settings</span>}
            {jitter.mode !== 'all' && isJitterOnForChat(jitter, account, chat) && <span className="block text-[10px] text-muted-foreground">{jitter.minSeconds}–{jitter.maxSeconds}s, set in Privacy settings</span>}</span>
        </DropdownMenuCheckboxItem>
        {stealth && <DropdownMenuCheckboxItem checked={stealth.on} onSelect={e => e.preventDefault()} onCheckedChange={on => stealth.onChange(on === true)}>
          <span>👻 Stealth delivery
            <span className="block text-[10px] text-muted-foreground">Your messages here go to eosio.null instead of this friend, so the chain no longer names who you write to. Your own account, the time and the size still show, and earlier direct messages stay public. Turns on by itself when this friend writes to you this way.</span></span>
        </DropdownMenuCheckboxItem>}
        {padding && <DropdownMenuCheckboxItem checked={padding.on} onSelect={e => e.preventDefault()} onCheckedChange={on => padding.onChange(on === true)}>
          <span>📏 Pad message sizes
            <span className="block text-[10px] text-muted-foreground">Adds filler parts so your messages here go out as 1, 2, 4, 8 or 10 parts, hiding their exact length. Your messages here are then limited to 10 parts. At most 3 filler parts are added, each charged like a real part.</span>
            {padding.byRoom && <span className="block text-[10px] text-cheese">On by default in this room, set by its owner. Untick to switch it off for yourself.</span>}
            {!padding.byRoom && padding.roomDefault && <span className="block text-[10px] text-muted-foreground">{padding.on ? 'Also this room\'s default, set by its owner.' : 'This room\'s default is on; you switched it off for yourself, so your own message lengths show.'}</span>}</span>
        </DropdownMenuCheckboxItem>}
        {!instantReady && <p className="px-2 py-1.5 text-[10px] text-muted-foreground">Recommended: turn on ⚡ Instant Messaging so delayed messages sign by themselves when the wait ends. Without it your wallet asks to approve each one.</p>}
    </>;
    if (mobile) return <><DropdownMenuSeparator /><p className="px-2 pt-1 text-xs font-semibold">🛡️ Privacy</p>{items}<DropdownMenuSeparator /></>;
    return <DropdownMenuSub>
      <DropdownMenuSubTrigger>🛡️ Privacy</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-64">{items}</DropdownMenuSubContent>
    </DropdownMenuSub>;
  };
  const memberLine = (member: string, status?: string, action?: ReactNode) => (
    <li key={member} className="flex items-center gap-2 min-w-0">
      {onOpenProfile ? <button type="button" className="shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Open ${nameFor(member)}'s profile`} onClick={() => { setMembersOpen(false); onOpenProfile(member); }}>
        <PixelAvatar account={member} avatar={member === account ? keyAvatar : avatars[member]} className="h-9 w-9" />
      </button> : <PixelAvatar account={member} avatar={member === account ? keyAvatar : avatars[member]} className="h-9 w-9 shrink-0" />}
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          {onOpenProfile
            ? <button type="button" className="min-w-0 truncate text-left text-xs font-semibold hover:underline focus-visible:outline-none focus-visible:underline" title={`Open ${nameFor(member)}'s profile`} onClick={() => { setMembersOpen(false); onOpenProfile(member); }}>{nameFor(member)}{member === account && ' (you)'}</button>
            : <span className="min-w-0 truncate text-xs font-semibold" title={nameFor(member)}>{nameFor(member)}{member === account && ' (you)'}</span>}
          <CryptTrustBadge account={member} variant="inline" />
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-[10px]">
          <span className="min-w-0 truncate font-mono text-muted-foreground" title={member}>{member}</span>
          {status && <span className={cn('shrink-0', status.endsWith('joined') ? 'text-cheese' : 'text-muted-foreground')}>{status}</span>}
        </span>
      </span>
      {action && <span className="shrink-0">{action}</span>}
    </li>
  );
  const membersDropdown = (members: string[], status?: (member: string) => string | undefined, action?: (member: string) => ReactNode) => (
    <Popover open={membersOpen} onOpenChange={setMembersOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 shrink-0 gap-1 text-xs font-normal" aria-expanded={membersOpen}>
          👥 Members ({members.length}) <ChevronDown className={cn('h-3 w-3 transition', !membersOpen && '-rotate-90')} />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="crypt-members-pop w-80 max-w-[calc(100vw-2rem)] p-2">
        <ul className="max-h-60 space-y-1 overflow-y-auto">{members.map(member => memberLine(member, status?.(member), action?.(member)))}</ul>
      </PopoverContent>
    </Popover>
  );

  return (
    <div className={cn('relative min-w-0 px-4 py-3 border-b border-border font-semibold flex flex-wrap items-center gap-2 md:col-start-2 md:row-start-1', !active && 'hidden md:flex', active && lockSlot && 'pt-9')}>
      {active && <>
            {ephemeral ? <><PixelAvatar account={ephemeral.account} avatar={avatars[ephemeral.account]} />
              <span className="min-w-0 break-words">{ephemeral.name}{ephemeral.name !== ephemeral.account && <span className="block text-xs text-muted-foreground">{ephemeral.account}</span>}</span>
              <span className="shrink-0 text-xs font-normal text-cheese" title="Ephemeral (Burner) Chat: a temporary thread locked with a one-time key kept only in memory, always sent with stealth delivery. It can't be opened once it ends. Your account, the time and the size still show on chain.">🔥 Ephemeral (Burner) Chat · 👻 Stealth</span>
            </> : activeInvite ? <div className="w-full space-y-2">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {activeInvite.avatar ? <PixelAvatar account={activeInvite.invite.id} avatar={activeInvite.avatar} className="h-14 w-14" /> : <span aria-hidden className="flex h-14 w-14 shrink-0 items-center justify-center text-3xl">👥</span>}
                <span className="min-w-0">
                  <span className="block break-words">{activeInvite.name}</span>
                  <span className="block text-[10px] font-normal text-muted-foreground">created by {nameFor(activeInvite.invite.creator)}</span>
                  {padding?.on && <span className="block text-[10px] font-normal text-cheese" title={padding.byRoom ? 'Size padding is on by default in this room: your messages go out in fixed sizes and are limited to 10 parts. You can switch it off for yourself under ⋯ → Privacy.' : 'Size padding: your messages here go out in fixed sizes and are limited to 10 parts.'}>📏 Padded{padding.byRoom && ' (room default)'}</span>}
                </span>
                {membersDropdown(activeInvite.invite.members.map(({ account: member }) => member).filter(member => !activeInvite.left.includes(member)),
                  member => `${member === activeInvite.invite.creator ? '👑 ' : admins.includes(member) ? '🛡️ ' : ''}${activeInvite.joined.includes(member) ? 'joined' : 'invited'}`,
                  member => {
                    if (member !== account && activeInvite.status === 'joined' && !contacts[member] && !blocked.includes(member) && !activeInvite.requested.includes(member) && !activeInvite.friendRequests.includes(member))
                      return <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[10px]" aria-label={`Send friend request to ${member}`} onClick={() => setPendingNotice({ kind: 'friend', id: activeInvite.invite.id, to: member })}><UserPlus className="h-3 w-3" /> Friend request</Button>;
                    if (member !== account && activeInvite.requested.includes(member) && !contacts[member]) return <span className="shrink-0 text-[10px] text-muted-foreground">request sent</span>;
                    return undefined;
                  })}
                <span className="ml-auto flex items-center gap-1">
                  {searchButton}
                  {(activeInvite.status === 'joined' || onReportRoom) && <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="sm" className="h-7 w-7 p-0 bg-cheese text-primary-foreground hover:bg-cheese/90 hover:text-primary-foreground" aria-label="Group options" title="Group options"><MoreHorizontal className="h-4 w-4" /></Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className={mobile ? 'max-h-[70vh] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto' : 'w-52'}>
                      {onMarkRead && <DropdownMenuItem onSelect={onMarkRead}>✅ Mark all as read</DropdownMenuItem>}
                      {activeInvite.status === 'joined' && <DropdownMenuItem title="Send your current name and picture to everyone in this group, including people who aren't your friends" onSelect={() => setPendingNotice({ kind: 'profile', id: activeInvite.invite.id })}>📣 Share my profile</DropdownMenuItem>}
                      {activeInvite.isCreator && activeInvite.status === 'joined' && <DropdownMenuItem onSelect={() => setEditingInvite({ id: activeInvite.invite.id, name: activeInvite.name, avatar: activeInvite.avatar })}>✏️ Edit group</DropdownMenuItem>}
                      {active && activeInvite.status === 'joined' && privacySub(active)}
                      {sharedKey?.onSend && <DropdownMenuItem onSelect={sharedKey.onSend}
                        title={sharedKey.on ? 'Send everyone still in the room a new key, so people who left cannot read new messages' : 'Send each message once instead of a copy per member, so the chain no longer shows who is in this room or how many'}>
                        {sharedKey.on ? '🔑 Change room key' : sharedKey.quantum ? '🔑 Start shielded room key' : '🔑 Turn on shared room key'}</DropdownMenuItem>}
                      {sharedKey?.on && sharedKey.onDisable && <DropdownMenuItem onSelect={sharedKey.onDisable}
                        title="Return to one encrypted copy per member; earlier shared-key messages remain readable">🔑 Turn off shared room key</DropdownMenuItem>}
                      {roomPadding && <DropdownMenuItem onSelect={() => roomPadding.onChange(!roomPadding.on)}
                        title={roomPadding.on ? `Privately tell every member that size padding is no longer this room's default${roomPadding.cost ? ` (${roomPadding.cost})` : ''}. Members who switched it on for themselves keep it.`
                          : `Privately tell every member that size padding is this room's default${roomPadding.cost ? ` (${roomPadding.cost})` : ''}: messages go out in fixed sizes and are limited to 10 parts. Each member can still switch it off for themselves.`}>
                        {roomPadding.on ? '📏 Stop padding by default' : '📏 Pad messages by default'}</DropdownMenuItem>}
                      {sharedKey?.on && !sharedKey.onSend && <p className="px-2 py-1.5 text-[10px] text-muted-foreground">🔑 Shared room key on</p>}
                      {sharedKey?.quantum && <p className="px-2 py-1.5 text-[10px] text-muted-foreground" title="The room key reaches members only under Quantum Shield. Experimental; not independently reviewed.">⚛️ Quantum Shield required</p>}
                      {onReportRoom && <DropdownMenuItem title="Report this group, including its owner or admins, to the CHEESEHub moderation team" onSelect={onReportRoom}>🚩 Report group</DropdownMenuItem>}
                      {activeInvite.status === 'joined' && <><DropdownMenuSeparator />
                      <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setPendingNotice({ kind: 'leave', id: activeInvite.invite.id })}>🚪 Leave group</DropdownMenuItem></>}
                    </DropdownMenuContent>
                  </DropdownMenu>}
                </span>
              </div>
              {activeInvite.friendRequests.filter(a => !contacts[a] && !blocked.includes(a) && !friendDeclines.includes(`${activeInvite.invite.id}:${a}`)).map(a =>
                <div key={a} className="flex flex-wrap items-center gap-2 rounded-md border border-cheese/30 bg-cheese/10 px-2 py-1 text-xs font-normal">
                  🤝 {nameFor(a)} sent you a friend request.
                  <Button size="sm" className="h-6 text-[11px] bg-cheese text-primary-foreground hover:bg-cheese/90" onClick={() => setPendingNotice({ kind: 'friend-ok', id: activeInvite.invite.id, to: a })}>Accept</Button>
                  <Button size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => setFriendDeclines(declineFriendRequest(account, activeInvite.invite.id, a))}>Decline</Button>
                </div>)}
            </div> : activeGroup ? <span className="flex min-w-0 items-center gap-2">
              <span aria-hidden>👥</span>
              <span className="break-words">Group</span>
              {membersDropdown(activeGroup.members, undefined, member => member !== account && <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" aria-label={`Edit nickname for ${member}`} title={`Edit nickname for ${member}`} onClick={() => setEditingFriend(member)}><Pencil className="h-3 w-3" /></Button>)}
              {searchButton && <span className="ml-auto flex items-center gap-1">{searchButton}</span>}
            </span> : <><PixelAvatar account={active} avatar={avatars[active]} /><span className="min-w-0 break-words">{nameFor(active)}{nameFor(active) !== active && <span className="block text-xs text-muted-foreground">{active}</span>}</span>{stealth?.on && <span className="shrink-0 text-xs font-normal text-cheese" title="Stealth delivery: your messages in this chat are addressed to eosio.null, not to this friend. Your account, the time and the size still show on chain.">👻 Stealth</span>}{padding?.on && <span className="shrink-0 text-xs font-normal text-cheese" title="Size padding: your messages here go out in fixed sizes and are limited to 10 parts.">📏 Padded</span>}{quantum?.on && <span className="shrink-0 text-xs font-normal text-cheese" title="Experimental Quantum Shield: direct text uses a hybrid key. Not independently reviewed.">⚛️ Experimental</span>}{!contacts[active] && <CryptTrustBadge account={active} />}</>}
            {!activeGroup && !activeInvite && !ephemeral && <span className="ml-auto flex items-center gap-1">
              {searchButton}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" className="h-7 w-7 p-0 bg-cheese text-primary-foreground hover:bg-cheese/90 hover:text-primary-foreground" aria-label="Private chat options" title="Private chat options"><MoreHorizontal className="h-4 w-4" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className={mobile ? 'max-h-[70vh] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto' : 'w-52'}>
                  {onMarkRead && <DropdownMenuItem onSelect={onMarkRead}>✅ Mark all as read</DropdownMenuItem>}
                  <DropdownMenuItem onSelect={() => setEditingFriend(active)}>✏️ Edit nickname</DropdownMenuItem>
                  {privacySub(active)}
                  {contacts[active] && onVerify && <DropdownMenuItem className={cn(verify === 'changed' && 'text-destructive focus:text-destructive')} onSelect={onVerify}
                    title="Compare safety numbers to confirm nobody swapped your keys">{verify === 'verified' ? '✅ Verified' : verify === 'changed' ? '⚠️ Key changed' : '🔐 Verify'}</DropdownMenuItem>}
                  {burner?.onStart && <DropdownMenuItem title="A separate temporary thread that vanishes for both of you when it ends. Your friend must accept within 15 minutes." onSelect={burner.onStart}>🔥 Start Ephemeral (Burner) Chat</DropdownMenuItem>}
                  {quantum?.onStart && <DropdownMenuItem title="Experimental direct-chat testing; not independently reviewed" onSelect={quantum.onStart}>⚛️ Turn on Quantum Shield</DropdownMenuItem>}
                  {contacts[active] && <DropdownMenuItem onSelect={() => saveFriend(active, true)}>💾 Save to {FRIENDS_DIR}</DropdownMenuItem>}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-destructive focus:text-destructive" aria-label={`Block ${active}`}
                    onSelect={() => { if (window.confirm(`Block ${active}? Their messages will be hidden on this device.`)) blockAccount(active); }}>🚫 Block</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </span>}</>}
      {active && lockSlot && <span className="absolute right-2 top-1.5">{lockSlot}</span>}
    </div>
  );
}
