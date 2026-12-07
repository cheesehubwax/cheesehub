import { saveKey } from './cryptLockedFixture';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@wharfkit/session';
import { decryptMemo, encryptMemo, generateKey, saveContact } from '@/lib/cheeseCrypt';
import { encodeReaction, parseReaction } from '@/lib/cryptReactions';
import { encodeAdmin, encodeGroupText, encodePin, encodeRoomPolicy, loadInvites, parseCg2, saveDecision, saveInvites } from '@/lib/cryptInviteGroups';
import { editTarget } from '@/lib/cryptEdits';
import { decodeConversations } from '@/lib/cryptGroups';
import { encodeReply } from '@/lib/cryptReply';
import { saveReadMarks } from '@/lib/cryptUnread';
import { Messenger } from '@/pages/CheeseCrypt';
import { CryptStorageNotice } from '@/components/crypt/CryptStorageNotice';
import { clearCryptLookupCache } from '@/lib/cryptStorage';
import { loadRoomProfiles, saveRoomProfiles } from '@/lib/cryptRoomProfiles';

const calls = vi.hoisted(() => ({ fetch: vi.fn(), transact: vi.fn() }));
vi.mock('@/context/WaxContext', () => ({ useWax: vi.fn() }));
vi.mock('@/hooks/useWaxTransaction', () => ({ useWaxTransaction: () => ({ executeTransaction: calls.transact }) }));
vi.mock('@/lib/cryptSponsor', async original => ({ ...await original<typeof import('@/lib/cryptSponsor')>(), fetchSponsorBudget: async () => null }));
vi.mock('@/lib/cryptInstant', async original => ({ ...await original<typeof import('@/lib/cryptInstant')>(), fetchInstantStatus: async () => null }));
vi.mock('@/lib/cheeseCrypt', async original => ({ ...await original<typeof import('@/lib/cheeseCrypt')>(), CRYPT_ROUTER_ENABLED: true, fetchMessages: calls.fetch,
  fetchContractStream: async (_: string, cursor: number) => ({ rows: await calls.fetch(), cursor, complete: true }),
  fetchRoomMemos: async () => [], lookupPublishedKey: async () => null }));
vi.mock('@/lib/cryptVault', async original => ({ ...await original<typeof import('@/lib/cryptVault')>(), recallVault: async () => null }));
vi.mock('@/components/crypt/CryptTrustBadge', async original => ({ ...await original<typeof import('@/components/crypt/CryptTrustBadge')>(), CryptTrustBadge: () => null }));
vi.mock('@/components/crypt/CryptNftCard', () => ({ CryptNftCard: () => { throw new Error('Synthetic NFT failure'); } }));
vi.mock('@/components/crypt/ChatMessageItem', async original => {
  const actual = await original<typeof import('@/components/crypt/ChatMessageItem')>();
  return { ChatMessageItem: (props: Parameters<typeof actual.ChatMessageItem>[0]) => {
    if (props.m.text === 'synthetic broken row') throw new Error('Synthetic row failure');
    return <actual.ChatMessageItem {...props} />;
  } };
});

const alice = generateKey('alice'), bob = generateKey('bob');
const id = '0123456789abcdef';
const memo = (text: string, i: number, group = true) => ({ txId: `room-${i}`, time: 100 + i, from: 'bob', to: 'alice', quantity: '0.0001 CHEESE',
  memo: encryptMemo(group ? encodeGroupText(id, text) : text, alice.publicKey, bob.secretKey) });
beforeEach(async () => {
  localStorage.clear(); vi.clearAllMocks();
  vi.stubGlobal('DOMRect', { fromRect: ({ x = 0, y = 0, width = 0, height = 0 } = {}) => ({ x, y, width, height, top: y, left: x, bottom: y + height, right: x + width }) });
  Element.prototype.scrollIntoView = vi.fn();
  await saveKey(alice); saveContact('alice', 'bob', bob.publicKey);
  saveInvites('alice', { [id]: { id, name: 'Public cheese room', creator: 'bob', created: 1, publicRoom: true,
    members: [alice, bob].map(k => ({ account: k.account, publicKey: k.publicKey })) } });
  saveDecision('alice', id, 'joined', 2);
  saveReadMarks('alice', { [`group:${id}`]: 1, bob: 1 });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); clearCryptLookupCache(); });
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <Messenger account="alice" session={{ actor: 'alice', walletPlugin: { id: 'anchor' }, permissionLevel: { actor: 'alice', permission: 'active' } } as unknown as Session} />
</QueryClientProvider>);

