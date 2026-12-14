import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Session } from '@wharfkit/session';
import { generateKey, encryptMemo, decryptMemo, loadContacts, saveContact, type ChainMemo, type MessagingKey } from '@/lib/cheeseCrypt';
import { deriveBurnerSession, encodeBurnerAccept, encodeBurnerRequest, newBurnerKeyPair, openBurnerMemo, parseBurnerNotice, sealBurnerMemo } from '@/lib/cryptBurner';
import { burnerPending, burnerSession, clearBurner } from '@/lib/cryptBurnerState';
import { saveBurnerStrangers } from '@/lib/cryptBurnerSettings';
import type { BurnerRatchet } from '@/lib/cryptBurnerRatchet';
import { saveKey } from './cryptLockedFixture';
import { Messenger } from '@/pages/CheeseCrypt';

const NULL = 'eosio.null';
const calls = vi.hoisted(() => ({ fetch: vi.fn(), transact: vi.fn(), lookup: vi.fn(), stream: vi.fn() }));
vi.mock('@/context/WaxContext', () => ({ useWax: vi.fn() }));
vi.mock('@/hooks/useWaxTransaction', () => ({ useWaxTransaction: () => ({ executeTransaction: calls.transact }) }));
vi.mock('@/lib/cheeseCrypt', async original => ({ ...await original<typeof import('@/lib/cheeseCrypt')>(),
  fetchMessages: calls.fetch, fetchRoomMemos: async () => [], fetchRoomStream: calls.stream, lookupPublishedKey: calls.lookup,
  fetchContractStream: async (_a: string, cursor: number) => ({ rows: await calls.fetch(), cursor, complete: true, nulls: await calls.stream() }),
  fetchMessageDelta: async (_a: string, cursor: number) => ({ rows: await calls.fetch(), cursor, complete: true, nulls: await calls.stream() }),
}));
vi.mock('@/lib/cryptVault', async original => ({ ...await original<typeof import('@/lib/cryptVault')>(), recallVault: async () => null }));

let alice: MessagingKey, bob: MessagingKey, carol: MessagingKey;
/** Alice's account history (everything she sent, plus rows addressed to her). */
let history: ChainMemo[];
/** Other accounts' eosio.null copies in the shared stream. */
let stream: ChainMemo[];
let clock: number;
type DirectAction = { data: { from: string; to: string; memo: string; quantity: string } };
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <Messenger account="alice" session={{ actor: 'alice', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'alice', permission: 'active' } } as unknown as Session} />
</QueryClientProvider>);
const row = (from: string, to: string, memo: string): ChainMemo => { clock += 1000; return { from, to, time: clock, txId: clock.toString(16).padStart(64, '0'), quantity: '', memo }; };
const refresh = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Refresh messages' }));
  await user.click(await screen.findByRole('button', { name: 'OK' }));
};
/** Alice's newest message row and what `who` reads from it with their long-term key. */
const lastSent = () => history[history.length - 1];
const reads = (who: MessagingKey) => decryptMemo(lastSent().memo, alice.publicKey, who.secretKey);
const ephemeralList = () => screen.getByRole('region', { name: 'Ephemeral (Burner) Chats' });

beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks(); clearBurner();
  alice = generateKey('alice'); bob = generateKey('bob'); carol = generateKey('carol');
  history = []; stream = []; clock = Date.now() - 60_000;
  await saveKey(alice); saveContact('alice', 'bob', bob.publicKey);
  calls.fetch.mockImplementation(async () => [...history]);
  calls.stream.mockImplementation(async () => [...stream]);
  calls.lookup.mockImplementation(async (name: string) => name === 'carol' ? carol.publicKey : null);
  calls.transact.mockImplementation(async (actions: DirectAction[]) => {
    clock += 1000;
    const txId = clock.toString(16).padStart(64, '0');
    history.push(...actions.filter(a => a.data.memo?.startsWith('CRYPT2:')).map(a => ({ ...a.data, txId, time: clock })));
    return { success: true, txId };
  });
});

/** The other side of the handshake for the proposal Alice just sent, answered through eosio.null. */
function accepts(who: MessagingKey): BurnerRatchet {
  const request = parseBurnerNotice(reads(who));
  if (request?.kind !== 'request') throw new Error('No proposal');
  const eph = newBurnerKeyPair();
  const made = deriveBurnerSession({ sid: request.sid, iAmInitiator: false, myEphSecret: eph.secret, mySecret: who.secretKey,
    initiator: { account: 'alice', publicKey: alice.publicKey, ephPub: request.ephPub }, responder: { account: who.account, publicKey: who.publicKey, ephPub: eph.publicKey } });
  stream.push(row(who.account, NULL, encryptMemo(encodeBurnerAccept(request.sid, eph.publicKey, made.tag), alice.publicKey, who.secretKey)));
  return made.ratchet;
}
const type = (text: string) => fireEvent.change(screen.getByPlaceholderText('Message bob'), { target: { value: text } });

