import { beforeEach, describe, expect, it } from 'vitest';
import nacl from 'tweetnacl';
import {
  buildSendMessageActions, encryptDirectMemo, expandRouterActions, expandSponsoredActions, fetchContractStream, generateKey, routeCryptActions, splitMessage,
  type ChainMemo,
} from '@/lib/cheeseCrypt';
import { decodeConversations } from '@/lib/cryptGroups';
import { CG2_PREFIX, parseCg2, type InviteGroup } from '@/lib/cryptInviteGroups';
import { decodeRoomStream, newRoomKeyBytes, sealRoomPart, sealRoomText, type RoomKey } from '@/lib/cryptRoomKey';
import { sponsorCryptActions } from '@/lib/cryptSponsor';
import {
  adoptStealth, DEFAULT_FOOTPRINT, isStealthChat, loadFootprint, normalizeFootprint, PAD_BUCKETS, PAD_TEXT, padCount, padMemos, padTarget,
  resolveStealthRows, saveFootprint, setChatStealth, STEALTH_TO, stealthFriends, voicePadCount,
} from '@/lib/cryptStealth';
import { buildVoiceBatches, VOICE_PARTS_PER_TX, type VoiceClip } from '@/lib/cryptVoice';

const a = generateKey('alice.wam'), b = generateKey('bob.wam'), c = generateKey('carol.wam');
const auth = [{ actor: 'alice.wam', permission: 'active' }];
const row = (from: string, memo: string, txId = 't1', time = 1000): ChainMemo => ({ txId, time, from, to: STEALTH_TO, memo, quantity: '0.0001 CHEESE' });
const webm = (n: number) => { const x = nacl.randomBytes(n); x.set([0x1a, 0x45, 0xdf, 0xa3]); return x; };
const clip = (n: number): VoiceClip => ({ bytes: webm(n), mime: 'audio/webm;codecs=opus', durationMs: 5000 });
/** Chain rows of built transactions (every message copy, whoever it is addressed to). */
const copies = (batches: unknown[][]) => batches.flatMap((actions, t) => (actions as { data: { from: string; to: string; memo: string; quantity: string } }[])
  .filter(x => x.data.memo.startsWith('CRYPT2:')).map((x, i) => ({ txId: `tx${t}`, time: 1000 + t * 1000 + i, from: x.data.from, to: x.data.to, memo: x.data.memo, quantity: x.data.quantity })));

beforeEach(() => localStorage.clear());

describe('stealth delivery settings', () => {
  it('is off until chosen, and each chat is remembered per account', () => {
    expect(isStealthChat(loadFootprint(), 'alice.wam', 'bob.wam')).toBe(false);
    saveFootprint(setChatStealth(loadFootprint(), 'alice.wam', 'bob.wam', true));
    const held = loadFootprint();
    expect(isStealthChat(held, 'alice.wam', 'bob.wam')).toBe(true);
    expect(isStealthChat(held, 'bob.wam', 'alice.wam')).toBe(false);
    expect(stealthFriends(held, 'alice.wam')).toEqual(['bob.wam']);
    expect(stealthFriends(held, 'alice')).toEqual([]);
  });
  it('a friend writing in stealth switches my side on, but never overrides my own choice', () => {
    const off = setChatStealth(DEFAULT_FOOTPRINT, 'bob.wam', 'alice.wam', false);
    expect(adoptStealth(off, 'bob.wam', ['alice.wam'])).toBe(off);
    const next = adoptStealth(off, 'bob.wam', ['alice.wam', 'carol.wam']);
    expect(isStealthChat(next, 'bob.wam', 'alice.wam')).toBe(false);
    expect(isStealthChat(next, 'bob.wam', 'carol.wam')).toBe(true);
    expect(adoptStealth(next, 'bob.wam', ['carol.wam'])).toBe(next);
  });
  it('drops malformed saved values', () => {
    expect(normalizeFootprint({ stealth: { 'alice.wam|bob.wam': 'on', 'BAD|x': 'on', 'a|b': 'maybe' }, pad: 'yes' })).toEqual({ stealth: { 'alice.wam|bob.wam': 'on' }, pad: false });
    expect(normalizeFootprint(null)).toEqual({ stealth: {}, pad: false });
  });
});

