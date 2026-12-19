import { describe, expect, it } from 'vitest';
import { decryptMemo, generateKey } from '@/lib/cheeseCrypt';
import { buildCg2Actions, encodeAdmin, encodeCollapse, encodeModeration, encodePin, encodeRoomPolicy, parseCg2, type Cg2Event, type InviteGroup } from '@/lib/cryptInviteGroups';
import { canPinMessage, deriveModeration } from '@/lib/cryptModeration';
import { editTarget, type EditedMessage } from '@/lib/cryptEdits';
import { deriveRoomPins, latestPins, resolvePin, loadPinHistory, savePinHistory, mergePinHistory, PIN_HISTORY_MAX } from '@/lib/cryptPins';
import { decodeRoomStream, newRoomKeyBytes, sealRoomText } from '@/lib/cryptRoomKey';

const keys = Object.fromEntries(['alice', 'bob', 'carol', 'dave'].map(a => [a, generateKey(a)]));
const id = '0123456789abcdef';
const g: InviteGroup = { id, name: 'room', created: 1, creator: 'alice', publicRoom: true, members: Object.values(keys).map(k => ({ account: k.account, publicKey: k.publicKey })) };
const row: EditedMessage = { key: 'opaque:[wire]', txId: 'original', time: 2000, text: 'Original text', from: 'bob', to: 'carol', group: null, igroup: id, parts: 1, missing: 0 };
const target = editTarget(row);
const event = (payload: string, time: number, from = 'alice'): Cg2Event => {
  const control = parseCg2(payload);
  if (!control) throw new Error('Invalid fixture');
  return { key: `${from}:${time}`, txId: `${time}`, time, from, to: 'carol', usedKey: keys[from].publicKey, control };
};
const policy = event(encodeRoomPolicy(id, true, ['alice', 'carol']), 1000);
const appoint = event(encodeAdmin(id, 'dave', true), 1500);
const pin = (on = true, at = 3000, from = 'alice') => event(encodePin(id, 'bob', target, on, row.time), at, from);
const pins = (...events: Cg2Event[]) => deriveRoomPins([policy, ...events], { [id]: g }, 'carol')[id] ?? [];

