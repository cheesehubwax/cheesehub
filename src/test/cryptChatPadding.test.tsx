import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { createRef } from 'react';
import { CryptComposer } from '@/components/crypt/CryptComposer';
import { MAX_MESSAGE_BYTES, PART_BODY_BYTES, partCount, plaintextBytes } from '@/lib/cheeseCrypt';
import {
  assertPaddedParts, chatPadding, loadFootprint, normalizeFootprint, padChoice, paddedMessageSize, PAD_LIMIT_WARNING,
  PAD_ROOM_DEFAULT_WARNING, PAD_TEXT, saveFootprint, setChatPad,
} from '@/lib/cryptStealth';
import { encodeRoomPad, parseCg2, type Cg2Event, type InviteGroup } from '@/lib/cryptInviteGroups';
import { collectRoomPadDefaults } from '@/lib/cryptRoomKey';

const ROOM = '0123456789abcdef';
const CHAT = `group:${ROOM}`;

describe('per-chat size padding', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

  it('is off until chosen and never leaks from one chat to another', () => {
    expect(chatPadding(loadFootprint(), 'alice.wam', 'bob.wam')).toEqual({ on: false, byRoom: false });
    saveFootprint(setChatPad(loadFootprint(), 'alice.wam', 'bob.wam', true));
    const held = loadFootprint();
    expect(chatPadding(held, 'alice.wam', 'bob.wam')).toEqual({ on: true, byRoom: false });
    expect(chatPadding(held, 'alice.wam', 'carol.wam').on).toBe(false);
    expect(chatPadding(held, 'bob.wam', 'alice.wam').on).toBe(false);
    expect(chatPadding(held, 'alice.wam', CHAT).on).toBe(false);
  });
  it('does not carry over the earlier all-chats switch and drops malformed entries', () => {
    expect(normalizeFootprint({ stealth: {}, pad: true }).pad).toEqual({});
    expect(normalizeFootprint({ pad: { 'alice.wam|bob.wam': 'on', [`alice.wam|${CHAT}`]: 'off', 'alice.wam|group:xyz': 'on', 'BAD|bob.wam': 'on', 'alice.wam|carol.wam': 'yes' } }).pad)
      .toEqual({ 'alice.wam|bob.wam': 'on', [`alice.wam|${CHAT}`]: 'off' });
  });
  it('follows the room default only until this device chooses for that room', () => {
    const none = loadFootprint();
    expect(chatPadding(none, 'alice.wam', CHAT, true)).toEqual({ on: true, byRoom: true });
    expect(chatPadding(none, 'alice.wam', CHAT, false)).toEqual({ on: false, byRoom: false });
    const off = setChatPad(none, 'alice.wam', CHAT, false);
    expect(padChoice(off, 'alice.wam', CHAT)).toBe('off');
    expect(chatPadding(off, 'alice.wam', CHAT, true)).toEqual({ on: false, byRoom: false });
    const on = setChatPad(none, 'alice.wam', CHAT, true);
    expect(chatPadding(on, 'alice.wam', CHAT, true)).toEqual({ on: true, byRoom: false });
    expect(chatPadding(on, 'alice.wam', CHAT, false)).toEqual({ on: true, byRoom: false });
  });
});

