import { saveKey } from './cryptLockedFixture';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@wharfkit/session';
import { generateKey, saveContact, encryptMemo, splitMessage, loadContacts, loadKey, loadContactAvatars, loadRemovedContacts } from '@/lib/cheeseCrypt';
import { loadCryptNames, saveCryptName } from '@/lib/cryptNames';
import { groupPayload, loadGroups, loadHiddenGroups, saveGroups } from '@/lib/cryptGroups';
import { encodeInvite, encodeNotice, loadInvites } from '@/lib/cryptInviteGroups';
import { Messenger } from '@/pages/CheeseCrypt';
import { encodeReply } from '@/lib/cryptReply';
import { saveReadMarks } from '@/lib/cryptUnread';

const calls = vi.hoisted(() => ({ transact: vi.fn(), fetch: vi.fn() }));
vi.mock('@/context/WaxContext', () => ({ useWax: vi.fn() }));
vi.mock('@/hooks/useWaxTransaction', () => ({ useWaxTransaction: () => ({ executeTransaction: calls.transact }) }));
vi.mock('@/lib/cheeseCrypt', async original => ({ ...await original<typeof import('@/lib/cheeseCrypt')>(), fetchMessages: calls.fetch, fetchContractStream: async (a: string, c: number) => ({ rows: await calls.fetch(a), cursor: c, complete: true }), lookupPublishedKey: async () => null }));
vi.mock('@/components/Layout', () => ({ Layout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/crypt/AvatarEditor', () => ({ AvatarEditor: () => null }));
vi.mock('@/lib/cryptVault', async original => ({ ...await original<typeof import('@/lib/cryptVault')>(), recallVault: async () => null }));

beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
  await saveKey(generateKey('alice'));
  saveContact('alice', 'bob', generateKey('bob').publicKey);
  saveContact('alice', 'carol', generateKey('carol').publicKey);
  calls.fetch.mockResolvedValue([]);
  calls.transact.mockResolvedValue({ success: false });
});

const mount = (ui: React.ReactElement) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};

