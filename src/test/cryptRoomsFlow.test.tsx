import { saveKey } from './cryptLockedFixture';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@wharfkit/session';
import { decryptMemo, encryptMemo, generateKey, partCount, saveContact } from '@/lib/cheeseCrypt';
import { buildCg2Actions, encodeNotice, encodeAdmission, encodeMemberAdd, encodeGroupText, encodeModeration, encodePolicySnapshot, loadDecisions, loadInvites, saveDecision, saveInvites, type InviteGroup } from '@/lib/cryptInviteGroups';
import { encodeListing, saveRoomRequest } from '@/lib/cryptRooms';
import { Messenger } from '@/pages/CheeseCrypt';
import { loadRoomProfiles } from '@/lib/cryptRoomProfiles';

const calls = vi.hoisted(() => ({ fetch: vi.fn(), lookup: vi.fn(), transact: vi.fn(), rooms: vi.fn() }));
vi.mock('@/context/WaxContext', () => ({ useWax: vi.fn() }));
vi.mock('@/hooks/useWaxTransaction', () => ({ useWaxTransaction: () => ({ executeTransaction: calls.transact }) }));
vi.mock('@/lib/cheeseCrypt', async original => ({ ...await original<typeof import('@/lib/cheeseCrypt')>(), fetchMessages: calls.fetch, fetchContractStream: async (a: string, c: number) => ({ rows: await calls.fetch(a), cursor: c, complete: true }), lookupPublishedKey: calls.lookup, fetchRoomMemos: calls.rooms }));
vi.mock('@/lib/cryptVault', async original => ({ ...await original<typeof import('@/lib/cryptVault')>(), recallVault: async () => null }));
vi.mock('@/lib/adminData', async original => ({ ...await original<typeof import('@/lib/adminData')>(), fetchBannadAdmins: async () => [{ account: 'alice' }, { account: 'bob' }, { account: 'carol' }] }));
vi.mock('@/lib/cryptRoomDenylist', async original => ({ ...await original<typeof import('@/lib/cryptRoomDenylist')>(), fetchRoomCurators: async () => ['alice', 'bob', 'carol'], fetchRoomHides: async () => [] }));

const alice = generateKey('alice'), bob = generateKey('bob'), carol = generateKey('carol');
const ID = '00112233445566ff';
const invite: InviteGroup = { id: ID, name: 'Cheese club', creator: 'alice', created: 1000, members: [alice, bob].map(k => ({ account: k.account, publicKey: k.publicKey })) };
const listing = { txId: 'list', time: 50, from: 'alice', to: 'eosio.null', quantity: '80.0000 CHEESE', memo: encodeListing({ id: ID, name: 'Cheese club', topic: 'All cheese', tags: ['cheese'], publicKey: alice.publicKey, members: 1 }) };
const joinMemo = { txId: 'join', time: 100, from: 'carol', to: 'alice', quantity: '0.0010 CHEESE', memo: encryptMemo(encodeNotice('join', ID), alice.publicKey, carol.secretKey) };
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Messenger account="alice" session={{ actor: 'alice', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'alice', permission: 'active' } } as unknown as Session} /></QueryClientProvider>);

beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks(); await saveKey(alice); saveContact('alice', 'bob', bob.publicKey); saveInvites('alice', { [ID]: invite });
  calls.fetch.mockResolvedValue([joinMemo]); calls.rooms.mockResolvedValue([listing]);
  calls.lookup.mockImplementation(async (a: string) => (a === 'carol' ? carol.publicKey : null));
  calls.transact.mockResolvedValue({ success: true, txId: 'tx' });
});

