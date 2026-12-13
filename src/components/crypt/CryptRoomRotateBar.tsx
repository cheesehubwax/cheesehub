import { Button } from '@/components/ui/button';

/**
 * Owner-only notice: someone left while holding the current shared room key, so new messages stay readable
 * to them until the key changes. Presentational; the Messenger sends the new key to the remaining members.
 */
export function CryptRoomRotateBar({ names, cost, busy, onRotate }: { names: string[]; cost?: string; busy: boolean; onRotate: () => void }) {
  const who = names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]} and ${names.length - 1} others`;
  return <div role="status" aria-label="Room key change needed" className="mx-4 mt-2 flex flex-wrap items-center gap-2 rounded-md border border-cheese/40 bg-cheese/10 px-3 py-2 text-xs">
    <span className="min-w-0 flex-1 break-words"><span className="font-semibold text-cheese">🔑 {who} left this room</span> and still {names.length === 1 ? 'holds' : 'hold'} the current room key.
      {cost ? ' Change the key so new messages can no longer be opened with it.' : ' The key can be changed once another member is in the room.'}</span>
    {cost && <Button size="sm" disabled={busy} className="h-7 bg-cheese text-primary-foreground hover:bg-cheese/90" onClick={onRotate}>Change room key ({cost})</Button>}
  </div>;
}
