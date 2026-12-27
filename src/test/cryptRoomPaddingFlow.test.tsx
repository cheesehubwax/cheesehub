import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Session } from '@wharfkit/session';
import { generateKey, encryptMemo, decryptMemo, PART_BODY_BYTES, type ChainMemo } from '@/lib/cheeseCrypt';
import { encodeRoomKeyControl, encodeRoomPad, encodeNotice, parseCg2, saveInvites } from '@/lib/cryptInviteGroups';
import { encodeListing } from '@/lib/cryptRooms';
import { newRoomKeyBytes, sealRoomText } from '@/lib/cryptRoomKey';
import { chatPadding, loadFootprint, PAD_LIMIT_WARNING, PAD_ROOM_DEFAULT_WARNING } from '@/lib/cryptStealth';
import { saveKey } from './cryptLockedFixture';
import { Messenger } from '@/pages/CheeseCrypt';

const calls = vi.hoisted(() => ({ fetch: vi.fn(), rooms: vi.fn(), transact: vi.fn() }));
vi.mock('@/context/WaxContext', () => ({ useWax: vi.fn() }));
vi.mock('@/hooks/useWaxTransaction', () => ({ useWaxTransaction: () => ({ executeTransaction: calls.transact }) }));
vi.mock('@/lib/cheeseCrypt', async original => ({ ...await original<typeof import('@/lib/cheeseCrypt')>(), fetchMessages: calls.fetch,
  fetchContractStream: async (_a: string, cursor: number) => ({ rows: await calls.fetch(), cursor, complete: true }),
  fetchMessageDelta: async (_a: string, cursor: number) => ({ rows: await calls.fetch(), cursor, complete: true }),
  fetchRoomStream: async () => [], lookupPublishedKey: async () => null, fetchRoomMemos: calls.rooms }));
vi.mock('@/lib/cryptVault', async original => ({ ...await original<typeof import('@/lib/cryptVault')>(), recallVault: async () => null }));

const alice = generateKey('alice'), bob = generateKey('bob');
const id = '00112233445566ff';
const rk = { room: id, epoch: 1, key: newRoomKeyBytes(), since: 100 };
const history: ChainMemo[] = [];
const room = { id, name: 'Test room', creator: 'alice', created: 1, publicRoom: true, members: [alice, bob].map(k => ({ account: k.account, publicKey: k.publicKey })) };
const mount = (account: string) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <Messenger account={account} session={{ actor: account, walletPlugin: { id: 'anchor' }, permissionLevel: { actor: account, permission: 'active' } } as unknown as Session} />
</QueryClientProvider>);
const over = 'a'.repeat(PART_BODY_BYTES * 10 + 1);

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); vi.clearAllMocks(); history.length = 0;
  history.push({ txId: 'key', time: 100, from: 'alice', to: 'bob', quantity: '', memo: encryptMemo(encodeRoomKeyControl(id, 1, rk.key), bob.publicKey, alice.secretKey) },
    { txId: 'join', time: 101, from: 'bob', to: 'alice', quantity: '', memo: encryptMemo(encodeNotice('joined', id), alice.publicKey, bob.secretKey) },
    ...sealRoomText(rk, 'bob', 'Earlier shared message').map(memo => ({ txId: 'msg', time: 200, from: 'bob', to: 'eosio.null', quantity: '', memo })));
  calls.fetch.mockImplementation(async () => [...history]);
  calls.rooms.mockResolvedValue([{ txId: 'listing', time: 1, from: 'alice', to: 'eosio.null', quantity: '80.0000 CHEESE',
    memo: encodeListing({ id, name: 'Test room', topic: '', tags: [], publicKey: alice.publicKey, members: 1 }) }]);
  calls.transact.mockImplementation(async (actions: { data: { from: string; to: string; memo: string; quantity: string } }[]) => {
    history.push(...actions.filter(a => a.data.to === 'bob').map(a => ({ ...a.data, txId: `sent${history.length}`, time: 300 + history.length })));
    return { success: true, txId: 'sent' };
  });
});

