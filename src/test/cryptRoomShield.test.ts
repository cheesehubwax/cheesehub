import { beforeEach, describe, expect, it } from 'vitest';
import nacl from 'tweetnacl';
import { decodeBase64 } from 'tweetnacl-util';
import {
  bytesToText, clearSessionKeys, decryptMemoBytesAny, encryptMemo, encryptShieldedMemo, generateKey, MSG_PREFIX_V2, saveKey, shieldedOnlyText, splitMessage,
  type ChainMemo, type MessagingKey,
} from '@/lib/cheeseCrypt';
import { buildCg2Actions, encodeGroupText, encodeRoomKeyControl, parseCg2, type Cg2Event, type InviteGroup } from '@/lib/cryptInviteGroups';
import { withUnmaskedKey } from '@/lib/cryptMaskedKey';
import { buildAccept, derivePairState, encodeOffer, newHandshakeId, pqcKeyPairFromSeed } from '@/lib/cryptPqcHandshake';
import { hybridNewestKey } from '@/lib/cryptPqcRegistry';
import { messageKeyFromRoot, newPqcMaterial } from '@/lib/cryptPqcState';
import { collectRoomKeys, currentRoomKeys, newRoomKeyBytes, ownedRoomKeys } from '@/lib/cryptRoomKey';
import { buildJoinRequestActions, collectListings, encodeListing, parseRoomMemo, LISTING_FEE_NULL_UNITS } from '@/lib/cryptRooms';
import { buildShieldedCg2Actions, decodePqNotices, loadQuantumRooms, mergeQuantumRooms, saveQuantumRooms, shieldedRoomKeyEvents, SHIELD_MIN_PARTS } from '@/lib/cryptRoomShield';
import { maskAndWipe } from '@/lib/cryptMaskedKey';

const OWNER = 'owner.chz', ALICE = 'alice.chz', BOB = 'bob.chz';
const ROOM = 'ab'.repeat(8);
const auth = [{ actor: 'x', permission: 'active' }];
type Transfer = { data: { from: string; to: string; memo: string; quantity: string } };
let clock = 1_000_000, txn = 0;
/** Turns built actions into the message copies a history node would return (fee legs dropped). */
const rows = (actions: unknown[], time = (clock += 1000)): ChainMemo[] => {
  const txId = (++txn).toString(16).padStart(64, '0');
  return (actions as Transfer[]).filter(a => a.data.memo.startsWith(MSG_PREFIX_V2)).map(a => ({ txId, time, from: a.data.from, to: a.data.to, memo: a.data.memo, quantity: a.data.quantity }));
};
const direct = (from: MessagingKey, to: string, theirPub: string, text: string) =>
  rows(splitMessage(text).map(part => ({ data: { from: from.account, to, memo: encryptMemo(part, theirPub, from.secretKey), quantity: '0.0001 CHEESE' } })));
const offerText = (me: MessagingKey, theirPub: string) => {
  const kp = pqcKeyPairFromSeed(me.pqc!.seed);
  kp.secretKey.fill(0);
  return encodeOffer({ hid: newHandshakeId(), initiatorPub: me.publicKey, responderPub: theirPub, pqPub: kp.publicKey });
};
const ctx = (me: MessagingKey, peer: MessagingKey) => ({ account: me.account, peer: peer.account, myPub: me.publicKey, mySecret: me.secretKey, theirPub: peer.publicKey, seed: me.pqc?.seed ?? null });
const upgraded = (account: string): MessagingKey => ({ ...generateKey(account), pqc: newPqcMaterial() });
/** Stores the sessions found in history, as the Messenger does, so the unlocked key can use them. */
const adopt = (me: MessagingKey, peer: MessagingKey, memos: ChainMemo[]): MessagingKey => {
  const state = derivePairState(decodePqNotices(memos, me, peer.account, peer.publicKey), ctx(me, peer));
  const next = { ...me, pqc: { ...me.pqc!, sessions: [...me.pqc!.sessions, ...state.sessions] } };
  saveKey(next);
  return next;
};
const roomOf = (...keys: MessagingKey[]): InviteGroup => ({ id: ROOM, name: 'Room', creator: OWNER, created: 1, publicRoom: true, members: keys.map(k => ({ account: k.account, publicKey: k.publicKey })) });
const keysOf = (g: InviteGroup) => Object.fromEntries(g.members.map(m => [m.account, m.publicKey]));
/** Room key controls as the page sees them: decrypted with the partner's roster key. */
const keyEvents = (memos: ChainMemo[], me: MessagingKey, g: InviteGroup): Cg2Event[] => memos.flatMap(m => {
  if (m.from !== me.account && m.to !== me.account) return [];
  const usedKey = keysOf(g)[m.from === me.account ? m.to : m.from];
  const bytes = usedKey ? decryptMemoBytesAny(m.memo, usedKey, me) : null;
  const control = bytes ? parseCg2(bytesToText(bytes)) : null;
  return control?.kind === 'roomkey' ? [{ key: m.txId + m.memo, txId: m.txId, time: m.time, from: m.from, to: m.to, control, usedKey }] : [];
});

