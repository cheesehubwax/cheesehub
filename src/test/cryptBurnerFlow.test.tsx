import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Session } from '@wharfkit/session';
import { generateKey, encryptMemo, decryptMemo, saveContact, type ChainMemo, type MessagingKey } from '@/lib/cheeseCrypt';
import { deriveBurnerSession, encodeBurnerAccept, encodeBurnerRequest, newBurnerKeyPair, openBurnerMemo, parseBurnerNotice, sealBurnerMemo } from '@/lib/cryptBurner';
import { burnerPending, burnerSession, clearBurner } from '@/lib/cryptBurnerState';
import type { MaskedKey } from '@/lib/cryptMaskedKey';
import { saveKey } from './cryptLockedFixture';
import { Messenger } from '@/pages/CheeseCrypt';

const calls = vi.hoisted(() => ({ fetch: vi.fn(), transact: vi.fn() }));
vi.mock('@/context/WaxContext', () => ({ useWax: vi.fn() }));
vi.mock('@/hooks/useWaxTransaction', () => ({ useWaxTransaction: () => ({ executeTransaction: calls.transact }) }));
vi.mock('@/lib/cheeseCrypt', async original => ({ ...await original<typeof import('@/lib/cheeseCrypt')>(),
  fetchMessages: calls.fetch, fetchRoomMemos: async () => [], fetchRoomStream: async () => [], lookupPublishedKey: async () => null,
  fetchContractStream: async (_a: string, cursor: number) => ({ rows: await calls.fetch(), cursor, complete: true }),
  fetchMessageDelta: async (_a: string, cursor: number) => ({ rows: await calls.fetch(), cursor, complete: true }),
}));
vi.mock('@/lib/cryptVault', async original => ({ ...await original<typeof import('@/lib/cryptVault')>(), recallVault: async () => null }));

let alice: MessagingKey, bob: MessagingKey;
let history: ChainMemo[];
let clock: number;
type DirectAction = { data: { from: string; to: string; memo: string; quantity: string } };
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <Messenger account="alice" session={{ actor: 'alice', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'alice', permission: 'active' } } as unknown as Session} />
</QueryClientProvider>);
const fromBob = (text: string): ChainMemo => { clock += 1000; return { from: 'bob', to: 'alice', time: clock, txId: clock.toString(16).padStart(64, '0'), quantity: '', memo: encryptMemo(text, alice.publicKey, bob.secretKey) }; };
const refresh = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Refresh messages' }));
  await user.click(await screen.findByRole('button', { name: 'OK' }));
};
/** What Bob reads from Alice's newest transfer with his long-term key. */
const bobReads = () => decryptMemo(history[history.length - 1].memo, alice.publicKey, bob.secretKey);

beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks(); clearBurner();
  alice = generateKey('alice'); bob = generateKey('bob');
  history = []; clock = Date.now() - 60_000;
  await saveKey(alice); saveContact('alice', 'bob', bob.publicKey);
  calls.fetch.mockImplementation(async () => [...history]);
  calls.transact.mockImplementation(async (actions: DirectAction[]) => {
    clock += 1000;
    const txId = clock.toString(16).padStart(64, '0');
    history.push(...actions.filter(a => a.data.to === 'bob').map(a => ({ ...a.data, txId, time: clock })));
    return { success: true, txId };
  });
});

/** Bob's side of the handshake for the request Alice just sent. */
function bobAccepts(): MaskedKey {
  const request = parseBurnerNotice(bobReads());
  if (request?.kind !== 'request') throw new Error('No burner request');
  const eph = newBurnerKeyPair();
  const made = deriveBurnerSession({ sid: request.sid, iAmInitiator: false, myEphSecret: eph.secret, mySecret: bob.secretKey,
    initiator: { account: 'alice', publicKey: alice.publicKey, ephPub: request.ephPub }, responder: { account: 'bob', publicKey: bob.publicKey, ephPub: eph.publicKey } });
  history.push(fromBob(encodeBurnerAccept(request.sid, eph.publicKey, made.tag)));
  return made.key;
}