it('owner makes padding the room default with a private notice to members, then can stop it', async () => {
  const user = userEvent.setup();
  await saveKey(alice); saveInvites('alice', { [id]: room });
  mount('alice');
  await user.click(await screen.findByRole('button', { name: /Test room/ }));
  await screen.findByText('Earlier shared message');
  expect(screen.queryByText(/📏 Padded/)).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Group options' }));
  await user.click(await screen.findByRole('menuitem', { name: '📏 Pad messages by default' }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
  const sent = calls.transact.mock.calls[0][0] as { data: { to: string; memo: string } }[];
  expect(sent.every(a => a.data.to !== 'eosio.null' || !a.data.memo.startsWith('CRYPTROOM1:'))).toBe(true);
  expect(parseCg2(decryptMemo(sent.find(a => a.data.to === 'bob')!.data.memo, bob.publicKey, alice.secretKey))).toEqual({ kind: 'roompad', id, on: true });
  await screen.findByText('📏 Padded (room default)');
  await user.click(screen.getByRole('button', { name: 'Group options' }));
  await user.click(await screen.findByRole('menuitem', { name: '📏 Stop padding by default' }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(2));
  const stop = (calls.transact.mock.calls[1][0] as { data: { to: string; memo: string } }[]).find(a => a.data.to === 'bob')!;
  expect(parseCg2(decryptMemo(stop.data.memo, bob.publicKey, alice.secretKey))).toEqual({ kind: 'roompad', id, on: false });
  await waitFor(() => expect(screen.queryByText(/📏 Padded/)).toBeNull());
});

it('a member is padded by the room default, is told why at the 10-part limit, and can switch it off for themselves', async () => {
  const user = userEvent.setup();
  await saveKey(bob); saveInvites('bob', { [id]: room });
  history.push({ txId: 'pad', time: 250, from: 'alice', to: 'bob', quantity: '', memo: encryptMemo(encodeRoomPad(id, true), bob.publicKey, alice.secretKey) });
  mount('bob');
  await user.click(await screen.findByRole('button', { name: /Test room/ }));
  await screen.findByText('📏 Padded (room default)');
  const box = screen.getByPlaceholderText('Message group');
  fireEvent.change(box, { target: { value: 'x'.repeat(300) } });
  await screen.findByText(/\+ 1 filler/);
  fireEvent.change(box, { target: { value: over } });
  expect(await screen.findByRole('alert')).toHaveTextContent(PAD_ROOM_DEFAULT_WARNING);
  expect(screen.getByRole('button', { name: /^Send$/ })).toBeDisabled();
  // Switch it off for this room only: the limit returns to 20 parts and nothing is sent to anyone.
  await user.click(screen.getByRole('button', { name: 'Group options' }));
  await user.click(await screen.findByRole('menuitem', { name: '🛡️ Privacy' }));
  fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: /Pad message sizes/ }));
  await waitFor(() => expect(chatPadding(loadFootprint(), 'bob', `group:${id}`, true)).toEqual({ on: false, byRoom: false }));
  // The menu is still open (the page behind it is hidden from role queries), so match the visible text.
  await waitFor(() => expect(screen.queryByText(PAD_ROOM_DEFAULT_WARNING)).toBeNull());
  expect(screen.queryByText(/📏 Padded/)).toBeNull();
  expect(screen.getByRole('button', { name: /^Send$/, hidden: true })).not.toBeDisabled();
  expect(calls.transact).not.toHaveBeenCalled();
  // Switching it back on is this member's own choice, so the plain wording returns.
  fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: /Pad message sizes/ }));
  expect(await screen.findByText(PAD_LIMIT_WARNING)).toBeInTheDocument();
  expect(screen.queryByText(PAD_ROOM_DEFAULT_WARNING)).toBeNull();
  expect(screen.getByRole('button', { name: /^Send$/, hidden: true })).toBeDisabled();
  expect(screen.getByText('📏 Padded')).toBeInTheDocument();
});