describe('encrypted room pin policy', () => {
  it('archives only ciphertext fields, separately by account and privacy mode', () => {
    localStorage.clear();
    const encrypted = { txId: 'archived', time: 2000, from: 'bob', to: 'eosio.null', quantity: '0.0001 CHEESE', memo: 'CRYPT2:encrypted', text: 'DO NOT STORE', secretKey: 'DO NOT STORE' };
    savePinHistory('carol', 'standard', [encrypted]);
    expect(loadPinHistory('carol', 'standard')).toHaveLength(1);
    expect(loadPinHistory('dave', 'standard')).toEqual([]);
    expect(loadPinHistory('carol', 'maximum')).toEqual([]);
    expect(localStorage.getItem('cheesecrypt-pin-history-standard-carol')).not.toContain('DO NOT STORE');
  });
  it('Maximum mode neither reads nor writes pin target archives', () => {
    localStorage.clear();
    savePinHistory('carol', 'maximum', [{ txId: 'a', time: 2000, from: 'bob', to: 'eosio.null', quantity: '0.0001 CHEESE', memo: 'CRYPT2:encrypted' }]);
    expect(loadPinHistory('carol', 'maximum')).toEqual([]);
    expect(localStorage.getItem('cheesecrypt-pin-history-maximum-carol')).toBeNull();
  });
  it('bounds archived rows and preserves identity when an older row falls outside the bound', () => {
    const rows = Array.from({ length: PIN_HISTORY_MAX }, (_, i) => ({ txId: `t${i}`, time: 100_000 - i, from: 'bob', to: 'eosio.null', quantity: '0.0001 CHEESE', memo: 'CRYPT2:cipher' }));
    const old = mergePinHistory('carol', [], rows);
    expect(old).toHaveLength(3000);
    expect(mergePinHistory('carol', old, [{ ...rows[0], txId: 'too-old', time: 1 }])).toBe(old);
  });
  it('rejects plaintext and unrelated direct-message archive rows', () => {
    const row = { txId: 'a', time: 2000, from: 'bob', to: 'dave', quantity: '0.0001 CHEESE', memo: 'CRYPT2:cipher' };
    expect(mergePinHistory('carol', [], [row, { ...row, to: 'carol', memo: 'Readable text' }])).toEqual([]);
  });
  it('owner can pin any message, including their own and messages older than 24 hours', () => {
    expect(pins(pin(true, 2000 + 25 * 3600_000))).toHaveLength(1);
    expect(pins(event(encodePin(id, 'alice', 'a'.repeat(64), true, 2000), 3000))).toHaveLength(1);
  });
  it('owner can pin in private invite groups without creating moderation state', () => {
    expect(deriveRoomPins([pin()], { [id]: { ...g, publicRoom: false } }, 'carol')[id]).toHaveLength(1);
    expect(deriveModeration([pin()], { [id]: g }, 'carol')[id]).toBeUndefined();
  });
  it('appointed admins can pin owner and founder messages too', () => {
    const events = [appoint, event(encodePin(id, 'alice', 'a'.repeat(64), true, 2000), 3000, 'dave'), event(encodePin(id, 'carol', 'b'.repeat(64), true, 2000), 3001, 'dave')];
    expect(pins(...events)).toHaveLength(2);
  });
  it('regular members cannot pin', () => { expect(pins(pin(true, 3000, 'bob'))).toEqual([]); });
  it('founder status alone cannot authorize pinning or unpinning', () => {
    const founderPolicy = event(encodeRoomPolicy(id, true, ['alice', 'carol', 'bob']), 1000);
    expect(canPinMessage(deriveModeration([founderPolicy], { [id]: g }, 'carol')[id], g, 'bob', 3000)).toBe(false);
    expect(deriveRoomPins([founderPolicy, pin(true, 3000, 'bob')], { [id]: g }, 'carol')[id]).toBeUndefined();
    const out = deriveRoomPins([founderPolicy, pin(), pin(false, 4000, 'bob')], { [id]: g }, 'carol')[id];
    expect(latestPins(out)[0]).toMatchObject({on:true,by:'alice'});
  });
  it('regular members cannot unpin the owner’s message', () => {
    expect(latestPins(pins(pin(), pin(false, 4000, 'bob')))[0]).toMatchObject({on:true,by:'alice'});
  });
  it('a later admin appointment cannot authorize an earlier pin', () => { expect(pins(pin(true, 1200, 'dave'), appoint)).toEqual([]); });
  it('dismissed admins cannot unpin; their earlier pin remains', () => {
    const out = pins(appoint, pin(true, 3000, 'dave'), event(encodeAdmin(id, 'dave', false), 4000), pin(false, 5000, 'dave'));
    expect(latestPins(out)[0]).toMatchObject({ on: true, by: 'dave' });
  });
  it('muted and banned admins cannot change pins', () => {
    for (const minutes of [15, undefined] as const) expect(pins(appoint, event(encodeModeration(id, 'dave', minutes), 2500), pin(true, 3000, 'dave'))).toEqual([]);
  });
  it('any authorized admin can unpin another moderator’s pin', () => { expect(latestPins(pins(appoint, pin(), pin(false, 4000, 'dave')))[0].on).toBe(false); });
  it('unpin retains history, and re-pin restores it', () => {
    const out = pins(pin(), pin(false, 4000), pin(true, 5000));
    expect(out.map(p => p.on)).toEqual([true, false, true]);
    expect(latestPins(out)).toHaveLength(1);
    expect(latestPins(out)[0].at).toBe(5000);
  });
  it('past pins remain accessible even when none is active', () => { expect(latestPins(pins(pin(), pin(false, 4000)))).toMatchObject([{ on: false, target }]); });
  it('duplicate fan-out controls never create duplicate pins', () => { expect(pins(pin(), pin(), pin(true, 4000))).toHaveLength(1); });
  it('cannot unpin a message that was never pinned or target a future message', () => {
    expect(pins(pin(false))).toEqual([]);
    expect(pins(pin(true, 1999))).toEqual([]);
  });
  it('refuses an unverified member key', () => { expect(pins({ ...pin(), usedKey: keys.bob.publicKey })).toEqual([]); });
  it('rejects malformed pin data before replay', () => {
    const raw = '\u0002CG2:pin:';
    const data = { i: id, a: 'bob', h: target, e: true, t: 2000 };
    for (const patch of [{ e: 'true' }, { t: -1 }, { t: 2.5 }, { h: 'bad' }, { a: 'BAD' }]) expect(parseCg2(raw + JSON.stringify({ ...data, ...patch }))).toBeNull();
    expect(parseCg2(encodePin(id, 'bob', target, true, 2000))).toMatchObject({ kind: 'pin', messageTime: 2000 });
  });
  it('keeps the pin linked to the original digest after edits and shows current content', () => {
    const current = { ...row, text: 'Updated text', editedAt: 4000 };
    const resolved = resolvePin(pins(pin())[0], [current], new Map([[row.key, target]]), undefined, false);
    expect(resolved.message?.text).toBe('Updated text');
    expect(resolved.snippet).toBe('Updated text');
  });
  it('never resolves a same-time message in another room or with another digest', () => {
    expect(resolvePin(pins(pin())[0], [{ ...row, igroup: 'fedcba9876543210' }], new Map([[row.key, target]]), undefined, false).message).toBeUndefined();
    expect(resolvePin(pins(pin())[0], [row], new Map([[row.key, 'b'.repeat(64)]]), undefined, false).message).toBeUndefined();
  });
  it('ambiguous or incomplete messages cannot supply the excerpt', () => {
    expect(resolvePin(pins(pin())[0], [row, { ...row, key: 'duplicate' }], new Map([[row.key, target], ['duplicate', target]]), undefined, false).message).toBeUndefined();
    expect(resolvePin(pins(pin())[0], [{ ...row, missing: 1 }], new Map([[row.key, target]]), undefined, false).message).toBeUndefined();
  });
  it('collapsed pins reveal neither original nor edited text to members', () => {
    const state = deriveModeration([policy, event(encodeCollapse(id, 'bob', target), 4000)], { [id]: g }, 'carol')[id];
    expect(resolvePin(pins(pin())[0], [row], new Map([[row.key, target]]), state, false)).toMatchObject({ hidden: true, message: undefined });
    expect(resolvePin(pins(pin())[0], [row], new Map([[row.key, target]]), state, true).message).toEqual(row);
  });
  it('muted-period traffic stays hidden from everyone after the mute ends', () => {
    const state = deriveModeration([policy, event(encodeModeration(id, 'bob', 15), 1900)], { [id]: g }, 'carol')[id];
    expect(resolvePin(pins(pin())[0], [row], new Map([[row.key, target]]), state, true).message).toBeUndefined();
    expect(canPinMessage(state, g, 'alice', 2_000_000)).toBe(true);
  });
  it('pin controls encrypt and decrypt through the existing pairwise send shape without plaintext excerpts', () => {
    const payload = encodePin(id, 'bob', target, true, row.time);
    const actions = buildCg2Actions(keys.alice, ['carol'], Object.fromEntries(Object.values(keys).map(k => [k.account, k.publicKey])), payload, []);
    const send = actions.find(a => a.data.to === 'carol');
    if (!send) throw new Error('Missing encrypted delivery');
    expect(parseCg2(decryptMemo(send.data.memo, keys.alice.publicKey, keys.carol.secretKey))).toMatchObject({ kind: 'pin', target, on: true });
    expect(JSON.stringify(actions)).not.toContain('Original text');
    expect(send.data.memo).not.toContain(target);
  });
  it('resolves a pinned shared-key eosio.null message with the same original identity', () => {
    const rk = { room: id, epoch: 1, key: newRoomKeyBytes(), since: 1000 };
    const rows = sealRoomText(rk, 'bob', 'Shared room text').map(memo => ({ memo, from: 'bob', to: 'eosio.null', time: 2000, txId: 'shared-original', quantity: '0.0001 CHEESE' }));
    const messages = decodeRoomStream(rows, [rk], { [id]: g }, 'carol');
    expect(messages).toHaveLength(1);
    const m = messages[0], digest = editTarget(m);
    const p = deriveRoomPins([event(encodePin(id, 'bob', digest, true, 2000), 3000)], { [id]: g }, 'carol')[id][0];
    expect(resolvePin(p, messages, new Map([[m.key, digest]]), undefined, false).message?.text).toBe('Shared room text');
  });
});