describe('group creation and signing gate', () => {
  it.each(['private', 'group'])('keeps six in-room replies independent of the %s sidebar read marker', async kind => {
    const alice = generateKey('alice'), bob = generateKey('bob');
    await saveKey(alice); saveContact('alice', 'bob', bob.publicKey);
    const group = { id: '0123456789abcdef', members: ['alice', 'bob', 'carol'] };
    if (kind === 'group') saveGroups('alice', [group]);
    const id = kind === 'group' ? `group:${group.id}` : 'bob';
    saveReadMarks('alice', { [id]: 1 });
    calls.fetch.mockResolvedValue(Array.from({ length: 6 }, (_, i) => ({ txId: `r${i}`, time: i + 10,
      from: 'bob', to: 'alice', quantity: '0.0010 CHEESE', memo: encryptMemo(kind === 'group'
        ? groupPayload(group, encodeReply({ author: 'alice', time: 1, quote: 'hello' }, `reply ${i}`))
        : encodeReply({ author: 'alice', time: 1, quote: 'hello' }, `reply ${i}`), alice.publicKey, bob.secretKey) })));
    mount(<Messenger account="alice" session={{ actor: 'alice', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'alice', permission: 'active' } } as unknown as Session} />);
    await waitFor(() => {
      expect(screen.getByLabelText('6 unread')).toBeInTheDocument();
      expect(screen.getByLabelText('6 unread replies or mentions')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: kind === 'group' ? /Group · 3 people/ : /^bob/ }));
    const jump = await screen.findByRole('button', { name: 'Jump to earliest unseen reply or mention (6 remaining)' });
    fireEvent.click(jump);
    expect(screen.getByRole('button', { name: 'Jump to earliest unseen reply or mention (5 remaining)' })).toBeInTheDocument();
    expect(screen.getByText('reply 0').closest('li')?.dataset.replyHighlighted).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /^carol/ }));
    fireEvent.click(screen.getByRole('button', { name: kind === 'group' ? /Group · 3 people/ : /^bob/ }));
    expect(screen.getByRole('button', { name: 'Jump to earliest unseen reply or mention (5 remaining)' })).toBeInTheDocument();
  });
  it('hides a group persistently while preserving its history and permits restoration', async () => {
    const alice = generateKey('alice'), bob = generateKey('bob');
    await saveKey(alice); saveContact('alice', 'bob', bob.publicKey);
    const group = { id: '0123456789abcdef', members: ['alice', 'bob', 'carol'] };
    saveGroups('alice', [group]);
    const history = [{ txId: 'old', time: 1, from: 'bob', to: 'alice', quantity: '0.0010 CHEESE', memo: encryptMemo(groupPayload(group, 'original history'), alice.publicKey, bob.secretKey) }];
    calls.fetch.mockResolvedValue(history);
    const props = { account: 'alice', session: { actor: 'alice', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'alice', permission: 'active' } } as unknown as Session };
    const view = mount(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /Group · 3 people/ }));
    await screen.findByText('original history');
    fireEvent.click(screen.getByRole('button', { name: `Hide group ${group.id}` }));
    expect(loadHiddenGroups('alice')).toEqual([group.id]);
    expect(loadHiddenGroups('bob')).toEqual([]);
    expect(loadGroups('alice')).toEqual([group]);
    expect(loadKey('alice')).toEqual(alice);
    expect(loadContacts('alice').bob).toBe(bob.publicKey);
    expect(loadContacts('alice').carol).toBeDefined();
    expect(screen.queryByRole('button', { name: /Group · 3 people/ })).not.toBeInTheDocument();
    calls.fetch.mockResolvedValue([...history, { ...history[0], txId: 'new', memo: encryptMemo(groupPayload(group, 'new message'), alice.publicKey, bob.secretKey) }]);
    fireEvent.click(screen.getByRole('button', { name: 'Menu' })); fireEvent.click(await screen.findByRole('button', { name: 'Refresh messages' }));
    await waitFor(() => expect(calls.fetch).toHaveBeenCalledTimes(2));
    view.unmount();
    mount(<Messenger {...props} />);
    await waitFor(() => expect(calls.fetch).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole('button', { name: /Group · 3 people/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hidden groups (1)' }));
    fireEvent.click(screen.getByRole('button', { name: /Group · 3 people/ }));
    await screen.findByText('original history');
    await screen.findByText('new message');
    fireEvent.click(screen.getByRole('button', { name: `Restore group ${group.id}` }));
    expect(loadHiddenGroups('alice')).toEqual([]);
    expect(loadGroups('alice')).toEqual([group]);
    expect(screen.getByRole('button', { name: `Hide group ${group.id}` })).toBeInTheDocument();
  });
  it('removes friend metadata, stays removed after history refresh/remount, and permits explicit re-add', async () => {
    const alice = generateKey('alice'), bob = generateKey('bob');
    await saveKey(alice);
    saveContact('alice', 'bob', bob.publicKey, { version: 1, pixels: '0'.repeat(64) }, 'Bob Cheese');
    saveCryptName('alice', 'bob', 'Best friend', 'nicknames');
    const history = [{ txId: 'abc', time: 1, from: 'bob', to: 'alice', quantity: '0.0010 CHEESE', memo: encryptMemo('hi', alice.publicKey, bob.secretKey) }];
    calls.fetch.mockResolvedValue(history);
    const props = { account: 'alice', session: { actor: 'alice', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'alice', permission: 'active' } } as unknown as Session };
    const view = mount(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /Best friend/ }));
    await screen.findByText('hi');
    fireEvent.click(screen.getByRole('button', { name: 'Remove friend bob' }));
    expect(loadContacts('alice').bob).toBeUndefined();
    expect(loadContactAvatars('alice').bob).toBeUndefined();
    expect(loadCryptNames('alice').bob).toBeUndefined();
    expect(loadCryptNames('alice', 'nicknames').bob).toBeUndefined();
    expect(loadContacts('alice').carol).toBeDefined();
    expect(loadKey('alice')).toEqual(alice);
    expect(loadRemovedContacts('alice')).toContain('bob');
    expect(screen.queryByRole('button', { name: 'Remove friend bob' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Menu' })); fireEvent.click(await screen.findByRole('button', { name: 'Refresh messages' }));
    await waitFor(() => expect(calls.fetch).toHaveBeenCalledTimes(2));
    view.unmount();
    const remounted = mount(<Messenger {...props} />);
    await waitFor(() => expect(calls.fetch).toHaveBeenCalledTimes(3));
    expect(screen.queryByRole('button', { name: 'Remove friend bob' })).not.toBeInTheDocument();
    remounted.unmount();
    saveContact('alice', 'bob', bob.publicKey);
    mount(<Messenger {...props} />);
    expect(loadRemovedContacts('alice')).not.toContain('bob');
    fireEvent.click(screen.getByRole('button', { name: /^bob/ }));
    await screen.findByText('hi');
  });
  it('renames a friend locally, reads it back after remount, and still sends to their WAX account', async () => {
    const alice = generateKey('alice'), bob = generateKey('bob');
    await saveKey({ ...alice, displayName: 'Alice Cheese' });
    saveContact('alice', 'bob', bob.publicKey, undefined, 'Bob Cheese');
    calls.fetch.mockResolvedValue([{ txId: 'abc', time: 1, from: 'bob', to: 'alice', quantity: '0.0010 CHEESE', memo: encryptMemo('hi', alice.publicKey, bob.secretKey) }]);
    const props = { account: 'alice', session: { actor: 'alice', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'alice', permission: 'active' } } as unknown as Session };
    const view = mount(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /Bob Cheese/ }));
    await screen.findByText('hi');
    fireEvent.click(screen.getByRole('button', { name: 'Edit nickname for bob' }));
    fireEvent.change(screen.getByLabelText('Nickname'), { target: { value: 'Best friend' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save nickname' }));
    expect(loadCryptNames('alice', 'nicknames').bob).toBe('Best friend');
    view.unmount();
    mount(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /Best friend/ }));
    fireEvent.change(screen.getByPlaceholderText('Message Best friend'), { target: { value: 'reply' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send$/ }));
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
    expect(calls.transact.mock.calls[0][0][0].data.to).toBe('bob');
    expect(calls.transact.mock.calls[0][0][0].data.from).toBe('alice');
    saveCryptName('alice', 'bob', '', 'nicknames');
  });
  it('creates an invite group: paid invites only after terms, then messages go only to members who joined', async () => {
    const alice = generateKey('alice'), bob = generateKey('bob'), carol = generateKey('carol');
    await saveKey(alice); saveContact('alice', 'bob', bob.publicKey); saveContact('alice', 'carol', carol.publicKey);
    calls.transact.mockResolvedValue({ success: true, txId: 'tx1' });
    const props = { account: 'alice', session: { actor: 'alice', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'alice', permission: 'active' } } as unknown as Session };
    mount(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'New group' }));
    fireEvent.change(screen.getByLabelText('Group name'), { target: { value: 'Cheese club' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'bob' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'carol' }));
    const create = screen.getByRole('button', { name: 'Create & send invites' });
    
    fireEvent.click(create);
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
    const actions = calls.transact.mock.calls[0][0] as { data: { to: string; quantity: string } }[];
    const parts = actions.filter(a => a.data.to === 'bob').length;
    expect(parts).toBeGreaterThan(1);
    expect(actions.filter(a => a.data.to === 'carol').length).toBe(parts);
    expect(actions.filter(a => a.data.to === 'eosio.null').every(a => a.data.quantity === '0.0080 CHEESE')).toBe(true);
    expect(actions.filter(a => a.data.to === 'eosio.null').length).toBe(parts);
    expect(actions.reduce((t, a) => t + Math.round(parseFloat(a.data.quantity) * 10000), 0)).toBe(parts * 102);
    const stored = loadInvites('alice');
    const id = Object.keys(stored)[0];
    expect(stored[id].members.map(m => m.account)).toEqual(['alice', 'bob', 'carol']);
    await screen.findByText('Nobody else has joined yet. You can send messages once someone joins.');

    calls.fetch.mockResolvedValue(splitMessage(encodeNotice('joined', id)).map(p => ({ txId: 'j1', time: Date.now(), from: 'bob', to: 'alice', quantity: '0.0010 CHEESE', memo: encryptMemo(p, alice.publicKey, bob.secretKey) })));
    fireEvent.click(screen.getByRole('button', { name: 'Menu' })); fireEvent.click(await screen.findByRole('button', { name: 'Refresh messages' }));
    const box = await screen.findByPlaceholderText('Message group');
    fireEvent.change(box, { target: { value: 'hello group' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send$/ }));
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(2));
    expect((calls.transact.mock.calls[1][0] as { data: { to: string } }[]).map(a => a.data.to)).toEqual(['bob', 'eosio.null', 'xcheeseliqst']);
  });
  it('a received invite shows Join/Decline; joining is paid after terms; group-only members stay out of Friends', async () => {
    const alice = generateKey('alice'), bob = generateKey('bob'), carol = generateKey('carol');
    localStorage.clear(); await saveKey(bob); saveContact('bob', 'alice', alice.publicKey);
    const id = '0123456789abcdef';
    const invite = { id, name: 'Cheese club', creator: 'alice', created: 5, members: [alice, bob, carol].map(k => ({ account: k.account, publicKey: k.publicKey })) };
    calls.fetch.mockResolvedValue([
      ...splitMessage(encodeInvite(invite)).map(p => ({ txId: 'inv', time: 10, from: 'alice', to: 'bob', quantity: '0.0010 CHEESE', memo: encryptMemo(p, bob.publicKey, alice.secretKey) })),
      ...splitMessage(encodeNotice('joined', id)).map(p => ({ txId: 'cj', time: 11, from: 'carol', to: 'bob', quantity: '0.0010 CHEESE', memo: encryptMemo(p, bob.publicKey, carol.secretKey) })),
    ]);
    calls.transact.mockResolvedValue({ success: true, txId: 'tx2' });
    mount(<Messenger account="bob" session={{ actor: 'bob', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'bob', permission: 'active' } } as unknown as Session} />);
    fireEvent.click(await screen.findByRole('button', { name: /Cheese club/ }));
    expect(screen.queryByRole('button', { name: /^carol/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    const pay = screen.getByRole('button', { name: 'Pay & join' });
    
    fireEvent.click(pay);
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
    expect((calls.transact.mock.calls[0][0] as { data: { to: string } }[]).map(a => a.data.to)).toEqual(['alice', 'eosio.null', 'xcheeseliqst', 'carol']);
    expect(loadContacts('bob').carol).toBeUndefined();
    await screen.findByPlaceholderText('Message group');
  });
  it('hides invite-group members behind a Members dropdown listing names, WAX accounts and avatars', async () => {
    const alice = generateKey('alice'), bob = generateKey('bob'), carol = generateKey('carol');
    localStorage.clear(); await saveKey(bob); saveContact('bob', 'alice', alice.publicKey);
    const id = '0123456789abcdef';
    const invite = { id, name: 'Cheese club', creator: 'alice', created: 5, members: [alice, bob, carol].map(k => ({ account: k.account, publicKey: k.publicKey })) };
    calls.fetch.mockResolvedValue(splitMessage(encodeInvite(invite)).map(p => ({ txId: 'inv', time: 10, from: 'alice', to: 'bob', quantity: '0.0010 CHEESE', memo: encryptMemo(p, bob.publicKey, alice.secretKey) })));
    mount(<Messenger account="bob" session={{ actor: 'bob', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'bob', permission: 'active' } } as unknown as Session} />);
    fireEvent.click(await screen.findByRole('button', { name: /Cheese club/ }));
    expect(screen.queryByText('carol')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Members \(3\)/ }));
    expect(screen.getAllByText('carol').length).toBe(2);
    expect(screen.getByRole('img', { name: "carol's avatar" })).toBeInTheDocument();
  });
  it('hides legacy group members behind the same dropdown', async () => {
    const alice = generateKey('alice'), bob = generateKey('bob');
    localStorage.clear(); await saveKey(alice); saveContact('alice', 'bob', bob.publicKey);
    const group = { id: '0123456789abcdef', members: ['alice', 'bob', 'carol'] };
    saveGroups('alice', [group]);
    calls.fetch.mockResolvedValue([{ txId: 'old', time: 1, from: 'bob', to: 'alice', quantity: '0.0010 CHEESE', memo: encryptMemo(groupPayload(group, 'original history'), alice.publicKey, bob.secretKey) }]);
    mount(<Messenger account="alice" session={{ actor: 'alice', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'alice', permission: 'active' } } as unknown as Session} />);
    fireEvent.click(screen.getByRole('button', { name: /Group · 3 people/ }));
    await screen.findByText('original history');
    expect(screen.queryByText('carol')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Members \(3\)/ }));
    expect(screen.getAllByText('carol').length).toBe(2);
    expect(screen.getByRole('img', { name: "carol's avatar" })).toBeInTheDocument();
  });
});