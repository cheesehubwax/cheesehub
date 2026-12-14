import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@wharfkit/session';
import { encryptMemo, generateKey, loadContacts, saveContact } from '@/lib/cheeseCrypt';
import { encodeNotice, saveDecision, saveInvites } from '@/lib/cryptInviteGroups';
import { Messenger } from '@/pages/CheeseCrypt';
import { saveKey } from './cryptLockedFixture';
const calls = vi.hoisted(() => ({ fetch: vi.fn(), transact: vi.fn() }));
vi.mock('@/context/WaxContext', () => ({ useWax: vi.fn() }));
vi.mock('@/hooks/useWaxTransaction', () => ({ useWaxTransaction: () => ({ executeTransaction: calls.transact }) }));
vi.mock('@/lib/cheeseCrypt', async original => ({ ...await original<typeof import('@/lib/cheeseCrypt')>(),
  fetchMessages: calls.fetch, fetchContractStream: async (a: string, cursor: number) => ({ rows: await calls.fetch(a), cursor, complete: true }),
  lookupPublishedKey: async () => null,
}));
vi.mock('@/lib/cryptVault', async original => ({ ...await original<typeof import('@/lib/cryptVault')>(), recallVault: async () => null }));
const alice = generateKey('alice'), owner = generateKey('owner'), carol = generateKey('carol');
const id = '0123456789abcdef';
const invite = { id, name: 'Backup test room', creator: 'owner', created: 1, members: [owner, alice, carol].map(k => ({ account: k.account, publicKey: k.publicKey })) };
const row = (kind: 'friend' | 'friend-ok', from: 'alice' | 'carol', time: number) => ({ txId: `${kind}-${time}`, from, to: from === 'alice' ? 'carol' : 'alice', time, quantity: '0.0001 CHEESE',
  memo: encryptMemo(encodeNotice(kind, id), from === 'alice' ? carol.publicKey : alice.publicKey, from === 'alice' ? alice.secretKey : carol.secretKey) });
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <Messenger account="alice" session={{ actor: 'alice', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'alice', permission: 'active' } } as unknown as Session} />
</QueryClientProvider>);
beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks(); await saveKey(alice); saveContact('alice', 'owner', owner.publicKey);
  saveInvites('alice', { [id]: invite }); saveDecision('alice', id, 'joined', 2);
  calls.fetch.mockResolvedValue([]); calls.transact.mockResolvedValue({ success: true, txId: 'confirmed-accept' });
});
describe('group friendship backup wiring', () => {
  it('queues the roster-pinned public key when the other member confirms my request', async () => {
    calls.fetch.mockResolvedValue([row('friend', 'alice', 10), row('friend-ok', 'carol', 20)]);
    mount();
    await screen.findByRole('dialog', { name: "💾 Save carol's public key" });
    expect(loadContacts('alice').carol).toBe(carol.publicKey);
    expect(calls.transact).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(loadContacts('alice').carol).toBe(carol.publicKey);
  });
  it.each([true, false])('backs up an incoming group friend only after confirmed acceptance (success=%s)', async success => {
    calls.fetch.mockResolvedValue([row('friend', 'carol', 10)]);
    calls.transact.mockResolvedValue(success ? { success: true, txId: 'confirmed-accept' } : { success: false });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Backup test room/ }));
    fireEvent.click(await screen.findByRole('button', { name: /^Accept$/ }));
    expect(loadContacts('alice').carol).toBeUndefined();
    expect(screen.queryByRole('dialog', { name: "💾 Save carol's public key" })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pay & accept' }));
    await waitFor(() => expect(calls.transact).toHaveBeenCalledOnce());
    if (success) {
      await screen.findByRole('dialog', { name: "💾 Save carol's public key" });
      expect(loadContacts('alice').carol).toBe(carol.publicKey);
    } else {
      await waitFor(() => expect(screen.getByRole('button', { name: 'Pay & accept' })).toBeEnabled());
      expect(loadContacts('alice').carol).toBeUndefined();
      expect(screen.queryByRole('dialog', { name: "💾 Save carol's public key" })).toBeNull();
    }
  });
});