/** Join request carrying a shield key, then the owner's accept: returns both sides with the link stored. */
function admit(owner: MessagingKey, member: MessagingKey) {
  const offer = splitMessage(offerText(member, owner.publicKey)).map(part => encryptMemo(part, owner.publicKey, member.secretKey));
  const request = rows(buildJoinRequestActions(member, owner.account, owner.publicKey, ROOM, auth, undefined, offer));
  const pending = derivePairState(decodePqNotices(request, owner, member.account, member.publicKey), ctx(owner, member));
  const accept = buildAccept(pending.incoming!, { account: owner.account, peer: member.account, mySecret: owner.secretKey, seed: owner.pqc!.seed });
  const linkKey = messageKeyFromRoot(maskAndWipe(accept.root));
  const answer = direct(owner, member.account, member.publicKey, accept.text);
  return { request, pending, linkKey, answer, history: [...request, ...answer] };
}

beforeEach(() => { clearSessionKeys(); localStorage.clear(); });

describe('Quantum Shield room listing', () => {
  const base = { id: ROOM, name: 'Cheese', topic: 'Talk', tags: ['wax'], publicKey: generateKey(OWNER).publicKey, members: 3 };
  it('carries the requirement and stays readable without it', () => {
    const on = parseRoomMemo(encodeListing({ ...base, quantum: true }));
    expect(on).toMatchObject({ kind: 'list', listing: { quantum: true } });
    const off = parseRoomMemo(encodeListing(base));
    expect(off?.kind === 'list' && off.listing.quantum).toBeFalsy();
    expect(encodeListing(base)).not.toContain('"q"');
  });
  it('rejects any other value for the flag and keeps it through collectListings', () => {
    expect(parseRoomMemo(encodeListing({ ...base, quantum: true }).replace('"q":1', '"q":true'))).toBeNull();
    const listed = collectListings([{ txId: 't', time: 5, from: OWNER, to: 'eosio.null', memo: encodeListing({ ...base, quantum: true }), quantity: `${(LISTING_FEE_NULL_UNITS / 10000).toFixed(4)} CHEESE` }]);
    expect(listed).toHaveLength(1);
    expect(listed[0].quantum).toBe(true);
  });
});