describe('public rooms', () => {
  it('owner readmission refreshes a retained roster, room name, profiles and departure information before joining', async () => {
    const now = Date.now();
    await saveKey({ ...alice, displayName: 'cheeseplum' });
    const room = { ...invite, publicRoom: true, members: [alice, bob, carol].map(k => ({ account: k.account, publicKey: k.publicKey })) };
    saveInvites('alice', { [ID]: room });
    const leave = (k: typeof bob, at: number) => ({ txId: `leave-${k.account}`, time: at, from: k.account, to: 'alice', quantity: '0.0001 CHEESE', memo: encryptMemo(encodeNotice('leave', ID), alice.publicKey, k.secretKey) });
    const meta = { txId: 'meta', time: now - 4000, from: 'alice', to: 'bob', quantity: '0.0001 CHEESE', memo: encryptMemo('\u0002CG2:meta:' + JSON.stringify({ i: ID, n: 'Updated cheese club' }), bob.publicKey, alice.secretKey) };
    const request = { txId: 'request', time: now - 1000, from: 'bob', to: 'alice', quantity: '0.0001 CHEESE', memo: encryptMemo(encodeNotice('join', ID), alice.publicKey, bob.secretKey) };
    const ownerHistory = [leave(bob, now - 3000), leave(carol, now - 2000), meta, request];
    calls.fetch.mockResolvedValue(ownerHistory);
    const owner = mount();
    const panel = await screen.findByRole('region', { name: 'Room join requests' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Accept' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pay & invite' }));
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
    const actions = calls.transact.mock.calls[0][0] as { data: { from: string; to: string; quantity: string; memo: string } }[];
    expect(loadInvites('alice')[ID].members).toHaveLength(3);
    expect(actions.filter(a => a.data.to === 'bob' || a.data.to === 'carol').every(a => a.data.quantity === '0.0001 CHEESE')).toBe(true);
    owner.unmount();
    await saveKey(bob); saveInvites('bob', { [ID]: invite }); saveDecision('bob', ID, 'left', now - 3000);
    saveRoomRequest('bob', { id: ID, creator: 'alice', publicKey: alice.publicKey, name: 'Cheese club' }, now - 1000);
    calls.fetch.mockResolvedValue(actions.filter(a => a.data.to === 'bob').map(a => ({ ...a.data, txId: 'readmission', time: now })));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Messenger account="bob" session={{ actor: 'bob', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'bob', permission: 'active' } } as unknown as Session} /></QueryClientProvider>);
    await waitFor(() => expect(loadInvites('bob')[ID]?.members).toHaveLength(3));
    await waitFor(() => expect(loadRoomProfiles('bob').alice?.displayName).toBe('cheeseplum'));
    fireEvent.click(await screen.findByRole('button', { name: /Invited by cheeseplum/ }));
    expect(screen.queryByPlaceholderText('Message group')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('region', { name: 'Group invites' })).getByRole('button', { name: /^Join$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Pay & join' }));
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(2));
    expect(await screen.findByPlaceholderText('Message group')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Updated cheese club/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Members \(2\)/ })).toBeInTheDocument();
  });
  it.each(['listing', 'restored chat'])('hides a left room from Groups and requests fresh owner approval only from its %s', async entry => {
    const leftAt = Date.now() - 1000;
    localStorage.clear(); await saveKey(bob); saveInvites('bob', { [ID]: invite }); saveDecision('bob', ID, 'left', leftAt);
    saveRoomRequest('bob', { id: ID, creator: 'alice', publicKey: alice.publicKey, name: 'Cheese club' }, leftAt - 1000);
    calls.fetch.mockResolvedValue([]);
    if (entry === 'restored chat') {
      localStorage.removeItem('cheesecrypt-invite-decisions-bob');
      calls.fetch.mockResolvedValue([{ txId: 'departed', time: leftAt, from: 'bob', to: 'alice', quantity: '0.0001 CHEESE', memo: encryptMemo(encodeNotice('leave', ID), alice.publicKey, bob.secretKey) }]);
    }
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Messenger account="bob" session={{ actor: 'bob', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'bob', permission: 'active' } } as unknown as Session} /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Public rooms' }));
    await screen.findByRole('list', { name: 'Listed rooms' });
    const ask = await screen.findByRole('button', { name: /Ask to rejoin/ });
    // The room is gone from Groups and its conversation cannot be opened; the search is the only way back.
    expect(screen.queryByRole('button', { name: /^Cheese club/ })).not.toBeInTheDocument();
    expect(screen.queryByText('You left')).not.toBeInTheDocument();
    expect(screen.queryByText(/Request pending · waiting for/)).not.toBeInTheDocument();
    fireEvent.click(ask);
    const pay = await screen.findByRole('button', { name: 'Pay & ask' });
    fireEvent.click(pay);
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
    if (entry !== 'restored chat') expect(loadDecisions('bob')[ID]?.status).toBe('left');
    const actions = calls.transact.mock.calls[0][0] as { data: { to: string; quantity: string; memo: string } }[];
    expect(actions.map(a => [a.data.to, a.data.quantity])).toEqual([['alice', '0.0001 CHEESE'], ['eosio.null', '0.0080 CHEESE'], ['xcheeseliqst', '0.0020 CHEESE']]);
    expect(actions[0].data.memo).not.toBe(encodeNotice('joined', ID));
    expect(screen.queryByPlaceholderText('Message group')).not.toBeInTheDocument();
    expect(await screen.findByText(/Request pending · waiting for/)).toBeInTheDocument();
  });

  it('a removed member loses the room from Groups and sees only a banned notice in the search', async () => {
    const now = Date.now();
    const room = { ...invite, publicRoom: true, members: [alice, bob, carol].map(k => ({ account: k.account, publicKey: k.publicKey })) };
    localStorage.clear(); await saveKey(bob); saveInvites('bob', { [ID]: room }); saveDecision('bob', ID, 'joined', now - 9000);
    const fromOwner = (txId: string, time: number, payload: string) => ({ txId, time, from: 'alice', to: 'bob', quantity: '0.0001 CHEESE', memo: encryptMemo(payload, bob.publicKey, alice.secretKey) });
    // A later member's verified bootstrap: the admission and its policy snapshot share one transaction.
    const keys = { bob: bob.publicKey };
    const admit = [...buildCg2Actions(alice, ['bob'], keys, encodeAdmission(room), []), ...buildCg2Actions(alice, ['bob'], keys, encodePolicySnapshot(ID, ['alice', 'carol'], [], []), [])]
      .filter(a => a.data.to === 'bob').map(a => ({ ...a.data, time: now - 8000, txId: 'admit' }));
    calls.fetch.mockResolvedValue([...admit,
      fromOwner('said', now - 7000, encodeGroupText(ID, 'Before the removal')), fromOwner('ban', now - 6000, encodeModeration(ID, 'bob'))]);
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Messenger account="bob" session={{ actor: 'bob', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'bob', permission: 'active' } } as unknown as Session} /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Public rooms' }));
    const list = await screen.findByRole('list', { name: 'Listed rooms' });
    await waitFor(() => expect(list).toHaveTextContent('You are banned from this group'));
    expect(within(list).queryByRole('button', { name: /Ask to/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Cheese club/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Before the removal')).not.toBeInTheDocument();
    expect(calls.transact).not.toHaveBeenCalled();
  });

  it('shows the listed room in search and a stranger\'s join request; accepting pays one updated invite to every member', async () => {
    mount();
    const panel = await screen.findByRole('region', { name: 'Room join requests' });
    expect(within(panel).getByText('Cheese club')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Public rooms' }));
    expect(await screen.findByRole('list', { name: 'Listed rooms' })).toHaveTextContent('Your room');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    fireEvent.click(within(panel).getByRole('button', { name: 'Accept' }));
    const pay = await screen.findByRole('button', { name: 'Pay & invite' });
    fireEvent.click(pay);
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
    const actions = calls.transact.mock.calls[0][0] as { data: { to: string; quantity: string } }[];
    const to = actions.map(a => a.data.to);
    expect(new Set(to.filter(t => t !== 'eosio.null' && t !== 'xcheeseliqst'))).toEqual(new Set(['bob', 'carol']));
    const bootstrapParts = partCount(encodeAdmission({ ...invite, members: [...invite.members, { account: 'carol', publicKey: carol.publicKey }] }));
    const deltaParts = partCount(encodeMemberAdd(invite, { account: 'carol', publicKey: carol.publicKey }));
    expect(to.filter(t => t === 'bob').length).toBe(deltaParts + 1);
    expect(to.filter(t => t === 'carol').length).toBe(bootstrapParts + 2);
    expect(to.filter(t => t === 'eosio.null').length).toBe(bootstrapParts + deltaParts + 2);
    expect(actions.filter(a => a.data.to === 'bob' || a.data.to === 'carol').every(a => a.data.quantity === '0.0001 CHEESE')).toBe(true);
    expect(actions.filter(a => a.data.to === 'eosio.null').every(a => a.data.quantity === '0.0080 CHEESE')).toBe(true);
    await waitFor(() => expect(loadInvites('alice')[ID].members.map(m => m.account)).toEqual(['alice', 'bob', 'carol']));
  });

  it('declining a join request pays one encrypted decline note to the requester and is remembered', async () => {
    const view = mount();
    const panel = await screen.findByRole('region', { name: 'Room join requests' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Decline' }));
    const pay = await screen.findByRole('button', { name: 'Pay & decline' });
    fireEvent.click(pay);
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
    const actions = calls.transact.mock.calls[0][0] as { data: { to: string; quantity: string } }[];
    expect(actions.map(a => [a.data.to, a.data.quantity])).toEqual([['carol', '0.0001 CHEESE'], ['eosio.null', '0.0080 CHEESE'], ['xcheeseliqst', '0.0020 CHEESE']]);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Room join requests' })).not.toBeInTheDocument());
    const fetchedBeforeRemount = calls.fetch.mock.calls.length;
    view.unmount(); mount();
    await waitFor(() => expect(calls.fetch.mock.calls.length).toBeGreaterThan(fetchedBeforeRemount));
    expect(screen.queryByRole('region', { name: 'Room join requests' })).not.toBeInTheDocument();
  });

  it('the requester sees a pending request in Groups until the owner declines it', async () => {
    localStorage.clear(); await saveKey(carol);
    saveRoomRequest('carol', { id: ID, creator: 'alice', publicKey: alice.publicKey, name: 'Cheese club' }, 1000);
    calls.fetch.mockResolvedValue([]);
    const mountCarol = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Messenger account="carol" session={{ actor: 'carol', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'carol', permission: 'active' } } as unknown as Session} /></QueryClientProvider>);
    const first = mountCarol();
    expect(await screen.findByText(/Request pending/)).toBeInTheDocument();
    first.unmount();
    calls.fetch.mockResolvedValue([{ txId: 'no', time: 5000, from: 'alice', to: 'carol', quantity: '0.0001 CHEESE', memo: encryptMemo(encodeNotice('join-no', ID), carol.publicKey, alice.secretKey) }]);
    mountCarol();
    expect(await screen.findByText(/Request declined by alice/)).toBeInTheDocument();
    expect(screen.queryByText(/Request pending/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss declined request' }));
    expect(screen.queryByText(/Request declined/)).not.toBeInTheDocument();
  });

  it('a decline sent before a newer request does not cancel it', async () => {
    localStorage.clear(); await saveKey(carol);
    saveRoomRequest('carol', { id: ID, creator: 'alice', publicKey: alice.publicKey, name: 'Cheese club' }, 1_000_000);
    calls.fetch.mockResolvedValue([{ txId: 'no', time: 1000, from: 'alice', to: 'carol', quantity: '0.0001 CHEESE', memo: encryptMemo(encodeNotice('join-no', ID), carol.publicKey, alice.secretKey) }]);
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Messenger account="carol" session={{ actor: 'carol', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'carol', permission: 'active' } } as unknown as Session} /></QueryClientProvider>);
    expect(await screen.findByText(/Request pending/)).toBeInTheDocument();
  });

  it('delivers the ninth-member bootstrap through the stranger path and lets the newcomer join', async () => {
    const members = [alice, bob, ...Array.from({ length: 6 }, (_, i) => generateKey(`peer${String.fromCharCode(97 + i)}`))];
    saveInvites('alice', { [ID]: { ...invite, members: members.map(k => ({ account: k.account, publicKey: k.publicKey })) } });
    const ownerView = mount();
    const panel = await screen.findByRole('region', { name: 'Room join requests' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Accept' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pay & invite' }));
    await waitFor(() => expect(loadInvites('alice')[ID].members).toHaveLength(9));
    const actions = calls.transact.mock.calls[0][0] as { data: { from: string; to: string; quantity: string; memo: string } }[];
    ownerView.unmount();
    await saveKey(carol);
    saveRoomRequest('carol', { id: ID, creator: 'alice', publicKey: alice.publicKey });
    calls.fetch.mockResolvedValue(actions.filter(a => a.data.to === 'carol').map(a => ({ ...a.data, txId: 'admission', time: Date.now() })));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Messenger account="carol" session={{ actor: 'carol', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'carol', permission: 'active' } } as unknown as Session} /></QueryClientProvider>);
    await waitFor(() => expect(loadInvites('carol')[ID]?.members).toHaveLength(9));
    fireEvent.click(await screen.findByRole('button', { name: /Invited by alice/ }));
    fireEvent.click(within(await screen.findByRole('region', { name: 'Group invites' })).getByRole('button', { name: /^Join$/ }));
    const pay = await screen.findByRole('button', { name: 'Pay & join' });
    fireEvent.click(pay);
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(2));
    expect(await screen.findByPlaceholderText('Message group')).toBeInTheDocument();
  });

  it('lists a room from the unified room settings dialog, warning that the public key becomes visible', async () => {
    calls.rooms.mockResolvedValue([]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /1 of 2 joined/ }));
    expect(screen.queryByRole('button', { name: /^Pay & list room/ })).not.toBeInTheDocument();
    fireEvent.keyDown(await screen.findByRole('button', { name: 'Group options' }), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('menuitem', { name: /Edit group/ }));
    const settings = await screen.findByRole('dialog', { name: '✏️ Room settings' });
    expect(within(settings).getByText(/public messaging key are published on chain/)).toBeInTheDocument();
    fireEvent.click(within(settings).getByRole('checkbox', { name: /Require Quantum Shield/ }));
    const pay = within(settings).getByRole('button', { name: /^Pay & list room/ });
    fireEvent.click(pay);
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
    const actions = calls.transact.mock.calls[0][0] as { data: { to: string; quantity: string; memo?: string } }[];
    expect(actions.filter(a => a.data.to === 'eosio.null').map(a => a.data.quantity)).toEqual(['80.0000 CHEESE', '0.0080 CHEESE']);
    expect(actions.filter(a => a.data.to === 'xcheeseliqst').map(a => a.data.quantity)).toEqual(['20.0000 CHEESE', '0.0020 CHEESE']);
    expect(actions.find(a => a.data.to === 'eosio.null')?.data.memo?.startsWith('CRYPTROOM1:')).toBe(true);
    await waitFor(() => expect(within(settings).getByText(/This room is listed publicly, so anyone can find it and ask to join/)).toBeInTheDocument());
  });
});
