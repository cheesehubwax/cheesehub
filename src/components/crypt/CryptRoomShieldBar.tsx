import { Button } from '@/components/ui/button';
import { CryptDontShowAgain } from '@/components/crypt/CryptDontShowAgain';

export type RoomShieldView =
  | { role: 'member'; upgraded: boolean; linked: boolean; waitingOwner: boolean; hasKey: boolean; cost: string }
  | { role: 'owner'; upgraded: boolean; members: number; linked: number; waiting: number; batch: number; hasKey: boolean; cost: string };

/**
 * Status line for a room that requires Quantum Shield: what still has to happen before the shielded room key
 * reaches this member, or before the owner has shielded everyone. Presentational; nothing shows once done.
 */
export function CryptRoomShieldBar({ view, busy, onUpgrade, onAct }: { view: RoomShieldView; busy: boolean; onUpgrade: () => void; onAct: () => void }) {
  let text: string, action: { label: string; run: () => void } | null = null;
  if (!view.upgraded) {
    text = view.role === 'owner'
      ? 'This room requires Quantum Shield, but your key on this device has no post-quantum key. Upgrade it (free) to shield members.'
      : 'This room requires Quantum Shield. Upgrade your key (free) to keep reading and sending here.';
    action = { label: 'Upgrade now', run: onUpgrade };
  } else if (view.role === 'member') {
    if (view.hasKey) return null;
    if (view.linked) text = 'This room requires Quantum Shield. Waiting for the owner to send you the shielded room key.';
    else if (view.waitingOwner) text = 'Your shield key was sent. Waiting for the owner to approve it; until then you cannot read or send new messages here.';
    else { text = 'This room requires Quantum Shield. Send the owner your shield key so they can send you the room key.'; action = { label: `Send shield key (${view.cost})`, run: onAct }; }
  } else if (view.batch > 0) {
    text = `${view.waiting} member${view.waiting === 1 ? '' : 's'} sent a shield key and cannot read or send new messages until you approve.`;
    action = { label: `Shield ${view.batch === view.waiting ? (view.batch === 1 ? 'them' : `all ${view.batch}`) : `next ${view.batch}`} (${view.cost})`, run: onAct };
  } else if (!view.hasKey) {
    if (view.linked > 0) { text = 'This room has no shielded room key yet, so nobody can send messages.'; action = { label: `Start shielded room key (${view.cost})`, run: onAct }; }
    else text = 'Nobody here has a Quantum Shield link with you yet. Members can send their shield key from this room; new join requests include it.';
  } else if (view.linked < view.members) {
    text = `${view.linked} of ${view.members} members are shielded. The others cannot read or send new messages until they send their shield key.`;
  } else return null;
  return <div role="status" aria-label="Quantum Shield room status" className="mx-4 mt-2 flex flex-wrap items-center gap-2 rounded-md border border-cheese/40 bg-cheese/10 px-3 py-2 text-xs">
    <span className="min-w-0 flex-1"><span className="font-semibold text-cheese">⚛️ Quantum Shield (experimental):</span> {text}</span>
    {action && <Button size="sm" disabled={busy} className="h-7 bg-cheese text-primary-foreground hover:bg-cheese/90" onClick={action.run}>{action.label}</Button>}
  </div>;
}

/** Shown above the message box in a Quantum Shield room: what the shield does not cover. */
export function QuantumVoiceNotice({ onNever }: { onNever: () => void }) {
  return <div role="note" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-4 py-1.5 text-[11px] text-muted-foreground">
    <span className="min-w-0 flex-1">⚛️ Text and reactions here use the shielded room key. <span className="font-semibold">Voice notes are not covered by Quantum Shield</span> and travel with ordinary encryption.</span>
    <CryptDontShowAgain checked={false} onChange={on => { if (on) onNever(); }} />
  </div>;
}