describe('Quantum Shield room link', () => {
  it('a join request carries the shield key and stays one uniform send to the owner', () => {
    const owner = upgraded(OWNER), alice = upgraded(ALICE);
    const { request, pending } = admit(owner, alice);
    expect(request.length).toBeGreaterThanOrEqual(SHIELD_MIN_PARTS);
    expect(new Set(request.map(m => m.to))).toEqual(new Set([OWNER]));
    expect(pending.incoming).not.toBeNull();
    expect(pending.incoming!.initiatorPub).toBe(alice.publicKey);
    expect(pending.incoming!.responderPub).toBe(owner.publicKey);
  });

  it('both sides derive the same link from history and the owner can seal with it at once', () => {
    let owner = upgraded(OWNER), alice = upgraded(ALICE);
    const { linkKey, history } = admit(owner, alice);
    owner = adopt(owner, alice, history); alice = adopt(alice, owner, history);
    const ownerKey = hybridNewestKey(alice.publicKey, owner.secretKey), aliceKey = hybridNewestKey(owner.publicKey, alice.secretKey);
    expect(ownerKey && aliceKey).toBeTruthy();
    const bytes = (k: typeof linkKey) => withUnmaskedKey(k, b => Array.from(b));
    expect(bytes(ownerKey!)).toEqual(bytes(aliceKey!));
    expect(bytes(linkKey)).toEqual(bytes(ownerKey!));
  });

  it('reads nothing but handshake notices with a self-introduced key', () => {
    const owner = upgraded(OWNER), alice = upgraded(ALICE);
    const chat = direct(alice, OWNER, owner.publicKey, 'x'.repeat(1500));
    const short = direct(alice, OWNER, owner.publicKey, offerText(alice, owner.publicKey)).slice(0, 3).map(m => ({ ...m, txId: 'f'.repeat(64) }));
    expect(decodePqNotices([...chat, ...short], owner, ALICE, alice.publicKey)).toEqual([]);
    expect(decodePqNotices(admit(owner, alice).request, owner, ALICE, generateKey(ALICE).publicKey)).toEqual([]);
    expect(decodePqNotices(admit(owner, alice).request, owner, OWNER, alice.publicKey)).toEqual([]);
  });
});

