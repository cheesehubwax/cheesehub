import { useState, type ReactNode } from 'react';
import { ArrowDownToLine, ChevronLeft, ChevronRight, List, Pin, PinOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CryptMessageBoundary } from '@/components/crypt/CryptMessageBoundary';
import type { EditedMessage } from '@/lib/cryptEdits';
import type { RoomPin, RoomPinView } from '@/lib/cryptPins';

const identity = (p: RoomPin) => `${p.author}:${p.target}`;

export function CryptPinnedMessages({ pins, nameFor, canManage, busy, onToggle, onJump, onLoadOlder, loading, renderMessage }: {
  pins: RoomPinView[]; nameFor: (account: string) => string; canManage: boolean; busy: boolean;
  onToggle: (pin: RoomPin) => void; onJump: (message: EditedMessage) => boolean;
  onLoadOlder?: () => void; loading: boolean; renderMessage: (message: EditedMessage) => ReactNode;
}) {
  const [index, setIndex] = useState(0);
  const [history, setHistory] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const active = pins.filter(v => v.pin.on);
  const current = active[index % Math.max(1, active.length)];
  const opened = pins.find(v => identity(v.pin) === selected);
  const toggle = (pin: RoomPin) => { setHistory(false); setSelected(null); onToggle(pin); };
  if (!pins.length) return null;
  return <>
    <div className="flex h-11 min-w-0 shrink-0 items-center gap-1 border-b border-border bg-cheese/5 px-3">
      {current ? <Button variant="ghost" className="h-9 min-w-0 flex-1 justify-start gap-2 rounded-none border-l-2 border-cheese px-2 text-left" onClick={() => setSelected(identity(current.pin))} aria-label="Show pinned message">
        <Pin className="h-4 w-4 shrink-0 text-cheese" aria-hidden />
        <span className="min-w-0 truncate text-xs"><span className="font-semibold text-cheese">{nameFor(current.pin.author)}</span><span className="ml-2 text-foreground">{current.snippet}</span></span>
      </Button> : <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">No active pinned message</span>}
      {active.length > 1 && <>
        <span className="shrink-0 text-[10px] text-muted-foreground">{index % active.length + 1}/{active.length}</span>
        <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" aria-label="Previous pinned message" title="Previous pinned message" onClick={() => setIndex(i => (i + active.length - 1) % active.length)}><ChevronLeft className="h-3.5 w-3.5" /></Button>
        <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" aria-label="Next pinned message" title="Next pinned message" onClick={() => setIndex(i => (i + 1) % active.length)}><ChevronRight className="h-3.5 w-3.5" /></Button>
      </>}
      {canManage && current && <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" aria-label="Unpin message" title="Unpin message" disabled={busy} onClick={() => toggle(current.pin)}><PinOff className="h-3.5 w-3.5" /></Button>}
      <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0 text-cheese" aria-label="Pinned message history" title="Pinned message history" onClick={() => setHistory(true)}><List className="h-4 w-4" /></Button>
    </div>
    <Dialog open={history} onOpenChange={setHistory}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>📌 Pinned messages</DialogTitle><DialogDescription>Current and past pins</DialogDescription></DialogHeader>
        <ol className="max-h-[60vh] space-y-1 overflow-y-auto">
          {pins.map(v => <li key={identity(v.pin)} className="flex min-w-0 items-center gap-2 border-b border-border py-2">
            <Button variant="ghost" className="h-auto min-w-0 flex-1 flex-col items-start gap-1 px-2 text-left" onClick={() => { setHistory(false); setSelected(identity(v.pin)); }}>
              <span className="max-w-full truncate text-xs font-semibold text-cheese">{nameFor(v.pin.author)} · {v.pin.on ? 'Pinned' : 'Unpinned'}</span>
              <span className="max-w-full truncate text-sm">{v.snippet}</span>
              <span className="max-w-full whitespace-normal text-[10px] font-normal text-muted-foreground">{v.pin.on ? 'Pinned' : 'Unpinned'} by {nameFor(v.pin.by)} · {new Date(v.pin.at).toLocaleString()}</span>
            </Button>
            {canManage && (v.pin.on || v.message) && <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" disabled={busy} aria-label={v.pin.on ? 'Unpin this message' : 'Re-pin this message'} title={v.pin.on ? 'Unpin' : 'Re-pin'} onClick={() => toggle(v.pin)}>{v.pin.on ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}</Button>}
          </li>)}
        </ol>
      </DialogContent>
    </Dialog>
    <Dialog open={!!opened} onOpenChange={open => { if (!open) setSelected(null); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>📌 {opened && nameFor(opened.pin.author)}</DialogTitle><DialogDescription>{opened && new Date(opened.pin.messageTime).toLocaleString()}</DialogDescription></DialogHeader>
        {opened && <>
          <CryptMessageBoundary key={identity(opened.pin)} inline>
            {opened.message ? <ol className="max-h-[60vh] overflow-y-auto">{renderMessage(opened.message)}</ol> : <p className="text-sm text-muted-foreground">{opened.hidden ? 'Message hidden by moderation' : 'The original message is not in the loaded history.'}</p>}
          </CryptMessageBoundary>
          <div className="flex flex-wrap justify-end gap-2">
            {!opened.hidden && !opened.message && onLoadOlder && <Button variant="outline" disabled={loading} onClick={onLoadOlder}>{loading ? 'Loading…' : 'Load older messages'}</Button>}
            {opened.message && <Button variant="outline" onClick={() => { if (opened.message && onJump(opened.message)) setSelected(null); }}><ArrowDownToLine className="mr-2 h-4 w-4" />Jump to message</Button>}
            {canManage && (opened.pin.on || opened.message) && <Button variant="outline" disabled={busy} onClick={() => toggle(opened.pin)}>{opened.pin.on ? 'Unpin' : 'Re-pin'}</Button>}
          </div>
        </>}
      </DialogContent>
    </Dialog>
  </>;
}