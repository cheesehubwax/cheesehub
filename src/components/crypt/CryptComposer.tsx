import { startTransition, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Button } from '@/components/ui/button';
import { YoutubeTitleHelper } from '@/components/crypt/YoutubeTitleHelper';
import { Textarea } from '@/components/ui/textarea';
import type { ReplyRef } from '@/lib/cryptReply';
import type { CryptGroup } from '@/lib/cryptGroups';
import type { InviteGroupView } from '@/lib/cryptInviteGroups';
import { isJitterOnForChat, loadSendJitter, pickJitterSeconds } from '@/lib/cryptNetworkPrivacy';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { applyMention, mentionQuery, rankMentionCandidates } from '@/lib/cryptMentions';
import { SCHEDULE_PRESETS, formatLeft, nextLocalTime, secondsLeft } from '@/lib/cryptSchedule';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu';
import { chatPasteAvailable, copyChatText, insertChatText, pasteChatText } from '@/lib/cryptClipboard';
import { toast } from '@/hooks/use-toast';
import { PAD_LIMIT_WARNING, type paddedMessageSize } from '@/lib/cryptStealth';

/** Message composer: reply bar, text box and footer (counter, NFT, price, Instant, Send). State lives in Messenger. */
export function CryptComposer({
  account, active, activeGroup, activeInvite, nameFor, replyingTo, setReplyingTo, composerRef, text, setText,
  tooLong, bytes, maxBytes, parts, copies, fillerParts = 0, measureDraft, setAttachingNft, busy, listHidden, agreed, setAgreed,
  totalCost, send, editing, cancelEdit, editExpired, instantSlot, instantReady = false, openInstant, mentionable, walletOnly = false,
}: {
  account: string; active: string; activeGroup: CryptGroup | undefined; activeInvite: InviteGroupView | undefined; nameFor: (id: string) => string;
  replyingTo: ReplyRef | null; setReplyingTo: (r: ReplyRef | null) => void; composerRef: RefObject<HTMLTextAreaElement>;
  text: string; setText: (t: string) => void;
  tooLong: boolean; bytes: number; maxBytes: number; parts: number; copies: number;
  /** Filler parts added by size padding (charged like any other part). */
  fillerParts?: number;
  measureDraft?: (text: string) => ReturnType<typeof paddedMessageSize>;
  setAttachingNft: (v: boolean) => void; busy: boolean; listHidden: boolean; agreed: boolean; setAgreed: (v: boolean) => void;
  totalCost: string; send: () => void;
  editing?: boolean; cancelEdit?: () => void; editExpired?: boolean; instantSlot?: ReactNode;
  instantReady?: boolean; openInstant?: () => void;
  /** This chat's sends are always paid and approved in the wallet (ephemeral chats), so nothing can be scheduled or signed unattended. */
  walletOnly?: boolean;
  /** Accounts that will receive this message; typing "@" offers them. Display only: nothing is fetched. */
  mentionable?: string[];
}) {
  // Instant local draft: keystrokes update only this box; the chat screen gets the text as a low-priority update.
  const [draft, setDraft] = useState(text);
  const measured = measureDraft?.(draft);
  if (measured) ({ tooLong, bytes, maxBytes, parts, fillerParts } = measured);
  const tooLongRef = useRef(tooLong); tooLongRef.current = tooLong;
  // Values this box sent up that may still echo back late; an echo of our own typing must never overwrite the draft
  // (that would reset the textarea and snap the caret to the end mid-edit).
  const inFlight = useRef<string[]>([]);
  const [sendQueued, setSendQueued] = useState(false);
  useEffect(() => {
    const i = inFlight.current.lastIndexOf(text);
    if (i >= 0) { inFlight.current = inFlight.current.slice(i + 1); return; }
    inFlight.current = [];
    setDraft(text);
  }, [text]);
  const push = (v: string) => { inFlight.current.push(v); if (inFlight.current.length > 200) inFlight.current.shift(); };
  const onType = (v: string) => { setDraft(v); push(v); startTransition(() => setText(v)); };
  // Send must use the newest text: commit the draft urgently, then send once the screen has it.
  const sendNow = () => { if (tooLong) return; if (draft === text) doSend(); else { push(draft); setText(draft); setSendQueued(true); } };
  // Optional random send delay (Privacy settings) or a per-message scheduled time: count down locally against the
  // wall clock (so a throttled background tab still fires on time once it wakes), then run the same send. Leaving the chat cancels it.
  const [delay, setDelay] = useState<{ until: number; left: number; scheduled: boolean } | null>(null);
  const sendRef = useRef(send); sendRef.current = send;
  const startDelay = (ms: number, scheduled: boolean) => { const until = Date.now() + ms; setDelay({ until, left: secondsLeft(until), scheduled }); };
  const jitterHere = () => { const j = loadSendJitter(); return isJitterOnForChat(j, account, active) ? j : null; };
  const doSend = () => { if (tooLongRef.current) return; const j = jitterHere(); if (j) startDelay(pickJitterSeconds(j) * 1000, false); else send(); };
  // Scheduling commits the newest draft first (same as Send), then starts the countdown.
  const [schedOpen, setSchedOpen] = useState(false);
  const [customTime, setCustomTime] = useState('');
  // Picking a time only proposes it; nothing is queued until the user confirms.
  const [pick, setPick] = useState<number | null>(null);
  const [queuedSchedule, setQueuedSchedule] = useState<number | null>(null);
  const schedule = (until: number) => {
    setSchedOpen(false); setPick(null);
    if (tooLong || !instantReady || until <= Date.now()) return;
    if (draft !== text) { push(draft); setText(draft); setQueuedSchedule(until); return; }
    setDelay({ until, left: secondsLeft(until), scheduled: true });
  };
  useEffect(() => { if (queuedSchedule !== null && text === draft) { const until = queuedSchedule; setQueuedSchedule(null); if (!tooLongRef.current) setDelay({ until, left: secondsLeft(until), scheduled: true }); } }, [queuedSchedule, text, draft]);
  useEffect(() => {
    if (!delay) return;
    if (delay.left <= 0) { setDelay(null); if (!tooLongRef.current) sendRef.current(); return; }
    const t = setTimeout(() => setDelay(d => d && { ...d, left: secondsLeft(d.until) }), 1000);
    return () => clearTimeout(t);
  }, [delay]);
  useEffect(() => { setDelay(null); setQueuedSchedule(null); }, [active]);
  useEffect(() => { if (sendQueued && text === draft) { setSendQueued(false); doSend(); } }, [sendQueued, text, draft, send]);
  const pending = draft !== text;
  const limitBlocked = tooLong && (!!measured || !pending);
  // "@" picker: offers only this chat's recipients, matched locally against the text before the caret.
  const [caret, setCaret] = useState<number | null>(null);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState<number | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const mention = caret === null || !mentionable?.length ? null : mentionQuery(draft, caret);
  const mentionOptions = mention && mentionDismissed !== mention.start
    ? rankMentionCandidates(mention.query, mentionable!.map(a => ({ account: a, name: nameFor(a) }))) : [];
  const mentionKey = mention ? `${mention.start}:${mention.query}` : '';
  useEffect(() => { setMentionIdx(0); if (!mentionKey) setMentionDismissed(null); }, [mentionKey]);
  const mentionSel = Math.min(mentionIdx, Math.max(mentionOptions.length - 1, 0));
  const pickMention = (acct: string) => {
    if (!mention) return;
    const next = applyMention(draft, mention, acct);
    pendingCaret.current = next.caret; setCaret(next.caret); onType(next.text);
  };
  useLayoutEffect(() => {
    const at = pendingCaret.current, el = composerRef.current;
    if (at === null || !el) return;
    pendingCaret.current = null; el.focus(); el.setSelectionRange(at, at);
  }, [draft]);
  const readCaret = (el: HTMLTextAreaElement) => setCaret(el.selectionStart === el.selectionEnd ? el.selectionStart : null);
  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionOptions.length) {
      const n = mentionOptions.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setMentionIdx((mentionSel + (e.key === 'ArrowDown' ? 1 : n - 1)) % n); return; }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) { e.preventDefault(); pickMention(mentionOptions[mentionSel].account); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMentionDismissed(mention!.start); return; }
    }
    if (e.key === 'Escape' && editing) cancelEdit?.();
  };
  const [copyAvailable, setCopyAvailable] = useState(false);
  const [pasteAvailable, setPasteAvailable] = useState(false);
  const menuSelection = useRef({ start: 0, end: 0, text: '' });
  const menuGeneration = useRef(0);
  const clipboardScope = useRef(0);
  useLayoutEffect(() => {
    ++clipboardScope.current;
    return () => { ++clipboardScope.current; ++menuGeneration.current; menuSelection.current.text = ''; };
  }, [account, active]);
  const inputDisabled = busy || !!delay || queuedSchedule !== null;
  const clipboardError = () => toast({ title: 'Clipboard unavailable', description: 'Allow clipboard access in your browser, or use Ctrl/Cmd+C and Ctrl/Cmd+V.', variant: 'destructive' });
  const openClipboardMenu = (el: HTMLTextAreaElement) => {
    menuSelection.current = { start: el.selectionStart, end: el.selectionEnd, text: el.value.slice(el.selectionStart, el.selectionEnd) };
    setCopyAvailable(!!menuSelection.current.text && !!navigator.clipboard?.writeText);
    setPasteAvailable(false);
    const generation = ++menuGeneration.current;
    void chatPasteAvailable().then(available => { if (generation === menuGeneration.current) setPasteAvailable(available); });
  };
  const paste = async () => {
    if (inputDisabled) return;
    const scope = clipboardScope.current;
    const target = composerRef.current;
    const { start, end } = menuSelection.current;
    try {
      const pasted = await pasteChatText();
      const el = composerRef.current;
      if (scope !== clipboardScope.current || el !== target || !el || el.disabled || !pasted) return;
      const next = insertChatText(el.value, start, end, pasted);
      pendingCaret.current = next.caret; setCaret(next.caret); onType(next.text);
      el.focus();
    } catch { clipboardError(); }
  };
  return (
    <div className="space-y-2 p-4 border-t border-border">
      {editing && <div className="flex items-center gap-2 border-l-2 border-cheese bg-muted px-2 py-1 text-xs"><span className="flex-1">✏️ {editExpired ? 'Editing window ended' : 'Editing message'}</span><Button variant="ghost" size="icon" className="h-5 w-5" aria-label="Cancel edit" onClick={cancelEdit}>✕</Button></div>}
      {replyingTo && <div className="flex items-start gap-2 rounded border-l-2 border-reply bg-muted px-2 py-1 text-xs">
        <span className="min-w-0 flex-1"><span className="block font-semibold text-reply">↩️ Replying to {replyingTo.author === account ? 'yourself' : nameFor(replyingTo.author)}</span><span className="block truncate opacity-80">{replyingTo.quote || '…'}</span></span>
        <Button variant="ghost" size="icon" className="h-5 w-5 shrink-0" aria-label="Cancel reply" onClick={() => setReplyingTo(null)}>✕</Button>
      </div>}
      <div className="relative">
      {mentionOptions.length > 0 && <ul id="crypt-mention-list" role="listbox" aria-label="Mention someone" className="absolute bottom-full left-0 z-30 mb-1 max-h-56 w-72 max-w-full overflow-y-auto rounded-md border border-border bg-popover p-1 text-sm text-popover-foreground shadow-md">
        {mentionOptions.map((o, i) => <li key={o.account} id={`crypt-mention-${i}`} role="option" aria-selected={i === mentionSel}
          ref={i === mentionSel ? el => el?.scrollIntoView?.({ block: 'nearest' }) : undefined}
          onMouseDown={e => e.preventDefault()} onClick={() => pickMention(o.account)} onMouseEnter={() => setMentionIdx(i)}
          className={`flex cursor-pointer items-baseline gap-2 rounded px-2 py-1.5 ${i === mentionSel ? 'bg-accent text-accent-foreground' : ''}`}>
          <span className="min-w-0 truncate font-medium">{o.name}</span>
          {o.name !== o.account && <span className="ml-auto shrink-0 text-xs opacity-70">@{o.account}</span>}
        </li>)}
      </ul>}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <Textarea ref={composerRef} value={draft} onContextMenu={e => openClipboardMenu(e.currentTarget)} onChange={(e) => { readCaret(e.target); onType(e.target.value); }} onSelect={e => readCaret(e.currentTarget)} onBlur={() => setCaret(null)} onKeyDown={onKey}
            aria-autocomplete="list" aria-controls={mentionOptions.length ? 'crypt-mention-list' : undefined} aria-activedescendant={mentionOptions.length ? `crypt-mention-${mentionSel}` : undefined} rows={3} disabled={inputDisabled} placeholder={activeGroup || activeInvite ? 'Message group' : `Message ${nameFor(active)}`} />
        </ContextMenuTrigger>
        <ContextMenuContent onCloseAutoFocus={e => { e.preventDefault(); ++menuGeneration.current; menuSelection.current.text = ''; composerRef.current?.focus(); }}>
          <ContextMenuItem disabled={inputDisabled || !draft} onSelect={() => { const el = composerRef.current; el?.focus(); el?.select(); }}>Select all</ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={!copyAvailable} onSelect={() => { void copyChatText(menuSelection.current.text).catch(clipboardError); }}>Copy</ContextMenuItem>
          <ContextMenuItem disabled={!pasteAvailable || inputDisabled} onSelect={() => { void paste(); }}>Paste</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      </div>
      <YoutubeTitleHelper text={draft} setText={setText} disabled={busy} />
      <div className="flex flex-wrap items-center gap-2 gap-y-1 text-xs">
        <span className={tooLong ? 'text-destructive' : 'text-muted-foreground'}>
          {`${bytes}/${maxBytes} · ${parts || 1} part${parts > 1 ? 's' : ''}`}{fillerParts > 0 && ` + ${fillerParts} filler`}{(activeGroup || activeInvite) && ` × ${copies} recipients`}
        </span>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { setAttachingNft(true); }}>🖼️ Attach NFT</Button>
      </div>
      {tooLong && measured?.padded && <p role="alert" className="text-xs text-destructive">{PAD_LIMIT_WARNING}</p>}
      {delay && <div role="status" className="flex flex-wrap items-center gap-2 rounded border border-cheese/50 bg-muted px-2 py-1 text-xs">
        <span className="flex-1">{delay.scheduled
          ? <>⏰ Queued — sending automatically in {formatLeft(delay.left)} (at {new Date(delay.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}). Keep this tab open on this chat.</>
          : <>⏳ Sending in {delay.left}s… (random delay){!instantReady && !walletOnly && <span className="block text-muted-foreground">Tip: turn on ⚡ Instant Messaging so delayed messages sign by themselves when the wait ends, without a wallet popup.</span>}</>}</span>
        <Button size="sm" variant="outline" className="h-6 text-xs" onClick={() => setDelay(d => d && { ...d, left: 0 })}>{delay.scheduled ? 'Skip wait & send now' : 'Send now'}</Button>
        <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => setDelay(null)}>Cancel</Button>
      </div>}
      {/* Bottom line: price, Instant and Send on the right. */}
      <div className="flex flex-wrap items-center gap-2 gap-y-1 pr-6 text-xs">
        <span className="ml-auto text-muted-foreground">{totalCost}</span>
        {instantSlot}
        <Popover open={schedOpen} onOpenChange={o => { setSchedOpen(o); if (!o) setPick(null); }}>
          <PopoverTrigger asChild>
            <Button size="sm" variant="outline" className="h-8 px-2" aria-label="Schedule send" title={editing ? 'Edits send straight away' : 'Schedule send'} disabled={busy || sendQueued || queuedSchedule !== null || !!delay || !agreed || !!editing || !draft.trim() || limitBlocked}>⏰</Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 space-y-2 text-xs">
            <p className="font-semibold">⏰ Schedule this message</p>
            {walletOnly ? <p className="text-muted-foreground">Messages in an Ephemeral (Burner) Chat can't be scheduled: each one is paid from your wallet and has to be approved there when you send it.</p>
            : !instantReady ? <>
              <p className="text-muted-foreground">⚡ Instant Messaging is required for scheduled sends, so messages can sign automatically in the background without wallet popups.</p>
              {openInstant && <Button size="sm" className="h-7 w-full bg-cheese text-xs text-primary-foreground hover:bg-cheese/90" onClick={() => { setSchedOpen(false); openInstant(); }}>⚡ Set up Instant Messaging</Button>}
            </> : pick !== null ? <>
              <p>Send this message at <span className="font-semibold">{new Date(pick).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</span> (in {formatLeft(secondsLeft(pick))})?</p>
              <p className="text-muted-foreground">The countdown starts only after you confirm. Keep this tab open on this chat.</p>
              <div className="flex gap-1">
                <Button size="sm" variant="outline" className="h-7 flex-1 text-xs" onClick={() => setPick(null)}>Back</Button>
                <Button size="sm" className="h-7 flex-1 bg-cheese text-xs text-primary-foreground hover:bg-cheese/90" onClick={() => schedule(pick)}>✅ Confirm schedule</Button>
              </div>
            </> : <>
            <p className="text-muted-foreground">It waits in this tab and sends at the chosen time. Keep CHEESECrypt open on this chat and your computer awake; leaving the chat or closing the tab cancels it.</p>
            <div className="grid grid-cols-2 gap-1">
              {SCHEDULE_PRESETS.map(p => <Button key={p.minutes} size="sm" variant="outline" className="h-7 text-xs" onClick={() => setPick(Date.now() + p.minutes * 60000)}>{p.label}</Button>)}
            </div>
            <div className="flex items-center gap-1">
              <label htmlFor="crypt-sched-time" className="shrink-0">At</label>
              <input id="crypt-sched-time" type="time" value={customTime} onChange={e => setCustomTime(e.target.value)} className="h-7 min-w-0 flex-1 rounded border border-input bg-background px-1 text-foreground" />
              <Button size="sm" className="h-7 bg-cheese text-xs text-primary-foreground hover:bg-cheese/90" disabled={nextLocalTime(customTime) === null} onClick={() => { const t = nextLocalTime(customTime); if (t !== null) setPick(t); }}>Choose</Button>
            </div>
            <p className="text-muted-foreground">A time that has already passed today means tomorrow (up to 24 hours ahead).</p>
            </>}
          </PopoverContent>
        </Popover>
        <Button size="sm" disabled={busy || sendQueued || !!delay || !agreed || !draft.trim() || limitBlocked || editExpired} onClick={sendNow}
          className="bg-cheese text-primary-foreground hover:bg-cheese/90">{editing ? 'Save edit' : 'Send'}</Button>
      </div>
    </div>
  );
}
