import { saveKey } from './cryptLockedFixture';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@wharfkit/session';
import { decryptMemo, encryptMemo, generateKey, saveContact, type ChainMemo } from '@/lib/cheeseCrypt';
import { isStealthChat, loadFootprint, saveFootprint, setChatPad, setChatStealth } from '@/lib/cryptStealth';
import { Messenger } from '@/pages/CheeseCrypt';

const calls = vi.hoisted(() => ({ transact: vi.fn(), fetch: vi.fn(), stream: vi.fn() }));
vi.mock('@/context/WaxContext', () => ({ useWax: vi.fn() }));
vi.mock('@/hooks/useWaxTransaction', () => ({ useWaxTransaction: () => ({ executeTransaction: calls.transact }) }));
vi.mock('@/lib/cheeseCrypt', async original => ({ ...await original<typeof import('@/lib/cheeseCrypt')>(), fetchMessages: calls.fetch,
  fetchContractStream: async (_a: string, c: number) => ({ rows: await calls.fetch(), cursor: c, complete: true }),
  fetchMessageDelta: async (_a: string, c: number) => ({ rows: await calls.fetch(), cursor: c, complete: true }),
  fetchRoomStream: calls.stream, lookupPublishedKey: async () => null, fetchRoomMemos: async () => [] }));
vi.mock('@/components/Layout', () => ({ Layout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/crypt/AvatarEditor', () => ({ AvatarEditor: () => null }));
vi.mock('@/lib/cryptVault', async original => ({ ...await original<typeof import('@/lib/cryptVault')>(), recallVault: async () => null }));

type Transfer = { data: { from: string; to: string; memo: string; quantity: string } };
const alice = generateKey('alice'), bob = generateKey('bob');
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <Messenger account="bob" session={{ actor: 'bob', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'bob', permission: 'active' } } as unknown as Session} />
</QueryClientProvider>);
const sentCopies = (call: number) => (calls.transact.mock.calls[call][0] as Transfer[]).filter(a => a.data.memo.startsWith('CRYPT2:'));

describe('stealth delivery in a private chat', () => {
  beforeEach(async () => {
    localStorage.clear(); vi.clearAllMocks(); Element.prototype.scrollIntoView = vi.fn();
    await saveKey(bob); saveContact('bob', 'alice', alice.publicKey);
    calls.fetch.mockResolvedValue([]);
    calls.stream.mockResolvedValue([]);
    calls.transact.mockResolvedValue({ success: true, txId: 'sent' });
  });

  it('shows a friend\'s stealth message, switches the chat to stealth and replies without naming the friend', async () => {
    const incoming: ChainMemo = { txId: 'in', time: Date.now() - 60_000, from: 'alice', to: 'eosio.null', quantity: '0.0000 CHEESE', memo: encryptMemo('meet at nine', bob.publicKey, alice.secretKey) };
    calls.stream.mockResolvedValue([incoming]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /^alice/ }));
    await screen.findByText('meet at nine');
    await waitFor(() => expect(isStealthChat(loadFootprint(), 'bob', 'alice')).toBe(true));
    await screen.findByText('👻 Stealth');
    fireEvent.change(screen.getByPlaceholderText('Message alice'), { target: { value: 'see you there' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send$/ }));
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
    const actions = calls.transact.mock.calls[0][0] as Transfer[];
    expect(actions.some(a => a.data.to === 'alice')).toBe(false);
    const copies = sentCopies(0);
    expect(copies.map(a => a.data.to)).toEqual(['eosio.null']);
    expect(decryptMemo(copies[0].data.memo, bob.publicKey, alice.secretKey)).toBe('see you there');
  });

  it('keeps sending directly when I switched stealth off for that chat, even if the friend writes in stealth', async () => {
    saveFootprint(setChatStealth(loadFootprint(), 'bob', 'alice', false));
    calls.stream.mockResolvedValue([{ txId: 'in', time: Date.now() - 60_000, from: 'alice', to: 'eosio.null', quantity: '0.0000 CHEESE', memo: encryptMemo('meet at nine', bob.publicKey, alice.secretKey) }]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /^alice/ }));
    await screen.findByText('meet at nine');
    expect(screen.queryByText('👻 Stealth')).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Message alice'), { target: { value: 'direct reply' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send$/ }));
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
    expect(sentCopies(0).map(a => a.data.to)).toEqual(['alice']);
    expect(isStealthChat(loadFootprint(), 'bob', 'alice')).toBe(false);
  });

  it('a chat that never used stealth is unchanged', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /^alice/ }));
    fireEvent.change(await screen.findByPlaceholderText('Message alice'), { target: { value: 'plain' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send$/ }));
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
    expect(sentCopies(0).map(a => a.data.to)).toEqual(['alice']);
  });

  it('size padding adds filler parts to a long private message and none to a short one', async () => {
    saveFootprint(setChatPad(loadFootprint(), 'bob', 'alice', true));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /^alice/ }));
    const box = await screen.findByPlaceholderText('Message alice');
    fireEvent.change(box, { target: { value: 'x'.repeat(300) } });
    await screen.findByText(/3 parts \+ 1 filler/);
    fireEvent.click(screen.getByRole('button', { name: /^Send$/ }));
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
    const copies = sentCopies(0);
    expect(copies).toHaveLength(4);
    expect(new Set(copies.map(a => a.data.memo.length)).size).toBe(1);
    fireEvent.change(await screen.findByPlaceholderText('Message alice'), { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send$/ }));
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(2));
    expect(sentCopies(1)).toHaveLength(1);
  });

  it('padding chosen for another chat adds no filler here', async () => {
    saveFootprint(setChatPad(loadFootprint(), 'bob', 'carol', true));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /^alice/ }));
    fireEvent.change(await screen.findByPlaceholderText('Message alice'), { target: { value: 'x'.repeat(300) } });
    await screen.findByText(/3 parts/);
    expect(screen.queryByText(/filler/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Send$/ }));
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
    expect(sentCopies(0)).toHaveLength(3);
  });
});
