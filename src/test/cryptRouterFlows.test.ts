import { describe, expect, it } from 'vitest';
import { buildCryptFeeActions, buildSendMessageActions, encryptBytesMemo, expandRouterActions, generateKey, MESSAGE_FEE_QUANTITY, RETIRED_AUDIO_MARK, routeCryptActions } from '@/lib/cheeseCrypt';
import { decodeConversations } from '@/lib/cryptGroups';
import { buildJoinRequestActions, collectJoinRequests, decodeRoomEvents, joinMemoKey } from '@/lib/cryptRooms';

const alice = generateKey('alice'), bob = generateKey('bob');
const auth = [{ actor: alice.account, permission: 'active' }];
const roomId = '00112233445566ff';
type RoutedAction = { account: string; name: string; authorization: unknown; data: { quantity?: string; sender?: string; parts?: number; copies?: { to: string; memo: string }[] } };
const routed = (actions: unknown[]) => routeCryptActions(actions) as RoutedAction[];
const history = (actions: RoutedAction[], index = 0) => expandRouterActions(`tx${index}`, 1000 + index, actions.map(act => ({ act })));

describe('live router-compatible join flow and the retired voice format', () => {
  it('routes a 0.0101 CHEESE join/rejoin and retains its scoped key without publishing', () => {
    const direct = buildJoinRequestActions(alice, bob.account, bob.publicKey, roomId, auth, 'Please admit me');
    const out = routed(direct);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ account: 'cheeseburger', data: { to: 'crypt.cheese', quantity: '0.0101 CHEESE' } });
    expect(out[1]).toMatchObject({ account: 'crypt.cheese', name: 'sendmsg', authorization: auth, data: { sender: 'alice', parts: 1, copies: [{ to: 'bob', memo: direct[0].data.memo }] } });
    expect(joinMemoKey(out[1].data.copies?.[0].memo ?? '')).toBe(alice.publicKey);
    const rows = history(out);
    const events = decodeRoomEvents(rows, bob, {});
    expect(collectJoinRequests(events, bob.account, new Set([roomId]), { [roomId]: ['bob'] }, [], {})).toEqual([
      { groupId: roomId, from: 'alice', publicKey: alice.publicKey, time: 1000, note: 'Please admit me' },
    ]);
    expect(decodeRoomEvents(rows, alice, { bob: bob.publicKey })[0]?.control).toEqual(events[0]?.control);
  });

  it('never shows or assembles a memo in the retired voice-note format, even when it arrives through the router', () => {
    expect(RETIRED_AUDIO_MARK).toBe(0x03);
    // A well-formed part of the old format: marker, 6-char id, index 0 of 2, no flags, then payload bytes.
    const old = (index: number) => Uint8Array.from([0x03, ...'abcdef'.split('').map(ch => ch.charCodeAt(0)), 0, index, 0, 2, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const memos = [0, 1].map(i => encryptBytesMemo(old(i), bob.publicKey, alice.secretKey));
    const direct = [...buildSendMessageActions(alice.account, bob.account, memos, auth, false, false),
      ...memos.flatMap(() => buildCryptFeeActions(alice.account, MESSAGE_FEE_QUANTITY, auth))];
    const rows = history(routed(direct));
    expect(rows).toHaveLength(2);
    for (const [key, peers] of [[bob, { alice: alice.publicKey }], [alice, { bob: bob.publicKey }]] as const)
      expect(decodeConversations(rows, key, peers, 2000)).toEqual([]);
  });
});