describe('room padding default notice', () => {
  const g: InviteGroup = { id: ROOM, name: 'Room', creator: 'owner.wam', created: 1, publicRoom: true,
    members: [{ account: 'owner.wam', publicKey: 'OWNERKEY' }, { account: 'alice.wam', publicKey: 'ALICEKEY' }, { account: 'mallory.wam', publicKey: 'MALKEY' }] };
  const invites = { [ROOM]: g };
  const ev = (from: string, to: string, time: number, on: boolean, usedKey: string): Cg2Event =>
    ({ key: `${from}:${to}:${time}`, txId: `tx${time}`, time, from, to, usedKey, control: { kind: 'roompad', id: ROOM, on } });

  it('round-trips, and a filler part is still not a control', () => {
    expect(parseCg2(encodeRoomPad(ROOM, true))).toEqual({ kind: 'roompad', id: ROOM, on: true });
    expect(parseCg2(encodeRoomPad(ROOM, false))).toEqual({ kind: 'roompad', id: ROOM, on: false });
    expect(parseCg2(`\u0002CG2:roompad:${JSON.stringify({ i: ROOM, e: 'yes' })}`)).toBeNull();
    expect(() => encodeRoomPad('nope', true)).toThrow();
    expect(parseCg2(PAD_TEXT)).toBeNull();
  });
  it('accepts only the owner, opened with the right member key', () => {
    expect(collectRoomPadDefaults([ev('owner.wam', 'alice.wam', 10, true, 'OWNERKEY')], invites, 'alice.wam')).toEqual({ [ROOM]: true });
    expect(collectRoomPadDefaults([ev('mallory.wam', 'alice.wam', 10, true, 'MALKEY')], invites, 'alice.wam')).toEqual({});
    expect(collectRoomPadDefaults([ev('owner.wam', 'alice.wam', 10, true, 'MALKEY')], invites, 'alice.wam')).toEqual({});
    expect(collectRoomPadDefaults([ev('owner.wam', 'mallory.wam', 10, true, 'OWNERKEY')], invites, 'alice.wam')).toEqual({});
    expect(collectRoomPadDefaults([ev('owner.wam', 'alice.wam', 10, true, 'OWNERKEY')], {}, 'alice.wam')).toEqual({});
  });
  it('shows the owner their own outgoing default, and the newest notice wins in any order', () => {
    expect(collectRoomPadDefaults([ev('owner.wam', 'alice.wam', 10, true, 'ALICEKEY')], invites, 'owner.wam')).toEqual({ [ROOM]: true });
    const on = ev('owner.wam', 'alice.wam', 10, true, 'OWNERKEY'), off = ev('owner.wam', 'alice.wam', 20, false, 'OWNERKEY'), again = ev('owner.wam', 'alice.wam', 30, true, 'OWNERKEY');
    expect(collectRoomPadDefaults([on, off], invites, 'alice.wam')).toEqual({ [ROOM]: false });
    expect(collectRoomPadDefaults([off, on], invites, 'alice.wam')).toEqual({ [ROOM]: false });
    expect(collectRoomPadDefaults([again, off, on], invites, 'alice.wam')).toEqual({ [ROOM]: true });
  });
});

describe('ten-part warning under a room default', () => {
  const measure = (byRoom: boolean) => (text: string) => paddedMessageSize({ bytes: plaintextBytes(text), parts: partCount(text), maxBytes: MAX_MESSAGE_BYTES }, true, byRoom);
  const over = 'a'.repeat(PART_BODY_BYTES * 10 + 1);

  it('says padding is on by default in the room and can be switched off', () => {
    expect(PAD_ROOM_DEFAULT_WARNING).toContain(PAD_LIMIT_WARNING);
    expect(PAD_ROOM_DEFAULT_WARNING).toMatch(/on by default in this room/);
    expect(PAD_ROOM_DEFAULT_WARNING).toMatch(/switch it off/);
    expect(measure(true)(over)).toMatchObject({ tooLong: true, warning: PAD_ROOM_DEFAULT_WARNING });
    expect(measure(false)(over)).toMatchObject({ tooLong: true, warning: PAD_LIMIT_WARNING });
    expect(() => assertPaddedParts(11, true, true)).toThrow(PAD_ROOM_DEFAULT_WARNING);
    expect(() => assertPaddedParts(11, true)).toThrow(PAD_LIMIT_WARNING);
    expect(() => assertPaddedParts(11, false, true)).not.toThrow();
  });
  it('still blocks Send and Schedule and shows the room wording in the message box', () => {
    const send = vi.fn();
    render(<CryptComposer account="alice.wam" active={CHAT} activeGroup={undefined} activeInvite={undefined}
      nameFor={x => x} replyingTo={null} setReplyingTo={() => {}} composerRef={createRef<HTMLTextAreaElement>()}
      text="hello" setText={() => {}} tooLong={false} bytes={5} maxBytes={MAX_MESSAGE_BYTES} parts={1} copies={1}
      measureDraft={measure(true)} setAttachingNft={() => {}} busy={false} listHidden={false} agreed setAgreed={() => {}}
      totalCost="Free message" send={send} instantReady />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: over } });
    expect(screen.getByRole('alert')).toHaveTextContent(PAD_ROOM_DEFAULT_WARNING);
    expect(screen.getByRole('button', { name: /^Send$/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Schedule send' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /^Send$/ }));
    expect(send).not.toHaveBeenCalled();
  });
});
