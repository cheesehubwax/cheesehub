import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { createRef } from 'react';
import { CryptComposer } from '@/components/crypt/CryptComposer';
import { MAX_MESSAGE_BYTES, PART_BODY_BYTES, partCount, plaintextBytes } from '@/lib/cheeseCrypt';
import { assertPaddedParts, paddedMessageSize, PAD_LIMIT_WARNING } from '@/lib/cryptStealth';
import { inviteTextSize } from '@/lib/cryptInviteGroups';
import { encodeReply } from '@/lib/cryptReply';
import { encodeEdit } from '@/lib/cryptEdits';

const measure = (text: string, padded = true) => paddedMessageSize({ bytes: plaintextBytes(text), parts: partCount(text), maxBytes: MAX_MESSAGE_BYTES }, padded);

describe('padded message limit', () => {
  it('accepts exactly ten parts and rejects eleven, preserving twenty unpadded', () => {
    expect(measure('a'.repeat(PART_BODY_BYTES * 10))).toMatchObject({ maxBytes: PART_BODY_BYTES * 10, parts: 10, tooLong: false });
    expect(measure('a'.repeat(PART_BODY_BYTES * 10 + 1)).tooLong).toBe(true);
    expect(measure('a'.repeat(PART_BODY_BYTES * 20), false).tooLong).toBe(false);
    expect(measure('a'.repeat(PART_BODY_BYTES * 20 + 1), false).tooLong).toBe(true);
    expect(() => assertPaddedParts(10, true)).not.toThrow();
    expect(() => assertPaddedParts(11, true)).toThrow(PAD_LIMIT_WARNING);
    expect(() => assertPaddedParts(20, false)).not.toThrow();
  });
  it('counts UTF-8 parts rather than treating emoji as one byte', () => {
    expect(measure('😀'.repeat(340)).tooLong).toBe(false);
    expect(measure('😀'.repeat(341))).toMatchObject({ parts: 11, tooLong: true });
  });
  it('counts room, reply and edit wrappers inside the same limit', () => {
    const full = 'a'.repeat(PART_BODY_BYTES * 10);
    expect(paddedMessageSize(inviteTextSize('0123456789abcdef', full), true).tooLong).toBe(true);
    expect(paddedMessageSize(inviteTextSize('0123456789abcdef', full), false).tooLong).toBe(false);
    expect(measure(encodeReply({ author: 'bob.wam', time: 1000, quote: 'hello' }, full)).tooLong).toBe(true);
    expect(measure(encodeEdit('a'.repeat(64), full)).tooLong).toBe(true);
  });
  it('blocks Send and Schedule using the local draft even before the parent echoes it', () => {
    const send = vi.fn();
    render(<CryptComposer account="alice.wam" active="bob.wam" activeGroup={undefined} activeInvite={undefined}
      nameFor={x => x} replyingTo={null} setReplyingTo={() => {}} composerRef={createRef<HTMLTextAreaElement>()}
      text="hello" setText={() => {}} tooLong={false} bytes={5} maxBytes={MAX_MESSAGE_BYTES} parts={1} copies={1}
      measureDraft={measure} setAttachingNft={() => {}} busy={false} listHidden={false} agreed setAgreed={() => {}}
      totalCost="Free message" send={send} instantReady />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'a'.repeat(PART_BODY_BYTES * 10 + 1) } });
    expect(screen.getByRole('button', { name: /^Send$/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Schedule send' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(PAD_LIMIT_WARNING);
    fireEvent.click(screen.getByRole('button', { name: /^Send$/ }));
    expect(send).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'a'.repeat(PART_BODY_BYTES * 10) } });
    expect(screen.getByRole('button', { name: /^Send$/ })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: 'Schedule send' })).not.toBeDisabled();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});