import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { sameKey } from '@/lib/cryptMaskedKey';
import type { Session } from '@wharfkit/session';
import { generateKey, encryptMemo, decryptMemo, loadKey, saveContact, splitMessage, type ChainMemo, type MessagingKey } from '@/lib/cheeseCrypt';
import { decodeConversations } from '@/lib/cryptGroups';
import { buildAccept, derivePairState, encodeOffer, parsePqcNotice, pqcKeyPairFromSeed } from '@/lib/cryptPqcHandshake';
import { newPqcMaterial } from '@/lib/cryptPqcState';
import { fromLockedFile, loadLockedEnvelope } from '@/lib/cryptKeyLock';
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
const context = (me: MessagingKey, peer: MessagingKey) => ({ account: me.account, peer: peer.account, myPub: me.publicKey, mySecret: me.secretKey, theirPub: peer.publicKey, seed: me.pqc?.seed ?? null });
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <Messenger account="alice" session={{ actor: 'alice', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'alice', permission: 'active' } } as unknown as Session} />
</QueryClientProvider>);
beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks();
  alice = { ...generateKey('alice'), pqc: newPqcMaterial() };
  bob = { ...generateKey('bob'), pqc: newPqcMaterial() };
  history = []; clock = Date.now() - 60_000;
  await saveKey(alice); saveContact('alice', 'bob', bob.publicKey);
  calls.fetch.mockImplementation(async () => [...history]);
  calls.transact.mockImplementation(async (actions: DirectAction[]) => {
    clock += 1000;
    const txId = clock.toString(16).padStart(64, '0');
    history.push(...actions.filter(a => a.data.to === 'bob').map(a => ({ ...a.data, txId, time: clock })));
    return { success: true, txId };
  });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

it('resealing alone leaves direct sends classical and a cancelled handshake never broadcasts', async () => {
  const user = userEvent.setup(); mount();
  await user.click(await screen.findByRole('button', { name: /^bob/ }));
  fireEvent.change(screen.getByPlaceholderText('Message bob'), { target: { value: 'Before handshake' } });
  await user.click(screen.getByRole('button', { name: /^Send$/ }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
  const first = history.find(m => m.to === 'bob');
  if (!first) throw new Error('No direct send');
  expect(decryptMemo(first.memo, alice.publicKey, bob.secretKey)).toBe('Before handshake');
  expect(loadKey('alice')?.pqc?.sessions).toHaveLength(0);
  vi.mocked(window.confirm).mockReturnValue(false);
  await user.click(screen.getByRole('button', { name: 'Private chat options' }));
  await user.click(await screen.findByRole('menuitem', { name: '⚛️ Turn on Quantum Shield' }));
  expect(calls.transact).toHaveBeenCalledTimes(1);
  expect(loadKey('alice')?.pqc?.sessions).toHaveLength(0);
});

it('sends the opt-in multipart handshake, seals the accepted session, and reads a hybrid message on both sides', async () => {
  const user = userEvent.setup(); mount();
  await user.click(await screen.findByRole('button', { name: /^bob/ }));
  await user.click(screen.getByRole('button', { name: 'Private chat options' }));
  await user.click(await screen.findByRole('menuitem', { name: '⚛️ Turn on Quantum Shield' }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
  const entries = decodeConversations(history, bob, { alice: alice.publicKey });
  expect(entries).toHaveLength(1);
  expect(entries[0].parts).toBeGreaterThan(1);
  expect(parsePqcNotice(entries[0].text)?.kind).toBe('offer');
  const incoming = derivePairState(entries, context(bob, alice)).incoming;
  if (!incoming || !bob.pqc) throw new Error('No authenticated offer');
  const acceptance = buildAccept(incoming, { account: 'bob', peer: 'alice', mySecret: bob.secretKey, seed: bob.pqc.seed });
  acceptance.root.fill(0); clock += 1000;
  history.push(...splitMessage(acceptance.text).map(p => ({ from: 'bob', to: 'alice', time: clock, txId: clock.toString(16).padStart(64, '0'), quantity: '', memo: encryptMemo(p, alice.publicKey, bob.secretKey) })));
  await user.click(screen.getByRole('button', { name: 'Refresh messages' }));
  await user.click(await screen.findByRole('button', { name: 'OK' }));
  await waitFor(() => expect(loadKey('alice')?.pqc?.sessions).toHaveLength(1));
  const file = loadLockedEnvelope('alice');
  if (!file) throw new Error('No locked backup');
  const restored = fromLockedFile(file, alice.secretKey);
  expect(restored.pqc?.sessions).toHaveLength(1);
  expect(sameKey(restored.pqc?.seed, alice.pqc?.seed)).toBe(true);
  const bobSessions = derivePairState(decodeConversations(history, bob, { alice: alice.publicKey }), context(bob, alice)).sessions;
  await saveKey({ ...bob, pqc: { ...bob.pqc, sessions: bobSessions } });
  fireEvent.change(screen.getByPlaceholderText('Message bob'), { target: { value: 'Quantum test readback' } });
  await user.click(screen.getByRole('button', { name: /^Send$/ }));
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(2));
  const msg = history[history.length - 1];
  expect(decryptMemo(msg.memo, alice.publicKey, bob.secretKey)).toBe('Quantum test readback');
  expect(decodeConversations([msg], restored, { bob: bob.publicKey })[0]?.text).toBe('Quantum test readback');
  await user.click(screen.getByRole('button', { name: 'Refresh messages' }));
  await user.click(await screen.findByRole('button', { name: 'OK' }));
  await screen.findByText('Quantum test readback');
});

it('accepts a friend request only after confirmation and activates only after receipt readback', async () => {
  if (!bob.pqc) throw new Error('Missing test quantum key');
  const kp = pqcKeyPairFromSeed(bob.pqc.seed); kp.secretKey.fill(0);
  const text = encodeOffer({ hid: 'a'.repeat(16), initiatorPub: bob.publicKey, responderPub: alice.publicKey, pqPub: kp.publicKey });
  history.push(...splitMessage(text).map(p => ({ from: 'bob', to: 'alice', time: clock, txId: '1'.repeat(64), quantity: '', memo: encryptMemo(p, alice.publicKey, bob.secretKey) })));
  const user = userEvent.setup(); mount();
  await user.click(await screen.findByRole('button', { name: /^bob/ }));
  const accept = await screen.findByRole('button', { name: /^Accept \(/ });
  vi.mocked(window.confirm).mockReturnValue(false);
  await user.click(accept);
  expect(calls.transact).not.toHaveBeenCalled();
  expect(loadKey('alice')?.pqc?.sessions).toHaveLength(0);
  vi.mocked(window.confirm).mockReturnValue(true);
  await user.click(accept);
  await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
  expect(loadKey('alice')?.pqc?.sessions).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Refresh messages' }));
  await user.click(await screen.findByRole('button', { name: 'OK' }));
  await waitFor(() => expect(loadKey('alice')?.pqc?.sessions).toHaveLength(1));
  const bobState = derivePairState(decodeConversations(history, bob, { alice: alice.publicKey }), context(bob, alice));
  expect(sameKey(bobState.sessions[0]?.root, loadKey('alice')?.pqc?.sessions[0]?.root)).toBe(true);
});