it('starts after the friend accepts, sends text only the session key opens, and shreds it on End', async () => {
  const user = userEvent.setup(); mount();
  await user.click(await screen.findByRole('button', { name: /^bob/ }));
  await user.click(screen.getByRole('button', { name: 'Private chat options' }));
  await user.click(await screen.findByRole('menuitem', { name: '🔥 Start burner session' }));
  // The explanation comes first; nothing is sent until it is confirmed.
  expect(calls.transact).not.toHaveBeenCalled();
  await user.click(await screen.findByRole('button', { name: 'Send request' }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
  expect(parseBurnerNotice(bobReads())?.kind).toBe('request');
  await screen.findByText(/Burner session request sent\. Waiting for bob/);
  expect(burnerSession('alice', 'bob')).toBeNull();

  const bobKey = bobAccepts();
  await refresh(user);
  await screen.findByText('🔥 Burner session on.');
  expect(burnerPending('alice', 'bob')).toBeNull();
  // The handshake notices never show as chat messages.
  expect(screen.queryByText(/EPH1/)).toBeNull();

  fireEvent.change(screen.getByPlaceholderText('Message bob'), { target: { value: 'burn after reading' } });
  await user.click(screen.getByRole('button', { name: /^Send$/ }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(2));
  const sent = history[history.length - 1];
  expect(bobReads()).toBeNull(); // the long-term key does not open it
  expect(new TextDecoder().decode(openBurnerMemo(sent.memo, bobKey)!)).toBe('burn after reading');
  history.push({ ...fromBob('x'), memo: sealBurnerMemo('read once', bobKey) });
  await refresh(user);
  await screen.findByText('burn after reading');
  await screen.findByText('read once');
  expect(screen.getAllByLabelText('Burner session message')).toHaveLength(2);

  await user.click(screen.getByRole('button', { name: 'End & shred keys' }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(3));
  expect(parseBurnerNotice(bobReads())?.kind).toBe('end');
  expect(burnerSession('alice', 'bob')).toBeNull();
  await waitFor(() => expect(screen.queryByText('burn after reading')).toBeNull());
  expect(screen.queryByText('read once')).toBeNull();
  expect(screen.queryByText('🔥 Burner session on.')).toBeNull();
  // Ordinary sending is back.
  fireEvent.change(screen.getByPlaceholderText('Message bob'), { target: { value: 'ordinary again' } });
  await user.click(screen.getByRole('button', { name: /^Send$/ }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(4));
  expect(bobReads()).toBe('ordinary again');
});

it('holds no key when the request could not be sent', async () => {
  calls.transact.mockResolvedValue({ success: false, error: { message: 'cancelled' } });
  const user = userEvent.setup(); mount();
  await user.click(await screen.findByRole('button', { name: /^bob/ }));
  await user.click(screen.getByRole('button', { name: 'Private chat options' }));
  await user.click(await screen.findByRole('menuitem', { name: '🔥 Start burner session' }));
  await user.click(await screen.findByRole('button', { name: 'Send request' }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(burnerPending('alice', 'bob')).toBeNull());
  expect(screen.queryByText(/Waiting for bob/)).toBeNull();
});

it('accepts a friend\u2019s request only on click and holds the key only after the accept went out', async () => {
  const eph = newBurnerKeyPair();
  history.push(fromBob(encodeBurnerRequest('0123456789abcdef', eph.publicKey)));
  const user = userEvent.setup(); mount();
  await user.click(await screen.findByRole('button', { name: /^bob/ }));
  const accept = await screen.findByRole('button', { name: 'Accept' });
  expect(calls.transact).not.toHaveBeenCalled();
  expect(burnerSession('alice', 'bob')).toBeNull();
  await user.click(accept);
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
  const answer = parseBurnerNotice(bobReads());
  if (answer?.kind !== 'accept') throw new Error('No accept');
  const bobSide = deriveBurnerSession({ sid: answer.sid, iAmInitiator: true, myEphSecret: eph.secret, mySecret: bob.secretKey,
    initiator: { account: 'bob', publicKey: bob.publicKey, ephPub: eph.publicKey }, responder: { account: 'alice', publicKey: alice.publicKey, ephPub: answer.ephPub } });
  expect([...bobSide.tag]).toEqual([...answer.tag]);
  await screen.findByText('🔥 Burner session on.');
  fireEvent.change(screen.getByPlaceholderText('Message bob'), { target: { value: 'for this session only' } });
  await user.click(screen.getByRole('button', { name: /^Send$/ }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(2));
  expect(new TextDecoder().decode(openBurnerMemo(history[history.length - 1].memo, bobSide.key)!)).toBe('for this session only');
});

it('shows a session whose key this tab no longer holds as lost and hides its unreadable text', async () => {
  const a = newBurnerKeyPair(), b = newBurnerKeyPair();
  const sid = 'fedcba9876543210';
  const made = deriveBurnerSession({ sid, iAmInitiator: false, myEphSecret: b.secret, mySecret: bob.secretKey,
    initiator: { account: 'alice', publicKey: alice.publicKey, ephPub: a.publicKey }, responder: { account: 'bob', publicKey: bob.publicKey, ephPub: b.publicKey } });
  clock += 1000;
  history.push({ from: 'alice', to: 'bob', time: clock, txId: clock.toString(16).padStart(64, '0'), quantity: '', memo: encryptMemo(encodeBurnerRequest(sid, a.publicKey), bob.publicKey, alice.secretKey) });
  history.push(fromBob(encodeBurnerAccept(sid, b.publicKey, made.tag)));
  history.push({ ...fromBob('x'), memo: sealBurnerMemo('written after the reload', made.key) });
  history.push(fromBob('ordinary hello'));
  const user = userEvent.setup(); mount();
  await user.click(await screen.findByRole('button', { name: /^bob/ }));
  await screen.findByText('ordinary hello');
  expect(screen.getAllByRole('listitem').filter(li => li.hasAttribute('data-reply-key'))).toHaveLength(1);
  await user.click(await screen.findByRole('button', { name: 'Tell bob it ended' }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
  expect(parseBurnerNotice(bobReads())).toEqual({ kind: 'end', sid });
});