describe('size padding', () => {
  it('rounds a text up to 1, 2, 4, 8, 16 or 20 parts and leaves one part alone', () => {
    expect([...PAD_BUCKETS]).toEqual([1, 2, 4, 8, 16, 20]);
    expect([1, 2, 3, 4, 5, 8, 9, 16, 17, 20].map(padTarget)).toEqual([1, 2, 4, 4, 8, 8, 16, 16, 20, 20]);
    expect([1, 3, 5, 9, 17, 20].map(padCount)).toEqual([0, 1, 3, 7, 3, 0]);
    expect(padTarget(25)).toBe(25);
    expect(padTarget(0)).toBe(0);
  });
  it('fills a voice note\'s last transaction', () => {
    expect(voicePadCount(12, 30)).toBe(18);
    expect(voicePadCount(30, 30)).toBe(0);
    expect(voicePadCount(31, 30)).toBe(29);
    expect(voicePadCount(0, 30)).toBe(0);
  });
  it('a filler part is an unknown CG2 control that every decoder drops', () => {
    expect(PAD_TEXT.startsWith(CG2_PREFIX)).toBe(true);
    expect(parseCg2(PAD_TEXT)).toBeNull();
    const seal = (t: string) => encryptDirectMemo(t, b.publicKey, a.secretKey);
    const memos = [...splitMessage('hello bob').map(seal), ...padMemos(3, seal)];
    expect(new Set(memos.map(m => m.length)).size).toBe(1);
    const rows = memos.map((m, i) => ({ txId: 't1', time: 1000 + i, from: 'alice.wam', to: 'bob.wam', memo: m, quantity: '0.0001 CHEESE' }));
    const seen = decodeConversations(rows, b, { 'alice.wam': a.publicKey });
    expect(seen.map(m => m.text)).toEqual(['hello bob']);
  });
  it('shared-key room readers drop filler parts too', () => {
    const room: InviteGroup = { id: 'a'.repeat(16), name: 'Room', creator: 'owner', created: 1, publicRoom: true,
      members: [{ account: 'owner', publicKey: c.publicKey }, { account: 'alice.wam', publicKey: a.publicKey }, { account: 'bob.wam', publicKey: b.publicKey }] };
    const rk: RoomKey = { room: room.id, epoch: 1, key: newRoomKeyBytes(), since: 100 };
    const memos = [...sealRoomText(rk, 'bob.wam', 'hello room'), ...padMemos(1, t => sealRoomPart(rk, 'bob.wam', t))];
    const seen = decodeRoomStream(memos.map((m, i) => row('bob.wam', m, 't1', 200 + i)), [rk], { [room.id]: room }, 'alice.wam');
    expect(seen.map(m => m.text)).toEqual(['hello room']);
  });
  it('padded sends keep the exact router shape, so they still route and can be sponsored', () => {
    const seal = (t: string) => encryptDirectMemo(t, b.publicKey, a.secretKey);
    const text = 'x'.repeat(300);
    const real = splitMessage(text).map(seal);
    expect(real).toHaveLength(3);
    const memos = [...real, ...padMemos(padCount(real.length), seal)];
    const routed = routeCryptActions(buildSendMessageActions('alice.wam', STEALTH_TO, memos, auth), { payfee: true }) as { name: string; data: Record<string, unknown> }[];
    expect(routed.map(x => x.name)).toEqual(['transfer', 'sendmsg']);
    expect(routed[0].data.quantity).toBe('0.0404 CHEESE');
    expect(routed[1].data.parts).toBe(4);
    const free = sponsorCryptActions(routed, 400) as { name: string }[];
    expect(free.map(x => x.name)).toEqual(['sendfree']);
    expect(sponsorCryptActions(routed, 399)).toBe(routed);
  });
});