describe('authenticated public-room rendering', () => {
  it('reads encrypted public-room mentions and clears both counters without losing skipped alerts on reopen', async () => {
    calls.fetch.mockResolvedValue([memo('Hello @alice, please join us', 0),
      memo(encodeReply({ author: 'alice', time: 1, quote: 'original' }, 'Thanks @alice @alice'), 1)]);
    const view = mount();
    expect(await screen.findByLabelText('2 unread replies or mentions')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Public cheese room/ }));
    const list = await screen.findByRole('list', { name: 'Chat messages' });
    expect(within(list).getAllByText('@alice')).toHaveLength(3);
    fireEvent.click(await screen.findByRole('button', { name: 'Jump to earliest unseen reply or mention (2 remaining)' }));
    expect(screen.getByRole('button', { name: 'Jump to earliest unseen reply or mention (1 remaining)' })).toBeInTheDocument();
    expect(screen.getByLabelText('1 unread replies or mentions')).toBeInTheDocument();
    view.unmount(); mount();
    fireEvent.click(await screen.findByRole('button', { name: /Public cheese room/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Jump to earliest unseen reply or mention (1 remaining)' }));
    expect(screen.queryByRole('button', { name: /Jump to earliest unseen reply or mention/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('1 unread replies or mentions')).not.toBeInTheDocument();
    expect(calls.transact).not.toHaveBeenCalled();
  });
  it('admin pins, opens, unpins and re-pins a real encrypted message, retaining history after remount', async () => {
    vi.stubGlobal('DOMRect', { fromRect: ({ x = 0, y = 0, width = 0, height = 0 } = {}) => ({ x, y, width, height, top: y, left: x, bottom: y + height, right: x + width }) });
    const time = Date.now() - 10 * 60_000;
    const rows = [{ ...memo('fixture', 0, false), time: time - 1000, memo: encryptMemo(encodeRoomPolicy(id, true, ['bob', 'alice']), alice.publicKey, bob.secretKey) },
      { ...memo('fixture', 1, false), time: time - 500, memo: encryptMemo(encodeAdmin(id, 'alice', true), alice.publicKey, bob.secretKey) },
      { ...memo('Meet here tomorrow', 2), time }];
    calls.fetch.mockImplementation(async () => [...rows]);
    calls.transact.mockImplementation(async (actions: Array<{ name: string; data: { copies?: Array<{ to: string; memo: string }> } }>) => {
      const copies = actions.find(a => a.name === 'sendmsg' || a.name === 'sendfree')?.data.copies;
      expect(copies).toHaveLength(1);
      const encrypted = copies?.[0].memo;
      if (!encrypted) throw new Error('Missing pin delivery');
      expect(parseCg2(decryptMemo(encrypted, alice.publicKey, bob.secretKey))?.kind).toBe('pin');
      const txId = `pin-${calls.transact.mock.calls.length}`;
      rows.push({ ...memo('', rows.length), txId, from: 'alice', to: 'bob', time: Date.now(), memo: encrypted });
      return { success: true, txId };
    });
    const view = mount();
    fireEvent.click(await screen.findByRole('button', { name: /Public cheese room/ }));
    fireEvent.contextMenu(await screen.findByText('Meet here tomorrow'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '📌 Pin message' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm pin' }));
    await screen.findByRole('button', { name: 'Show pinned message' }, { timeout: 8000 });
    fireEvent.click(screen.getByRole('button', { name: 'Show pinned message' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Meet here tomorrow')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unpin' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm unpin' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Show pinned message' })).not.toBeInTheDocument(), { timeout: 8000 });
    expect(calls.transact).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(JSON.parse(localStorage.getItem('cheesecrypt-pin-history-standard-alice') || '[]').some((r: { txId: string }) => r.txId === 'room-2')).toBe(true));
    // The source ages out of the server page; the encrypted local pin archive keeps it available.
    rows.splice(2, 1);
    view.unmount(); mount();
    fireEvent.click(await screen.findByRole('button', { name: /Public cheese room/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pinned message history' }));
    expect(within(await screen.findByRole('dialog')).getByText('Meet here tomorrow')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Re-pin this message' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm pin' }));
    await screen.findByRole('button', { name: 'Show pinned message' }, { timeout: 8000 });
    expect(calls.transact).toHaveBeenCalledTimes(3);
    expect(JSON.parse(localStorage.getItem('cheesecrypt-room-controls-alice') || '[]').every((r: { memo: string }) => !r.memo.includes('Meet here tomorrow'))).toBe(true);
  }, 25_000);
  it('regular members can open owner pins but cannot pin or unpin', async () => {
    const message = memo('Owner announcement', 0);
    const decoded = decodeConversations([message], alice, { bob: bob.publicKey }, Date.now());
    const digest = editTarget(decoded[0]);
    calls.fetch.mockResolvedValue([message, { ...memo('fixture', 1, false), memo: encryptMemo(encodePin(id, 'bob', digest, true, message.time), alice.publicKey, bob.secretKey) }]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Public cheese room/ }));
    const list = await screen.findByRole('list', { name: 'Chat messages' });
    fireEvent.contextMenu(await within(list).findByText('Owner announcement'));
    expect(screen.queryByRole('menuitem', { name: /Pin message/ })).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: 'Show pinned message' }));
    expect(within(await screen.findByRole('dialog')).getByText('Owner announcement')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unpin' })).not.toBeInTheDocument();
    expect(calls.transact).not.toHaveBeenCalled();
  });
  it('replaces and removes my reaction with one signed send each and reads the encrypted result back', async () => {
    vi.stubGlobal('DOMRect', { fromRect: ({ x = 0, y = 0, width = 0, height = 0 } = {}) => ({ x, y, width, height, top: y, left: x, bottom: y + height, right: x + width }) });
    const time = Date.now() - 60_000;
    const rows = [{ ...memo('Reaction target', 0), time },
      { ...memo('', 1), time: time + 1000, from: 'alice', to: 'bob',
        memo: encryptMemo(encodeGroupText(id, encodeReaction({ add: true, author: 'bob', time, emoji: '👍' })), bob.publicKey, alice.secretKey) }];
    calls.fetch.mockImplementation(async () => [...rows]);
    // Keep sponsor lookups local to this test; the paid router shape stays unchanged.
    calls.transact.mockImplementation(async (actions: Array<{ name: string; data: { to?: string; memo?: string; copies?: Array<{ to: string; memo: string }> } }>) => {
      const send = actions.find(a => a.name === 'sendmsg' || a.name === 'sendfree');
      const copies = send?.data.copies ?? actions.filter(a => a.name === 'transfer' && a.data.to === 'bob').map(a => ({ to: a.data.to, memo: a.data.memo }));
      expect(copies).toHaveLength(1);
      const encrypted = copies.find(r => r.to === 'bob')?.memo;
      if (!encrypted) throw new Error('Missing single encrypted reaction delivery');
      const plain = decryptMemo(encrypted, alice.publicKey, bob.secretKey);
      const control = parseCg2(plain);
      expect(control?.kind === 'msg' ? parseReaction(control.text) : null).toMatchObject({ replace: true });
      rows.push({ ...memo('', rows.length), from: 'alice', to: 'bob', time: Date.now(), memo: encrypted });
      return { success: true, txId: `reaction-${rows.length}` };
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Public cheese room/ }));
    await screen.findByRole('button', { name: '👍 1, including you' });
    fireEvent.contextMenu(screen.getByText('Reaction target'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'React 😂' }));
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(1));
    await expect(calls.transact.mock.results[0].value).resolves.toMatchObject({ success: true });
    expect(rows).toHaveLength(3);
    await screen.findByRole('button', { name: '😂 1, including you' }, { timeout: 8000 });
    expect(screen.queryByRole('button', { name: '👍 1, including you' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '😂 1, including you' }));
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: '😂 1, including you' })).not.toBeInTheDocument(), { timeout: 8000 });
    const last = rows[rows.length - 1];
    const text = decryptMemo(last.memo, alice.publicKey, bob.secretKey);
    const control = parseCg2(text);
    expect(control?.kind === 'msg' ? parseReaction(control.text) : null).toMatchObject({ add: false, replace: true });
  }, 25_000);
  it('opens an unlocked public room with full storage and recovers without losing draft, profiles or consent', async () => {
    localStorage.setItem('cheesecrypt-trust-snapshot-v1', 'old disposable lookup cache');
    const write = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (localStorage.getItem('cheesecrypt-trust-snapshot-v1')) throw new DOMException('Full', 'QuotaExceededError');
      return write.call(this, key, value);
    });
    saveRoomProfiles('alice', { bob: { displayName: 'Bob', time: 1, self: true } });
    calls.fetch.mockResolvedValue([memo(encodeReply({ author: 'alice', time: 1, quote: 'original' }, 'Quota-safe reply'), 0)]);
    render(<CryptStorageNotice />);
    const view = mount();
    fireEvent.click(await screen.findByRole('button', { name: /Public cheese room/ }));
    expect(await screen.findByText('Quota-safe reply')).toBeInTheDocument();
    const draft = screen.getByPlaceholderText('Message group');
    fireEvent.change(draft, { target: { value: 'Keep my draft through recovery' } });
    fireEvent.click(screen.getByRole('button', { name: 'Jump to earliest unseen reply or mention (1 remaining)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear lookup cache' }));
    expect(draft).toHaveValue('Keep my draft through recovery');
    expect(loadRoomProfiles('alice').bob?.displayName).toBe('Bob');
    expect(localStorage.getItem('cheesecrypt-invite-decisions-alice')).toContain('joined');
    expect(localStorage.getItem('cheesecrypt-keylock-alice')).not.toBeNull();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    view.unmount();
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Public cheese room/ }));
    expect(await screen.findByText('Quota-safe reply')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Jump to earliest unseen reply/ })).not.toBeInTheDocument();
    expect(calls.transact).not.toHaveBeenCalled();
  });
  it('opens 757 mixed history rows, skipping malformed controls while preserving 20 replies and an unsent draft', async () => {
    const badPayloads = ['\u0002CG2:msg:{"i":"0123456789abcdef","t":{}}', '\u0002CG2:invite:null', '\u0002CP1:{"avatar":null}', '\u0002CG1:{"id":"0123456789abcdef","members":[null]}'];
    const rows = [...Array.from({ length: 737 }, (_, i) => memo(badPayloads[i % badPayloads.length], i, false)),
      ...Array.from({ length: 20 }, (_, i) => memo(encodeReply({ author: 'alice', time: 1, quote: 'original' }, `busy answer ${i}`), 737 + i))];
    expect(rows).toHaveLength(757);
    calls.fetch.mockResolvedValue(rows);
    mount();
    await waitFor(() => expect(screen.getByLabelText('20 unread')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Public cheese room/ }));
    const list = await screen.findByRole('list', { name: 'Chat messages' });
    expect(within(list).getByText('busy answer 19')).toBeInTheDocument();
    const draft = screen.getByPlaceholderText('Message group');
    fireEvent.change(draft, { target: { value: 'Retain my unsent text' } });
    fireEvent.click(screen.getByRole('button', { name: 'Jump to earliest unseen reply or mention (20 remaining)' }));
    expect(screen.getByRole('button', { name: 'Jump to earliest unseen reply or mention (19 remaining)' })).toBeInTheDocument();
    expect(draft).toHaveValue('Retain my unsent text');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(calls.transact).not.toHaveBeenCalled();
  }, 20_000);
  it('keeps an unlocked room and its draft usable after an asynchronous visibility failure', async () => {
    calls.fetch.mockResolvedValue([memo(encodeReply({ author: 'alice', time: 1, quote: 'original' }, 'Incoming reply'), 0)]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Public cheese room/ }));
    const list = await screen.findByRole('list', { name: 'Chat messages' });
    const draft = screen.getByPlaceholderText('Message group');
    fireEvent.change(draft, { target: { value: 'Keep this unsent draft' } });
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ top: 100, bottom: 500, height: 400 } as DOMRect);
    const measure = vi.spyOn(within(list).getByText('Incoming reply').closest('li') as HTMLLIElement, 'getBoundingClientRect')
      .mockImplementation(() => { throw new Error('Synthetic visibility failure'); });
    fireEvent.scroll(list);
    await screen.findByRole('button', { name: 'Retry navigation' });
    expect(draft).toHaveValue('Keep this unsent draft');
    expect(within(list).getByText('Incoming reply')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Jump to earliest unseen reply or mention (1 remaining)' })).toBeInTheDocument();
    measure.mockReturnValue({ top: 200, bottom: 260, height: 60 } as DOMRect);
    fireEvent.click(screen.getByRole('button', { name: 'Retry navigation' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Jump to earliest unseen reply or mention (1 remaining)' })).not.toBeInTheDocument());
    expect(draft).toHaveValue('Keep this unsent draft');
    expect(calls.transact).not.toHaveBeenCalled();
  });
  it('opens 92 encrypted incoming replies, navigates/searches their wire keys, switches to DM and returns', async () => {
    calls.fetch.mockResolvedValue([...Array.from({ length: 92 }, (_, i) => memo(encodeReply({ author: 'alice', time: 1, quote: 'original' }, `answer ${i}`), i)), memo('Private conversation', 93, false)]);
    mount();
    await waitFor(() => expect(screen.getByLabelText('92 unread')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Public cheese room/ }));
    const list = await screen.findByRole('list', { name: 'Chat messages' });
    expect(within(list).getByText('answer 91')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Jump to earliest unseen reply or mention (92 remaining)' }));
    expect(screen.getByRole('button', { name: 'Jump to earliest unseen reply or mention (91 remaining)' })).toBeInTheDocument();
    expect(within(list).getByText('answer 0').closest('li')?.dataset.replyHighlighted).toBe('true');
    expect(screen.queryByRole('textbox', { name: 'Search this chat' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Search this chat' }));
    expect(screen.getByRole('textbox', { name: 'Search this chat' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search this chat' }), { target: { value: 'answer 91' } });
    await waitFor(() => expect(Element.prototype.scrollIntoView).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /^bob.*1 unread$/ }));
    expect(await screen.findByText('Private conversation')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Public cheese room/ }));
    expect(await screen.findByText('answer 91')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(calls.transact).not.toHaveBeenCalled();
  }, 20_000);

  it('keeps the room and composer open when one decrypted row fails to render', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    calls.fetch.mockResolvedValue([memo('Before', 0), memo('synthetic broken row', 1), memo('After', 2)]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Public cheese room/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to display this message.');
    expect(screen.getByText('Before')).toBeInTheDocument();
    expect(screen.getByText('After')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Message group')).toBeInTheDocument();
    expect(calls.transact).not.toHaveBeenCalled();
  });
  it('uses the same protected feed for a private invite group', async () => {
    const held = loadInvites('alice');
    saveInvites('alice', { [id]: { ...held[id], publicRoom: false, name: 'Private invite room' } });
    calls.fetch.mockResolvedValue([memo(encodeReply({ author: 'alice', time: 1, quote: 'original' }, 'Private group reply'), 0)]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Private invite room/ }));
    expect(await screen.findByText('Private group reply')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Jump to earliest unseen reply or mention (1 remaining)' }));
    expect(screen.queryByRole('button', { name: /Jump to earliest unseen reply/ })).not.toBeInTheDocument();
    expect(calls.transact).not.toHaveBeenCalled();
  });
  it('contains a quoted NFT failure inside the quote dialog while keeping the chat and composer usable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    calls.fetch.mockResolvedValue([memo('[nft:123]', 0), memo(encodeReply({ author: 'bob', time: 100, quote: 'NFT' }, 'Reply to NFT'), 1)]);
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Public cheese room/ }));
    await screen.findByText('Reply to NFT');
    fireEvent.click(screen.getByRole('button', { name: 'Show the message from bob this replies to' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Unable to display this message.');
    expect(screen.getByPlaceholderText('Message group')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.getByText('Reply to NFT')).toBeInTheDocument();
    expect(calls.transact).not.toHaveBeenCalled();
  });
});