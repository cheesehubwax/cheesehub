import { describe, expect, it } from 'vitest';
import { canRequestRejoin, departedRoom, leftSinceRoomKey } from '@/lib/cryptRejoin';
import { deriveInviteGroups, type InviteGroup } from '@/lib/cryptInviteGroups';
import type { RoomModeration } from '@/lib/cryptModeration';
import { roomRequestOutcomes } from '@/lib/cryptRooms';

const invite: InviteGroup = { id: '00112233445566ff', creator: 'alice', created: 1, name: 'Room', members: [{ account: 'alice', publicKey: 'owner' }, { account: 'bob', publicKey: 'member' }] };
const view = deriveInviteGroups([], { [invite.id]: invite }, 'bob', { [invite.id]: { status: 'left', at: 2 } })[0];
const state: RoomModeration = { listed: true, protected: ['alice'], bans: {}, mutes: {}, admins: [], collapses: {} };

describe('owner readmission request eligibility', () => {
  it('permits former members to request owner approval', () => expect(canRequestRejoin(view, 'bob', state, 1000)).toBe(true));
  it('never admits a newcomer using someone else’s retained invite', () => expect(canRequestRejoin(view, 'carol', state, 1000)).toBe(false));
  it('does not bypass a ban', () => expect(canRequestRejoin(view, 'bob', { ...state, bans: { bob: 500 } }, 1000)).toBe(false));
  it('does not bypass an active mute and permits a request after expiry', () => {
    const muted = { ...state, mutes: { bob: [{ from: 500, until: 1500 }] } };
    expect(canRequestRejoin(view, 'bob', muted, 1000)).toBe(false);
    expect(canRequestRejoin(view, 'bob', muted, 1500)).toBe(true);
  });
  it('does not rejoin already joined or merely invited members', () => {
    expect(canRequestRejoin({ ...view, status: 'joined' }, 'bob', state, 1000)).toBe(false);
    expect(canRequestRejoin({ ...view, status: 'invited' }, 'bob', state, 1000)).toBe(false);
  });
});

describe('requests across a departure', () => {
  const request = { id: invite.id, creator: 'alice', publicKey: 'owner', time: 1000 };
  it.each([999, 1000])('consumes a request at %s when leaving at 1000', time => {
    expect(roomRequestOutcomes({ [invite.id]: { ...request, time } }, [], 'bob', new Set(), { [invite.id]: 1000 })).toEqual({});
  });
  it('keeps a fresh rejoin pending without treating retained keys as owner approval', () => {
    expect(roomRequestOutcomes({ [invite.id]: { ...request, time: 1001 } }, [], 'bob', new Set(), { [invite.id]: 1000 })).toEqual({ [invite.id]: 'pending' });
  });
  it('does not consume another room’s pending request', () => {
    expect(roomRequestOutcomes({ [invite.id]: request }, [], 'bob', new Set(), { other: 1000 })).toEqual({ [invite.id]: 'pending' });
  });
});
describe('rooms I left or was removed from', () => {
  it('hides a room I left', () => expect(departedRoom(view, 'bob', state)).toBe(true));
  it('hides a room I was removed from, even while still joined', () => expect(departedRoom({ ...view, status: 'joined' }, 'bob', { ...state, bans: { bob: 500 } })).toBe(true));
  it('keeps joined, invited and merely muted rooms', () => {
    expect(departedRoom({ ...view, status: 'joined' }, 'bob', state)).toBe(false);
    expect(departedRoom({ ...view, status: 'invited' }, 'bob', state)).toBe(false);
    expect(departedRoom({ ...view, status: 'joined' }, 'bob', { ...state, mutes: { bob: [{ from: 0, until: 9e15 }] } })).toBe(false);
  });
});

describe('owner room key change after a departure', () => {
  const leaves = [{ from: 'bob', time: 1000 }, { from: 'carol', time: 400 }];
  it('names a member who left after the current key was issued', () => expect(leftSinceRoomKey(leaves, ['bob', 'carol'], 500)).toEqual(['bob']));
  it('counts a departure at the moment the key was issued', () => expect(leftSinceRoomKey(leaves, ['bob'], 1000)).toEqual(['bob']));
  it('is settled once a newer key exists', () => expect(leftSinceRoomKey(leaves, ['bob', 'carol'], 1001)).toEqual([]));
  it('ignores a member who has since been readmitted', () => expect(leftSinceRoomKey(leaves, ['carol'], 500)).toEqual([]));
  it('names each member once', () => expect(leftSinceRoomKey([...leaves, { from: 'bob', time: 1200 }], ['bob'], 500)).toEqual(['bob']));
});
