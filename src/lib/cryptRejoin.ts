import type { InviteGroupView } from '@/lib/cryptInviteGroups';
import { restrictedAt, type RoomModeration } from '@/lib/cryptModeration';

/** Retained keys permit requesting owner approval, never direct self-rejoin. */
export function canRequestRejoin(view: InviteGroupView | undefined, account: string, state: RoomModeration | undefined, now: number) {
  return !!view && view.status === 'left' && view.invite.members.some(m => m.account === account)
    && !restrictedAt(state, account, now);
}
/** A group I left, or a room I was removed from: gone from my Groups and no longer drawn; stored history and keys stay. */
export function departedRoom(view: InviteGroupView, account: string, state: RoomModeration | undefined) {
  return view.status === 'left' || (!view.isCreator && state?.bans[account] !== undefined);
}

/**
 * Members who left at or after the current shared room key was issued and are still out. They keep that key,
 * so the owner is asked to change it; a readmitted member holds it legitimately and is not named.
 */
export function leftSinceRoomKey(leaves: readonly { from: string; time: number }[], stillLeft: readonly string[], keySince: number): string[] {
  return [...new Set(leaves.filter(n => n.time >= keySince && stillLeft.includes(n.from)).map(n => n.from))];
}