describe('stealth private chats', () => {
  const seal = (t: string) => encryptDirectMemo(t, b.publicKey, a.secretKey);
  const sent = splitMessage('meet at nine').map(seal).map((m, i) => row('alice.wam', m, 't1', 1000 + i));

  it('the friend finds a copy addressed to eosio.null and reads it as a private message', () => {
    const found = resolveStealthRows(sent, b, { 'alice.wam': a.publicKey });
    expect(found.incoming).toEqual(['alice.wam']);
    expect(found.rows).toEqual([{ ...sent[0], to: 'bob.wam' }]);
    const seen = decodeConversations(found.rows, b, { 'alice.wam': a.publicKey });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ from: 'alice.wam', to: 'bob.wam', text: 'meet at nine' });
  });
  it('the sender sees their own copy in the right chat', () => {
    const found = resolveStealthRows(sent, a, { 'carol.wam': c.publicKey, 'bob.wam': b.publicKey });
    expect(found.incoming).toEqual([]);
    expect(found.rows).toEqual([{ ...sent[0], to: 'bob.wam' }]);
    expect(decodeConversations(found.rows, a, { 'bob.wam': b.publicKey })[0]).toMatchObject({ from: 'alice.wam', to: 'bob.wam', text: 'meet at nine' });
  });
  it('nobody else can tell whose chat it is', () => {
    expect(resolveStealthRows(sent, c, { 'alice.wam': a.publicKey, 'bob.wam': b.publicKey })).toEqual({ rows: [], incoming: [], notices: [] });
  });
  it('a copy counts only from the account that signed it, and only from a friend', () => {
    // Carol replays Alice's ciphertext under her own account: it does not open with Carol's key.
    const replay = sent.map(r => ({ ...r, from: 'carol.wam', txId: 't2' }));
    expect(resolveStealthRows(replay, b, { 'alice.wam': a.publicKey, 'carol.wam': c.publicKey }).rows).toEqual([]);
    // A stranger (no saved key) is never tried.
    expect(resolveStealthRows(sent, b, { 'carol.wam': c.publicKey }).rows).toEqual([]);
  });
  it('ignores shared-key room copies, direct rows and other memo formats', () => {
    const rk: RoomKey = { room: 'a'.repeat(16), epoch: 1, key: newRoomKeyBytes(), since: 100 };
    const roomCopy = row('alice.wam', sealRoomText(rk, 'alice.wam', 'room text')[0], 't3');
    const direct = { ...sent[0], to: 'bob.wam', txId: 't4' };
    const legacy = row('alice.wam', 'CRYPT1:abc:def', 't5');
    expect(resolveStealthRows([roomCopy, direct, legacy], b, { 'alice.wam': a.publicKey }).rows).toEqual([]);
  });
  it('still opens a copy sealed with the friend\'s earlier key', () => {
    const old = generateKey('alice.wam');
    const memo = encryptDirectMemo('before the key change', b.publicKey, old.secretKey);
    const found = resolveStealthRows([row('alice.wam', memo)], b, { 'alice.wam': a.publicKey }, { 'alice.wam': [old.publicKey] });
    expect(found.rows).toHaveLength(1);
  });
  it('remembers each outcome in the supplied cache', () => {
    const cache = new Map<string, string>();
    resolveStealthRows(sent, b, { 'alice.wam': a.publicKey }, {}, cache);
    expect([...cache.values()]).toEqual(['alice.wam']);
    // With the answer cached, the row resolves without the key that opened it.
    expect(resolveStealthRows(sent, b, { 'alice.wam': c.publicKey }, {}, cache).rows).toHaveLength(1);
    expect(resolveStealthRows(sent, b, { 'alice.wam': c.publicKey }).rows).toEqual([]);
  });
  it('travels through the router and the free path with eosio.null as the only recipient', () => {
    const memos = splitMessage('routed hello').map(seal);
    const routed = routeCryptActions(buildSendMessageActions('alice.wam', STEALTH_TO, memos, auth), { payfee: true }) as { account: string; name: string; authorization: unknown; data: Record<string, unknown> }[];
    expect(routed.map(x => x.name)).toEqual(['transfer', 'sendmsg']);
    expect(JSON.stringify(routed)).not.toContain('bob.wam');
    const paid = expandRouterActions('tx9', 5000, [{ act: routed[1] }]);
    const free = expandSponsoredActions((sponsorCryptActions(routed, 100) as typeof routed).map(act => ({ trx_id: 'tx9', '@timestamp': '2026-12-12T00:00:00.000', act })));
    for (const rows of [paid, free]) {
      expect(rows.map(r => r.to)).toEqual([STEALTH_TO]);
      const found = resolveStealthRows(rows, b, { 'alice.wam': a.publicKey });
      expect(decodeConversations(found.rows, b, { 'alice.wam': a.publicKey }).map(m => m.text)).toEqual(['routed hello']);
    }
  });
  it('the live stream read returns eosio.null copies without naming the account', async () => {
    const memo = seal('live');
    const action = { trx_id: 'tx7', '@timestamp': '2026-12-12T00:00:00.000', act: { account: 'crypt.cheese', name: 'sendfree', authorization: auth, data: { sender: 'alice.wam', parts: 1, copies: [{ to: STEALTH_TO, memo }] } } };
    const queries: string[] = [];
    const result = await fetchContractStream('bob.wam', 1, async q => { queries.push(q); return [action]; });
    expect(result.rows).toEqual([]);
    expect(result.nulls?.map(r => [r.from, r.to, r.memo])).toEqual([['alice.wam', STEALTH_TO, memo]]);
    expect(queries.join()).not.toContain('bob.wam');
    expect(resolveStealthRows(result.nulls ?? [], b, { 'alice.wam': a.publicKey }).incoming).toEqual(['alice.wam']);
  });
});

