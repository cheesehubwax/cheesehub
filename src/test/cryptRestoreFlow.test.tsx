import { saveKey } from './cryptLockedFixture';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@wharfkit/session';
import { encryptMemo, generateKey, loadContacts, saveContact } from '@/lib/cheeseCrypt';
import { buildCg2Actions, encodeAdmission, encodeGroupText, encodeNotice, encodePolicySnapshot, loadDecisions, loadInvites, type InviteGroup } from '@/lib/cryptInviteGroups';
import { encodeJoinMemo, encodeListing } from '@/lib/cryptRooms';
import { Messenger } from '@/pages/CheeseCrypt';
import { writeGroupBackup, readGroupBackup } from '@/lib/cryptGroupBackup';
import type { DirHandle } from '@/lib/cryptVault';
import { savePrivacyMode } from '@/lib/cryptNetworkPrivacy';

const calls = vi.hoisted(() => ({ fetch: vi.fn(), stream: vi.fn(), lookup: vi.fn(), rooms: vi.fn(), transact: vi.fn(), vault: vi.fn() }));
vi.mock('@/context/WaxContext', () => ({ useWax: vi.fn() }));
vi.mock('@/hooks/useWaxTransaction', () => ({ useWaxTransaction: () => ({ executeTransaction: calls.transact }) }));
vi.mock('@/lib/cheeseCrypt', async original => ({ ...await original<typeof import('@/lib/cheeseCrypt')>(), fetchMessages: calls.fetch, fetchStreamHistory: calls.stream, fetchContractStream: async (a: string, c: number) => ({ rows: await calls.fetch(a), cursor: c, complete: true }), lookupPublishedKey: calls.lookup, fetchRoomMemos: calls.rooms }));
vi.mock('@/lib/cryptVault', async original => ({ ...await original<typeof import('@/lib/cryptVault')>(), recallVault: calls.vault }));
const owner = generateKey('alice'), me = generateKey('bob'), friend = generateKey('carol');
const id = '00112233445566ff';
const group: InviteGroup = { id, creator: 'alice', created: 1, name: 'Recovery club', publicRoom: true, members: [owner, me].map(k => ({ account: k.account, publicKey: k.publicKey })) };
const memo = (from: string, to: string, text: string, time: number, sender = me, recipient = owner) => ({ from, to, time, txId: `tx${time}`, quantity: '0.0001 CHEESE', memo: encryptMemo(text, recipient.publicKey, sender.secretKey) });
const admission = [...buildCg2Actions(owner, ['bob'], { bob: me.publicKey }, encodeAdmission(group), []),
  ...buildCg2Actions(owner, ['bob'], { bob: me.publicKey }, encodePolicySnapshot(id, ['alice'], [], [], []), [])]
  .filter(a => a.data.to === 'bob').map(a => ({ ...a.data, time: 20, txId: 'admit' }));
const history = [
  { ...memo('bob', 'alice', 'unused', 10), memo: encodeJoinMemo(me, id, owner.publicKey) }, ...admission,
  memo('bob', 'alice', encodeNotice('joined', id), 30),
  memo('alice', 'bob', encodeGroupText(id, 'Room restored'), 40, owner, me),
  memo('bob', 'carol', 'Private hello', 50, me, friend),
];
const mount = (account = 'bob') => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <Messenger account={account} session={{ actor: account, walletPlugin: { id: 'anchor' }, permissionLevel: { actor: account, permission: 'active' } } as unknown as Session} />
</QueryClientProvider>);

beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks(); calls.vault.mockResolvedValue(null); await saveKey(me);
  calls.fetch.mockResolvedValue(history);
  calls.lookup.mockImplementation(async (a: string) => a === 'carol' ? friend.publicKey : null);
  calls.rooms.mockResolvedValue([{ from: 'alice', to: 'eosio.null', time: 1, txId: 'list', quantity: '80.0000 CHEESE', memo: encodeListing({ id, name: group.name, topic: '', tags: [], publicKey: owner.publicKey, members: 2 }) }]);
});