describe('shielded room key delivery', () => {
  function shieldedRoom() {
    let owner = upgraded(OWNER), alice = upgraded(ALICE);
    const { history } = admit(owner, alice);
    owner = adopt(owner, alice, history); alice = adopt(alice, owner, history);
    const room = roomOf(owner, alice);
    const payload = encodeRoomKeyControl(ROOM, 1, newRoomKeyBytes());
    const delivery = rows(buildShieldedCg2Actions(owner, [ALICE], keysOf(room), payload, auth, a => hybridNewestKey(keysOf(room)[a], owner.secretKey)));
    return { owner, alice, room, payload, delivery };
  }

  it('the member reads the key, and both sides see the copy as shielded', () => {
    const { owner, alice, room, payload, delivery } = shieldedRoom();
    expect(delivery).toHaveLength(1);
    expect(shieldedOnlyText(delivery[0].memo, owner.publicKey, alice)).toBe(payload);
    const invites = { [ROOM]: room };
    const mine = keyEvents(delivery, alice, room), sent = keyEvents(delivery, owner, room);
    const held = collectRoomKeys(mine, invites, ALICE, shieldedRoomKeyEvents(mine, delivery, alice));
    expect(held).toHaveLength(1);
    expect(held[0].shielded).toBe(true);
    expect(currentRoomKeys(held)[ROOM].shielded).toBe(true);
    const owned = ownedRoomKeys(sent, invites, OWNER, shieldedRoomKeyEvents(sent, delivery, owner));
    expect(owned[0]).toMatchObject({ epoch: 1, shielded: true });
  });

  it('cannot be opened with the classical keys of both accounts, so recording them later is not enough', () => {
    const { owner, alice, delivery } = shieldedRoom();
    const [n, c] = delivery[0].memo.slice(MSG_PREFIX_V2.length).split(':');
    const classical = withUnmaskedKey(alice.secretKey, secret => nacl.box.before(decodeBase64(owner.publicKey), secret));
    expect(nacl.box.open.after(decodeBase64(c), decodeBase64(n), classical)).toBeNull();
    expect(nacl.secretbox.open(decodeBase64(c), decodeBase64(n), classical)).toBeNull();
  });

  it('looks exactly like an ordinary message on chain', () => {
    const { owner, alice, room, payload, delivery } = shieldedRoom();
    const ordinary = rows(buildCg2Actions(owner, [ALICE], keysOf(room), payload, auth));
    expect(delivery[0].memo.length).toBe(ordinary[0].memo.length);
    expect(delivery[0].quantity).toBe(ordinary[0].quantity);
    expect(alice.publicKey).toBeTruthy();
  });

  it('never counts a copy sent under ordinary encryption, and one such copy un-shields the epoch', () => {
    const { owner, alice, room, payload, delivery } = shieldedRoom();
    const ordinary = rows(buildCg2Actions(owner, [ALICE], keysOf(room), payload, auth));
    expect(shieldedOnlyText(ordinary[0].memo, owner.publicKey, alice)).toBeNull();
    const all = [...delivery, ...ordinary], events = keyEvents(all, alice, room);
    expect(events).toHaveLength(2);
    const shielded = shieldedRoomKeyEvents(events, all, alice);
    expect(shielded.size).toBe(1);
    expect(collectRoomKeys(events, { [ROOM]: room }, ALICE, shielded)[0].shielded).toBe(false);
    expect(collectRoomKeys(events, { [ROOM]: room }, ALICE)[0].shielded).toBe(false);
  });

  it('refuses to send a copy to a member without a link instead of falling back', () => {
    const { owner, room, payload } = shieldedRoom();
    const bob = upgraded(BOB), bigger = roomOf(owner, { ...bob, account: ALICE }, bob);
    expect(() => buildShieldedCg2Actions(owner, [BOB], keysOf(bigger), payload, auth, a => hybridNewestKey(keysOf(bigger)[a], owner.secretKey))).toThrow(/no Quantum Shield link/);
    expect(() => buildShieldedCg2Actions(owner, [ALICE], keysOf(room), encodeGroupText(ROOM, 'y'.repeat(400)), auth, () => hybridNewestKey(keysOf(room)[ALICE], owner.secretKey))).toThrow(/Too long/);
  });

  it('a member without the link cannot read the copy, even with a link of their own', () => {
    const { owner, payload, delivery } = shieldedRoom();
    let bob = upgraded(BOB);
    const second = admit(owner, bob);
    saveKey({ ...owner, pqc: { ...owner.pqc!, sessions: [...owner.pqc!.sessions, ...derivePairState(decodePqNotices(second.history, owner, BOB, bob.publicKey), ctx(owner, bob)).sessions] } });
    bob = adopt(bob, owner, second.history);
    const toBob = { ...delivery[0], to: BOB };
    expect(decryptMemoBytesAny(toBob.memo, owner.publicKey, bob)).toBeNull();
    expect(shieldedOnlyText(toBob.memo, owner.publicKey, bob)).toBeNull();
    const own = encryptShieldedMemo(payload, hybridNewestKey(owner.publicKey, bob.secretKey)!);
    expect(shieldedOnlyText(own, owner.publicKey, bob)).toBe(payload);
  });
});

describe('remembered Quantum Shield rooms', () => {
  it('keeps the newest record and survives a reload', () => {
    const a = mergeQuantumRooms({}, [{ id: ROOM, on: true, at: 10 }]);
    expect(a[ROOM]).toEqual({ on: true, at: 10 });
    expect(mergeQuantumRooms(a, [{ id: ROOM, on: false, at: 5 }])).toBe(a);
    expect(mergeQuantumRooms(a, [{ id: ROOM, on: true, at: 10 }])).toBe(a);
    expect(mergeQuantumRooms(a, [{ id: ROOM, on: false, at: 11 }])[ROOM].on).toBe(false);
    expect(mergeQuantumRooms(a, [{ id: 'nope', on: true, at: 99 }])).toBe(a);
    saveQuantumRooms(OWNER, a);
    expect(loadQuantumRooms(OWNER)).toEqual(a);
    expect(loadQuantumRooms(ALICE)).toEqual({});
  });
  it('drops a damaged store instead of trusting it', () => {
    localStorage.setItem(`cheesecrypt-quantum-rooms-${OWNER}`, '{"zz":{"on":"yes"},"' + ROOM + '":{"on":true,"at":-1}}');
    expect(loadQuantumRooms(OWNER)).toEqual({});
  });
});
