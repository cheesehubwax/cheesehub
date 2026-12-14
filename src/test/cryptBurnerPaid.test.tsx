import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Session } from '@wharfkit/session';
import { generateKey, encryptMemo, decryptMemo, saveContact, type ChainMemo, type MessagingKey } from '@/lib/cheeseCrypt';
import { deriveBurnerSession, encodeBurnerAccept, newBurnerKeyPair, parseBurnerNotice } from '@/lib/cryptBurner';
import { clearBurner } from '@/lib/cryptBurnerState';
import { saveKey } from './cryptLockedFixture';
import { Messenger } from '@/pages/CheeseCrypt';

// Owner rule: everything sent in an ephemeral chat is paid by its sender, never by the protocol's free budget.
const NULL = 'eosio.null';
const calls = vi.hoisted(() => ({ fetch: vi.fn(), transact: vi.fn(), stream: vi.fn() }));
vi.mock('@/context/WaxContext', () => ({ useWax: vi.fn() }));
vi.mock('@/hooks/useWaxTransaction', () => ({ useWaxTransaction: () => ({ executeTransaction: calls.transact }) }));
// A live, funded free budget: ordinary messages are sponsored.
vi.mock('@/lib/cryptSponsor', async original => ({ ...await original<typeof import('@/lib/cryptSponsor')>(),
  fetchSponsorBudget: async () => ({ dailyLimit: 2_000_000, windowStart: Math.floor(Date.now() / 1000), spent: 0, sponsorBalance: 2_000_000, funder: 'funder', enabled: true }) }));
vi.mock('@/lib/cryptInstant', async original => ({ ...await original<typeof import('@/lib/cryptInstant')>(), fetchInstantStatus: async () => null }));
vi.mock('@/lib/cheeseCrypt', async original => ({ ...await original<typeof import('@/lib/cheeseCrypt')>(), CRYPT_ROUTER_ENABLED: true,
  fetchMessages: calls.fetch, fetchRoomMemos: async () => [], fetchRoomStream: calls.stream, lookupPublishedKey: async () => null,
  fetchContractStream: async (_a: string, cursor: number) => ({ rows: await calls.fetch(), cursor, complete: true, nulls: await calls.stream() }),
  fetchMessageDelta: async (_a: string, cursor: number) => ({ rows: await calls.fetch(), cursor, complete: true, nulls: await calls.stream() }),
}));
vi.mock('@/lib/cryptVault', async original => ({ ...await original<typeof import('@/lib/cryptVault')>(), recallVault: async () => null }));

type Routed = { account: string; name: string; data: { to?: string; quantity?: string; parts?: number; copies?: { to: string; memo: string }[] } };
let alice: MessagingKey, bob: MessagingKey;
let history: ChainMemo[], stream: ChainMemo[], sent: Routed[][], clock: number;
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <Messenger account="alice" session={{ actor: 'alice', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'alice', permission: 'active' } } as unknown as Session} />
</QueryClientProvider>);
const names = (tx: Routed[]) => tx.map(a => `${a.account}::${a.name}`);
const lastTx = () => sent[sent.length - 1];
const type = (text: string) => fireEvent.change(screen.getByPlaceholderText('Message bob'), { target: { value: text } });

beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks(); clearBurner();
  alice = generateKey('alice'); bob = generateKey('bob');
  history = []; stream = []; sent = []; clock = Date.now() - 60_000;
  await saveKey(alice); saveContact('alice', 'bob', bob.publicKey);
  calls.fetch.mockImplementation(async () => [...history]);
  calls.stream.mockImplementation(async () => [...stream]);
  calls.transact.mockImplementation(async (actions: Routed[]) => {
    clock += 1000;
    const txId = clock.toString(16).padStart(64, '0');
    sent.push(actions);
    for (const a of actions) for (const c of a.data.copies ?? []) history.push({ from: 'alice', to: c.to, memo: c.memo, quantity: '', txId, time: clock });
    return { success: true, txId };
  });
});

it('pays for every ephemeral send from the sender\'s wallet while ordinary messages stay free', async () => {
  const user = userEvent.setup(); mount();
  await user.click(await screen.findByRole('button', { name: /^bob/ }));

  // Control: an ordinary message is sponsored by the free budget.
  await screen.findByText('Free message');
  type('ordinary');
  await user.click(screen.getByRole('button', { name: /^Send$/ }));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(names(lastTx())).toEqual(['crypt.cheese::sendfree']);

  // The proposal is a payment from Alice plus the routed message, never a free send.
  const paid = ['cheeseburger::transfer', 'crypt.cheese::sendmsg'];
  await user.click(screen.getByRole('button', { name: 'Private chat options' }));
  await user.click(await screen.findByRole('menuitem', { name: '🔥 Start Ephemeral (Burner) Chat' }));
  await user.click(await screen.findByRole('button', { name: 'Send proposal' }));
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(names(lastTx())).toEqual(paid);
  expect(lastTx()[0].data).toMatchObject({ to: 'crypt.cheese', quantity: '0.0101 CHEESE' });
  expect(lastTx()[1].data.copies!.map(c => c.to)).toEqual([NULL]);

  const request = parseBurnerNotice(decryptMemo(history[history.length - 1].memo, alice.publicKey, bob.secretKey));
  if (request?.kind !== 'request') throw new Error('No proposal');
  const eph = newBurnerKeyPair();
  const made = deriveBurnerSession({ sid: request.sid, iAmInitiator: false, myEphSecret: eph.secret, mySecret: bob.secretKey,
    initiator: { account: 'alice', publicKey: alice.publicKey, ephPub: request.ephPub }, responder: { account: 'bob', publicKey: bob.publicKey, ephPub: eph.publicKey } });
  clock += 1000;
  stream.push({ from: 'bob', to: NULL, time: clock, txId: clock.toString(16).padStart(64, '0'), quantity: '', memo: encryptMemo(encodeBurnerAccept(request.sid, eph.publicKey, made.tag), alice.publicKey, bob.secretKey) });
  await user.click(screen.getByRole('button', { name: 'Refresh messages' }));
  await user.click(await screen.findByRole('button', { name: 'OK' }));
  await user.click(await within(screen.getByRole('region', { name: 'Ephemeral \(Burner\) Chats' })).findByRole('button', { name: /^Open Ephemeral \(Burner\) Chat with bob/ }));
  await screen.findByText('🔥 Ephemeral (Burner) Chat with bob.');

  // Inside the thread the price is shown, never "Free message", and the message is paid.
  type('burn after reading');
  await waitFor(() => expect(screen.queryByText('Free message')).toBeNull());
  expect(screen.getByText('0.0101 CHEESE')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: /^Send$/ }));
  await waitFor(() => expect(sent).toHaveLength(3));
  expect(names(lastTx())).toEqual(paid);

  // Ending it is paid too.
  await user.click(screen.getByRole('button', { name: 'End & shred keys' }));
  await waitFor(() => expect(sent).toHaveLength(4));
  expect(names(lastTx())).toEqual(paid);
  expect(sent.slice(1).flat().some(a => a.name === 'sendfree')).toBe(false);
});