describe('recovery through the messenger', () => {
  it('recovers older member admissions in Maximum without an account-history read', async () => {
    savePrivacyMode('maximum');
    calls.stream.mockImplementation(async (_account: string, pages = 1) => pages > 1 ? history : []);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Recovery club.*2 of 2 joined/ }));
    expect(await screen.findByText('Room restored')).toBeInTheDocument();
    expect(calls.stream).toHaveBeenCalledWith('bob', 2);
    expect(calls.fetch).not.toHaveBeenCalled();
    expect(calls.transact).not.toHaveBeenCalled();
  });
  it('waits for each recovery read and does not skip ahead when that read fails', async () => {
    let fail: ((reason: Error) => void) | undefined;
    calls.fetch.mockImplementation((_account: string, pages = 1) => pages === 1 ? Promise.resolve([]) : new Promise((_resolve, reject) => { fail = reject; }));
    mount();
    await waitFor(() => expect(calls.fetch).toHaveBeenCalledWith('bob', 2, true, 500));
    expect(calls.fetch.mock.calls.map(([, pages]) => pages)).toEqual([1, 2]);
    fail?.(new Error('History unavailable'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh messages' })).toBeEnabled());
    await waitFor(() => expect(calls.fetch.mock.calls.map(([, pages]) => pages)).toEqual([1, 2]));
    expect(loadInvites('bob')).toEqual({});
  });
  it('automatically restores a member whose admission is older than the first page after an account switch', async () => {
    await saveKey(friend);
    calls.fetch.mockResolvedValue([]); calls.rooms.mockResolvedValue([]);
    const other = mount('carol');
    await waitFor(() => expect(calls.fetch).toHaveBeenCalledWith('carol', 1, true, 100));
    other.unmount();
    calls.fetch.mockImplementation(async (account: string, pages = 1) => account === 'bob' && pages > 1 ? history : []);
    calls.rooms.mockResolvedValue([{ from: 'alice', to: 'eosio.null', time: 1, txId: 'list', quantity: '80.0000 CHEESE', memo: encodeListing({ id, name: group.name, topic: '', tags: [], publicKey: owner.publicKey, members: 2 }) }]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Recovery club.*2 of 2 joined/ }));
    expect(await screen.findByText('Room restored')).toBeInTheDocument();
    expect(calls.fetch).toHaveBeenCalledWith('bob', 2, true, 500);
    expect(loadInvites('bob')[id]?.members.map(m => m.account)).toEqual(['alice', 'bob']);
    expect(loadInvites('carol')).toEqual({});
    expect(calls.transact).not.toHaveBeenCalled();
  });
  it('bounds member discovery and never restores membership from a listing alone', async () => {
    calls.fetch.mockResolvedValue([]);
    mount();
    await waitFor(() => expect(calls.fetch).toHaveBeenCalledWith('bob', 4, true, 500));
    expect(calls.fetch.mock.calls.filter(([, pages]) => pages > 4)).toEqual([]);
    expect(loadInvites('bob')).toEqual({});
    expect(calls.transact).not.toHaveBeenCalled();
  });
  it('restores an encrypted folder roster after reset and preserves leave consent through automatic saving', async () => {
    let text = '', writes = 0;
    const root: DirHandle = { name: 'cheesecrypt', getDirectoryHandle: async () => { throw new DOMException('Missing', 'NotFoundError'); }, getFileHandle: async (name, options) => {
      if (!name.endsWith('-groups.json') || (!text && !options?.create)) throw new DOMException('Missing', 'NotFoundError');
      return { getFile: async () => ({ text: async () => text }), createWritable: async () => {
        let staged = ''; return { write: async v => { staged = v; }, close: async () => { text = staged; writes++; } };
      } };
    } };
    await writeGroupBackup(root, me, { invites: { [id]: group }, decisions: { [id]: { status: 'left', at: 100 } }, requests: {}, controls: admission });
    calls.vault.mockResolvedValue(root); calls.fetch.mockResolvedValue([]); calls.rooms.mockResolvedValue([]);
    const first = mount();
    await waitFor(() => expect(loadInvites('bob')[id]?.members).toHaveLength(2));
    await waitFor(() => expect(writes).toBeGreaterThan(1));
    // A room I left stays out of Groups; its roster and my decision are still kept for an owner-approved return.
    expect(screen.queryByRole('button', { name: /Recovery club/ })).not.toBeInTheDocument();
    await waitFor(async () => expect((await readGroupBackup(root, me))?.decisions[id]).toEqual({ status: 'left', at: 100 }));
    first.unmount(); localStorage.clear(); await saveKey(me); mount();
    await waitFor(() => expect(loadDecisions('bob')[id]).toEqual({ status: 'left', at: 100 }));
    expect(screen.queryByRole('button', { name: /Recovery club/ })).not.toBeInTheDocument();
    expect(calls.transact).not.toHaveBeenCalled();
  });
  it('restores an owner from carried join keys and its own authenticated admission after reset', async () => {
    await saveKey(owner);
    calls.lookup.mockResolvedValue(null);
    calls.fetch.mockResolvedValue(history.filter(m => m.from !== 'carol' && m.to !== 'carol'));
    mount('alice');
    fireEvent.click(await screen.findByRole('button', { name: /Recovery club/ }));
    expect(await screen.findByText('Room restored')).toBeInTheDocument();
    expect(loadInvites('alice')[id]?.creator).toBe('alice');
    expect(loadInvites('alice')[id]?.members.map(m => m.account)).toEqual(['alice', 'bob']);
    expect(loadContacts('alice')).toEqual({});
    expect(calls.transact).not.toHaveBeenCalled();
  });
  it('does not invent an owner roster from its listing alone', async () => {
    await saveKey(owner); calls.fetch.mockResolvedValue([]);
    mount('alice');
    await waitFor(() => expect(calls.rooms).toHaveBeenCalled());
    expect(loadInvites('alice')).toEqual({});
  });
  it('recovers rooms and prior friends from an empty cache and retains them through account switching', async () => {
    const first = mount();
    const room = await screen.findByRole('button', { name: /Recovery club.*2 of 2 joined/ });
    fireEvent.click(room);
    expect(await screen.findByText('Room restored')).toBeInTheDocument();
    await waitFor(() => expect(loadContacts('bob')).toEqual({ carol: friend.publicKey }));
    expect(loadInvites('bob')[id]?.members).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /^carol/ }));
    expect(await screen.findByText('Private hello')).toBeInTheDocument();
    expect(screen.queryByText('Room restored')).not.toBeInTheDocument();
    first.unmount(); await saveKey(friend);
    const other = mount('carol');
    expect(screen.queryByRole('button', { name: /Recovery club/ })).not.toBeInTheDocument();
    other.unmount(); mount();
    fireEvent.click(await screen.findByRole('button', { name: /Recovery club/ }));
    expect(await screen.findByText('Room restored')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^carol/ })).toBeInTheDocument();
    expect(calls.transact).not.toHaveBeenCalled();
  });
  it('synchronizes another tab’s friend addition and removal without account leakage', async () => {
    calls.fetch.mockResolvedValue([]); calls.rooms.mockResolvedValue([]);
    mount();
    saveContact('bob', 'carol', friend.publicKey);
    fireEvent(window, new StorageEvent('storage', { key: 'cheesecrypt-contacts-bob', storageArea: localStorage }));
    expect(await screen.findByRole('button', { name: 'Remove friend carol' })).toBeInTheDocument();
    localStorage.setItem('cheesecrypt-contacts-bob', '{}');
    fireEvent(window, new StorageEvent('storage', { key: 'cheesecrypt-contacts-bob', storageArea: localStorage }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove friend carol' })).not.toBeInTheDocument());
    saveContact('alice', 'carol', friend.publicKey);
    fireEvent(window, new StorageEvent('storage', { key: 'cheesecrypt-contacts-alice', storageArea: localStorage }));
    expect(screen.queryByRole('button', { name: 'Remove friend carol' })).not.toBeInTheDocument();
  });
});