describe('stealth and padded voice notes', () => {
  it('addresses every copy to eosio.null and the friend still plays the note', () => {
    const note = clip(2000);
    const batches = buildVoiceBatches(a, ['bob.wam'], null, note, { 'bob.wam': b.publicKey }, auth, undefined, undefined, { deliverTo: STEALTH_TO });
    const rows = copies(batches);
    expect(rows.length).toBeGreaterThan(1);
    expect(new Set(rows.map(r => r.to))).toEqual(new Set([STEALTH_TO]));
    expect(JSON.stringify(batches)).not.toContain('bob.wam');
    const found = resolveStealthRows(rows, b, { 'alice.wam': a.publicKey });
    const seen = decodeConversations(found.rows, b, { 'alice.wam': a.publicKey }, 10_000);
    expect(seen).toHaveLength(1);
    expect(seen[0].voice?.status).toBe('ready');
    expect(seen[0].voice?.audio).toEqual(note.bytes);
  });
  it('padding fills the last transaction, charges each filler part and leaves the note intact', () => {
    const note = clip(2000);
    const plain = copies(buildVoiceBatches(a, ['bob.wam'], null, note, { 'bob.wam': b.publicKey }, auth)).length;
    expect(plain).toBeLessThan(VOICE_PARTS_PER_TX);
    const batches = buildVoiceBatches(a, ['bob.wam'], null, note, { 'bob.wam': b.publicKey }, auth, undefined, undefined, { pad: true });
    expect(batches).toHaveLength(1);
    const rows = copies(batches);
    expect(rows).toHaveLength(VOICE_PARTS_PER_TX);
    const routed = routeCryptActions(batches[0], { payfee: true }) as { name: string; data: Record<string, unknown> }[];
    expect(routed.map(x => x.name)).toEqual(['transfer', 'sendmsg']);
    expect(routed[0].data.quantity).toBe('0.3030 CHEESE');
    const seen = decodeConversations(rows, b, { 'alice.wam': a.publicKey }, 10_000);
    expect(seen).toHaveLength(1);
    expect(seen[0].voice?.audio).toEqual(note.bytes);
  });
  it('a note that already fills its transactions gets no filler', () => {
    const batches = buildVoiceBatches(a, ['bob.wam'], null, clip(2000), { 'bob.wam': b.publicKey }, auth);
    const parts = copies(batches).length;
    const exact = buildVoiceBatches(a, ['bob.wam'], null, clip(2000), { 'bob.wam': b.publicKey }, auth, undefined, undefined, { pad: false });
    expect(copies(exact)).toHaveLength(parts);
  });
  it('refuses stealth delivery for group voice notes', () => {
    const keys = { 'bob.wam': b.publicKey, 'carol.wam': c.publicKey };
    expect(() => buildVoiceBatches(a, ['bob.wam', 'carol.wam'], { id: 'g1', members: ['alice.wam', 'bob.wam', 'carol.wam'] }, clip(500), keys, auth, undefined, undefined, { deliverTo: STEALTH_TO }))
      .toThrow('Stealth delivery is only for a private chat.');
  });
});