it('opens a separate temporary thread with a friend, always sends it with stealth delivery, and keeps it out of the ordinary chat', async () => {
  const user = userEvent.setup(); mount();
  await user.click(await screen.findByRole('button', { name: /^bob/ }));
  await user.click(screen.getByRole('button', { name: 'Private chat options' }));
  await user.click(await screen.findByRole('menuitem', { name: '🔥 Start Ephemeral (Burner) Chat' }));
  // The explanation comes first; nothing is sent until it is confirmed.
  expect(calls.transact).not.toHaveBeenCalled();
  await user.click(await screen.findByRole('button', { name: 'Send proposal' }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
  // Between friends even the proposal names nobody on chain.
  expect(lastSent().to).toBe(NULL);
  expect(parseBurnerNotice(reads(bob))?.kind).toBe('request');
  await within(ephemeralList()).findByText(/Waiting for/);
  expect(burnerSession('alice', 'bob')).toBeNull();

  const bobKey = accepts(bob);
  await refresh(user);
  const open = await within(ephemeralList()).findByRole('button', { name: /^Open Ephemeral \(Burner\) Chat with bob/ });
  expect(burnerPending('alice', 'bob')).toBeNull();
  expect(screen.queryByText(/EPH1/)).toBeNull();
  // The ordinary chat stays open and unchanged until the thread is opened.
  expect(screen.queryByText(/🔥 Ephemeral \(Burner\) Chat with bob\./)).toBeNull();
  await user.click(open);
  await screen.findByText('🔥 Ephemeral (Burner) Chat with bob.');

  type('burn after reading');
  await user.click(screen.getByRole('button', { name: /^Send$/ }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(2));
  expect(lastSent().to).toBe(NULL);
  expect(reads(bob)).toBeNull(); // the long-term key does not open it
  expect(new TextDecoder().decode(openBurnerMemo(lastSent().memo, bobKey)!)).toBe('burn after reading');
  stream.push(row('bob', NULL, sealBurnerMemo('read once', bobKey)));
  await refresh(user);
  await screen.findByText('burn after reading');
  await screen.findByText('read once');

  // The ordinary chat with the same friend shows none of it and still sends ordinary messages.
  await user.click(screen.getAllByRole('button', { name: /^bob/ }).find(b => !b.closest('[data-reply-key]'))!);
  await waitFor(() => expect(screen.queryByText('burn after reading')).toBeNull());
  expect(screen.queryByText('read once')).toBeNull();
  type('ordinary here');
  await user.click(screen.getByRole('button', { name: /^Send$/ }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(3));
  expect(lastSent().to).toBe('bob');
  expect(reads(bob)).toBe('ordinary here');
  await refresh(user);
  await screen.findByText('ordinary here');

  await user.click(within(ephemeralList()).getByRole('button', { name: /^Open Ephemeral \(Burner\) Chat with bob/ }));
  await screen.findByText('read once');
  expect(screen.queryByText('ordinary here')).toBeNull();
  // Nothing about the thread is written to this device.
  expect(JSON.stringify({ ...localStorage })).not.toMatch(/burn:|read once|burn after reading/);

  await user.click(screen.getByRole('button', { name: 'End & shred keys' }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(4));
  expect(lastSent().to).toBe(NULL);
  expect(parseBurnerNotice(reads(bob))?.kind).toBe('end');
  expect(burnerSession('alice', 'bob')).toBeNull();
  await waitFor(() => expect(screen.queryByText('read once')).toBeNull());
  expect(screen.queryByText('burn after reading')).toBeNull();
  expect(within(ephemeralList()).queryByRole('button', { name: /^Open Ephemeral \(Burner\) Chat with bob/ })).toBeNull();
});

it('holds no key when the proposal could not be sent', async () => {
  calls.transact.mockResolvedValue({ success: false, error: { message: 'cancelled' } });
  const user = userEvent.setup(); mount();
  await user.click(await screen.findByRole('button', { name: 'New Ephemeral (Burner) Chat' }));
  await user.type(await screen.findByLabelText('WAX account'), 'bob');
  await user.click(screen.getByRole('button', { name: 'Send proposal' }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(burnerPending('alice', 'bob')).toBeNull());
  expect(screen.queryByText(/Waiting for/)).toBeNull();
});

it('accepts a friend\u2019s proposal only on click, answers through eosio.null and holds the key only after the accept went out', async () => {
  const eph = newBurnerKeyPair();
  stream.push(row('bob', NULL, encryptMemo(encodeBurnerRequest('0123456789abcdef', eph.publicKey), alice.publicKey, bob.secretKey)));
  const user = userEvent.setup(); mount();
  const accept = await screen.findByRole('button', { name: 'Accept Ephemeral (Burner) Chat with bob' });
  expect(calls.transact).not.toHaveBeenCalled();
  expect(burnerSession('alice', 'bob')).toBeNull();
  await user.click(accept);
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
  expect(lastSent().to).toBe(NULL);
  const answer = parseBurnerNotice(reads(bob));
  if (answer?.kind !== 'accept') throw new Error('No accept');
  const bobSide = deriveBurnerSession({ sid: answer.sid, iAmInitiator: true, myEphSecret: eph.secret, mySecret: bob.secretKey,
    initiator: { account: 'bob', publicKey: bob.publicKey, ephPub: eph.publicKey }, responder: { account: 'alice', publicKey: alice.publicKey, ephPub: answer.ephPub } });
  expect([...bobSide.tag]).toEqual([...answer.tag]);
  // Accepting opens the temporary thread.
  await screen.findByText('🔥 Ephemeral (Burner) Chat with bob.');
  type('for this chat only');
  await user.click(screen.getByRole('button', { name: /^Send$/ }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(2));
  expect(lastSent().to).toBe(NULL);
  expect(new TextDecoder().decode(openBurnerMemo(lastSent().memo, bobSide.ratchet)!)).toBe('for this chat only');
});

it('ignores a proposal from an account that is not a friend unless this device allows them', async () => {
  history.push(row('carol', 'alice', encryptMemo(encodeBurnerRequest('00112233445566ff', newBurnerKeyPair().publicKey), alice.publicKey, carol.secretKey)));
  const first = mount();
  await screen.findByRole('button', { name: /^bob/ });
  await screen.findByText(/None open/);
  expect(screen.queryByText(/proposes an Ephemeral \(Burner\) Chat/)).toBeNull();
  // Friends only: no key of a stranger is even looked up.
  expect(calls.lookup).not.toHaveBeenCalledWith('carol');
  first.unmount();

  saveBurnerStrangers('alice', true);
  const user = userEvent.setup(); mount();
  const accept = await screen.findByRole('button', { name: 'Accept Ephemeral (Burner) Chat with carol' });
  expect(within(ephemeralList()).getByText('not a friend')).toBeTruthy();
  expect(calls.transact).not.toHaveBeenCalled();
  await user.click(accept);
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
  // The answer and everything after it use stealth delivery, sealed for the stranger's published key.
  expect(lastSent().to).toBe(NULL);
  expect(parseBurnerNotice(reads(carol))?.kind).toBe('accept');
  await screen.findByText('🔥 Ephemeral (Burner) Chat with carol.');
  expect(burnerSession('alice', 'carol')?.peerPub).toBe(carol.publicKey);
  // An ephemeral chat never makes someone a friend.
  expect(loadContacts('alice').carol).toBeUndefined();
});

it('proposes to an account that is not a friend with one addressed message, then talks only through eosio.null', async () => {
  const user = userEvent.setup(); mount();
  await user.click(await screen.findByRole('button', { name: 'New Ephemeral (Burner) Chat' }));
  await user.type(await screen.findByLabelText('WAX account'), 'carol');
  await user.click(screen.getByRole('button', { name: 'Send proposal' }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
  expect(calls.lookup).toHaveBeenCalledWith('carol');
  expect(lastSent().to).toBe('carol');
  const carolKey = accepts(carol);
  await refresh(user);
  await user.click(await within(ephemeralList()).findByRole('button', { name: /^Open Ephemeral \(Burner\) Chat with carol/ }));
  fireEvent.change(screen.getByPlaceholderText('Message carol'), { target: { value: 'hello stranger' } });
  await user.click(screen.getByRole('button', { name: /^Send$/ }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(2));
  expect(lastSent().to).toBe(NULL);
  expect(new TextDecoder().decode(openBurnerMemo(lastSent().memo, carolKey)!)).toBe('hello stranger');
  expect(loadContacts('alice').carol).toBeUndefined();
});

it('offers to tell a friend when their thread is still open but this tab no longer holds its key', async () => {
  const a = newBurnerKeyPair(), b = newBurnerKeyPair();
  const sid = 'fedcba9876543210';
  const made = deriveBurnerSession({ sid, iAmInitiator: false, myEphSecret: b.secret, mySecret: bob.secretKey,
    initiator: { account: 'alice', publicKey: alice.publicKey, ephPub: a.publicKey }, responder: { account: 'bob', publicKey: bob.publicKey, ephPub: b.publicKey } });
  history.push(row('alice', NULL, encryptMemo(encodeBurnerRequest(sid, a.publicKey), bob.publicKey, alice.secretKey)));
  stream.push(row('bob', NULL, encryptMemo(encodeBurnerAccept(sid, b.publicKey, made.tag), alice.publicKey, bob.secretKey)));
  stream.push(row('bob', NULL, sealBurnerMemo('written after the reload', made.ratchet)));
  history.push(row('bob', 'alice', encryptMemo('ordinary hello', alice.publicKey, bob.secretKey)));
  const user = userEvent.setup(); mount();
  await user.click(await screen.findByRole('button', { name: /^bob/ }));
  await screen.findByText('ordinary hello');
  expect(screen.getAllByRole('listitem').filter(li => li.hasAttribute('data-reply-key'))).toHaveLength(1);
  await user.click(await screen.findByRole('button', { name: 'Tell bob it ended' }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
  expect(lastSent().to).toBe(NULL);
  expect(parseBurnerNotice(reads(bob))).toEqual({ kind: 'end', sid });
});
