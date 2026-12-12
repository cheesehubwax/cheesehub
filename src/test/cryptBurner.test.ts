import { beforeEach, describe, expect, it } from 'vitest';
import { decryptMemo, encryptMemo, generateKey, partCount, type ChainMemo, type MessagingKey } from '@/lib/cheeseCrypt';
import { burnerThreadEntries, decodeConversations, isDirectMessage } from '@/lib/cryptGroups';
import { applyEdits, editTarget, encodeEdit } from '@/lib/cryptEdits';
import { resolveStealthRows, STEALTH_TO } from '@/lib/cryptStealth';
import { wipeAllMaskedKeys } from '@/lib/cryptMaskedKey';
import {
  BURNER_MAX_SESSION_MS, BURNER_REQUEST_TTL_MS, burnerStatus, deriveBurnerSession, deriveBurnerView, encodeBurnerAccept, encodeBurnerEnd,
  encodeBurnerRequest, burnerCandidates, newBurnerKeyPair, openBurnerMemo, parseBurnerNotice, readBurnerTraffic, sameTag, sealBurnerMemo, type BurnerEntry, type BurnerPeer,
} from '@/lib/cryptBurner';
import { beginBurnerRequest, burnerPeers, burnerPending, burnerSession, clearBurner, dropBurnerSession, establishBurnerSession } from '@/lib/cryptBurnerState';

const SID = 'a1b2c3d4e5f60718', SID2 = 'ffffffffffffffff';
let alice: MessagingKey, bob: MessagingKey;
beforeEach(() => { clearBurner(); alice = generateKey('alice'); bob = generateKey('bob'); });

/** Both ends of one handshake, as each side would compute it. */
function handshake(sid = SID) {
  const a = newBurnerKeyPair(), b = newBurnerKeyPair();
  const parties = { sid, initiator: { account: 'alice', publicKey: alice.publicKey, ephPub: a.publicKey }, responder: { account: 'bob', publicKey: bob.publicKey, ephPub: b.publicKey } };
  const mine = deriveBurnerSession({ ...parties, iAmInitiator: true, myEphSecret: a.secret, mySecret: alice.secretKey });
  const theirs = deriveBurnerSession({ ...parties, iAmInitiator: false, myEphSecret: b.secret, mySecret: bob.secretKey });
  return { a, b, parties, mine, theirs };
}
const row = (from: string, time: number, text: string, txId = String(time)): BurnerEntry => ({ from, to: from === 'alice' ? 'bob' : 'alice', time, txId, text, missing: 0 });
const pub = () => newBurnerKeyPair().publicKey;

describe('burner notices', () => {
  it('round-trip, fit one message part each and reject malformed text', () => {
    const { b, theirs } = handshake();
    const request = encodeBurnerRequest(SID, b.publicKey), accept = encodeBurnerAccept(SID, b.publicKey, theirs.tag), end = encodeBurnerEnd(SID);
    expect([request, accept, end].map(partCount)).toEqual([1, 1, 1]);
    expect(parseBurnerNotice(request)).toEqual({ kind: 'request', sid: SID, ephPub: b.publicKey });
    expect(parseBurnerNotice(accept)).toMatchObject({ kind: 'accept', sid: SID, ephPub: b.publicKey });
    expect(parseBurnerNotice(end)).toEqual({ kind: 'end', sid: SID });
    for (const bad of [`${request}:x`, request.replace(SID, 'XYZ'), `${end}:1`, accept.slice(0, -4), 'hello', null])
      expect(parseBurnerNotice(bad)).toBeNull();
  });
});

describe('burner session key', () => {
  it('is the same on both sides and differs when any bound value differs', () => {
    const { a, parties, mine, theirs } = handshake();
    const text = (b: Uint8Array | null) => b && new TextDecoder().decode(b);
    expect(text(openBurnerMemo(sealBurnerMemo('to bob', mine.ratchet), theirs.ratchet))).toBe('to bob');
    expect(text(openBurnerMemo(sealBurnerMemo('to alice', theirs.ratchet), mine.ratchet))).toBe('to alice');
    expect(sameTag(mine.tag, theirs.tag)).toBe(true);
    const mallory = generateKey('mallory');
    const other = deriveBurnerSession({ ...parties, initiator: { ...parties.initiator, publicKey: mallory.publicKey }, iAmInitiator: true, myEphSecret: a.secret, mySecret: alice.secretKey });
    expect(sameTag(other.tag, theirs.tag)).toBe(false);
    const renamed = deriveBurnerSession({ ...parties, sid: SID2, iAmInitiator: true, myEphSecret: a.secret, mySecret: alice.secretKey });
    expect(sameTag(renamed.tag, theirs.tag)).toBe(false);
    expect(openBurnerMemo(sealBurnerMemo('other session', renamed.ratchet), theirs.ratchet)).toBeNull();
  });

  it('refuses a degenerate one-time key and a handshake with oneself', () => {
    const { a, parties } = handshake();
    const zero = { ...parties, responder: { ...parties.responder, ephPub: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } };
    expect(() => deriveBurnerSession({ ...zero, iAmInitiator: true, myEphSecret: a.secret, mySecret: alice.secretKey })).toThrow();
    expect(() => deriveBurnerSession({ ...parties, responder: { ...parties.responder, account: 'alice' }, iAmInitiator: true, myEphSecret: a.secret, mySecret: alice.secretKey })).toThrow();
  });

  it('seals text in the ordinary memo size that only the session opens', () => {
    const { mine, theirs } = handshake();
    const memo = sealBurnerMemo('burn after reading', mine.ratchet);
    expect(memo.length).toBe(encryptMemo('burn after reading', bob.publicKey, alice.secretKey).length);
    expect(new TextDecoder().decode(openBurnerMemo(memo, theirs.ratchet)!)).toBe('burn after reading');
    // The long-term keys alone open nothing.
    expect(decryptMemo(memo, alice.publicKey, bob.secretKey)).toBeNull();
    expect(decryptMemo(memo, bob.publicKey, alice.secretKey)).toBeNull();
    theirs.ratchet.wipe();
    expect(openBurnerMemo(memo, theirs.ratchet)).toBeNull();
    expect(() => sealBurnerMemo('late', theirs.ratchet)).toThrow('ended');
  });
});

describe('burner history view', () => {
  const t0 = 1_800_000_000_000;
  it('counts an accept only from the other person, in time, and bounds the open span', () => {
    const tag = new Uint8Array(16);
    const view = deriveBurnerView([
      row('alice', t0, encodeBurnerRequest(SID, pub())),
      row('alice', t0 + 1000, encodeBurnerAccept(SID, pub(), tag)), // the requester cannot accept their own request
      row('bob', t0 + 2000, encodeBurnerAccept(SID, pub(), tag)),
      row('bob', t0 + 3000, encodeBurnerAccept(SID, pub(), tag)), // a second accept is ignored
      row('alice', t0 + 60_000, encodeBurnerEnd(SID)),
      row('bob', t0 + 70_000, encodeBurnerRequest(SID2, pub())),
      row('alice', t0 + 70_000 + BURNER_REQUEST_TTL_MS + 1, encodeBurnerAccept(SID2, pub(), tag)), // too late
    ], 'alice', 'bob');
    expect(view.handshakes.map(h => [h.sid, h.accept?.time, h.end?.time])).toEqual([[SID, t0 + 2000, t0 + 60_000], [SID2, undefined, undefined]]);
  });

  it('lets an end before the accept cancel the request', () => {
    const tag = new Uint8Array(16);
    const cancelled = deriveBurnerView([row('alice', t0, encodeBurnerRequest(SID, pub())), row('alice', t0 + 500, encodeBurnerEnd(SID)), row('bob', t0 + 1000, encodeBurnerAccept(SID, pub(), tag))], 'alice', 'bob');
    expect(cancelled.handshakes.map(h => [h.sid, !!h.accept, h.end?.time])).toEqual([[SID, false, t0 + 500]]);
    expect(burnerStatus(cancelled, { account: 'bob', peer: 'alice', now: t0 + 2000, held: null, pending: null }).incoming).toBeNull();
  });

  it('offers a fresh request, then reports a session this tab does not hold as lost until it is ended or expires', () => {
    const tag = new Uint8Array(16);
    const asked = deriveBurnerView([row('bob', t0, encodeBurnerRequest(SID, pub()))], 'alice', 'bob');
    const base = { account: 'alice', peer: 'bob', held: null, pending: null };
    expect(burnerStatus(asked, { ...base, now: t0 + 60_000 }).incoming?.sid).toBe(SID);
    expect(burnerStatus(asked, { ...base, now: t0 + BURNER_REQUEST_TTL_MS }).incoming).toBeNull();
    expect(burnerStatus(asked, { ...base, now: t0 + 60_000, ignored: new Set([SID]) }).incoming).toBeNull();
    const rows = [row('bob', t0, encodeBurnerRequest(SID, pub())), row('alice', t0 + 1000, encodeBurnerAccept(SID, pub(), tag))];
    const accepted = deriveBurnerView(rows, 'alice', 'bob');
    expect(burnerStatus(accepted, { ...base, now: t0 + 5000 }).state).toEqual({ phase: 'lost', sid: SID });
    expect(burnerStatus(accepted, { ...base, now: t0 + 5000, held: { sid: SID, request: { time: t0, txId: String(t0) }, startedAt: t0 + 900 } }).state)
      .toEqual({ phase: 'active', sid: SID, expiresAt: t0 + 1000 + BURNER_MAX_SESSION_MS });
    expect(burnerStatus(accepted, { ...base, now: t0 + 1000 + BURNER_MAX_SESSION_MS }).state).toEqual({ phase: 'none' });
    const ended = deriveBurnerView([...rows, row('bob', t0 + 9000, encodeBurnerEnd(SID))], 'alice', 'bob');
    expect(burnerStatus(ended, { ...base, now: t0 + 10_000, held: { sid: SID, request: { time: t0, txId: String(t0) }, startedAt: t0 + 900 } }).state).toEqual({ phase: 'none' });
  });
});

describe('ephemeral threads', () => {
  const T = 1_800_000_000_000;
  let n = 0;
  const memoRow = (memo: string, from: string, to: string, time = T + ++n): ChainMemo => ({ txId: (++n).toString(16).padStart(64, '0'), time, from, to, memo, quantity: '0.0001 CHEESE' });
  const peer = (account: string, publicKey: string, session: BurnerPeer['session'], notices = false): BurnerPeer => ({ account, publicKey, session, notices });

  it('never shows session text in the ordinary chat, with or without the session key', () => {
    const { mine, theirs, parties } = handshake();
    establishBurnerSession('bob', 'alice', { sid: parties.sid, ratchet: theirs.ratchet, request: { time: 1, txId: 'a' }, startedAt: 2, peerPub: alice.publicKey });
    const copy = memoRow(sealBurnerMemo('burn after reading', mine.ratchet), 'alice', STEALTH_TO);
    const ordinary = memoRow(encryptMemo('ordinary', bob.publicKey, alice.secretKey), 'alice', 'bob');
    // Stealth resolution and the ordinary decoder know nothing of the session key.
    const stealth = resolveStealthRows([copy], bob, { alice: alice.publicKey });
    expect(stealth).toEqual({ rows: [], incoming: [], notices: [] });
    const chat = decodeConversations([ordinary, ...stealth.rows], bob, { alice: alice.publicKey });
    expect(chat.map(e => [e.text, e.burner ?? false])).toEqual([['ordinary', false]]);
    // The thread is built only from eosio.null copies opened with the held session key.
    const traffic = readBurnerTraffic([copy, ordinary], bob, [peer('alice', alice.publicKey, theirs.ratchet)]);
    const thread = burnerThreadEntries(traffic.parts);
    expect(thread.map(e => [e.text, e.from, e.to, e.burner])).toEqual([['burn after reading', 'alice', 'bob', true]]);
    expect(isDirectMessage(thread[0], 'bob', 'alice')).toBe(false);
    expect(isDirectMessage(chat[0], 'bob', 'alice')).toBe(true);
  });

  it('reads session text only from eosio.null copies, matches my own copy to its peer and drops voice, filler and room-shaped text', () => {
    const { mine, theirs } = handshake();
    const other = generateKey('carol');
    const direct = memoRow(sealBurnerMemo('addressed to bob', mine.ratchet), 'alice', 'bob');
    const own = memoRow(sealBurnerMemo('my reply', theirs.ratchet), 'bob', STEALTH_TO);
    const filler = memoRow(sealBurnerMemo('\u0002CG2:pad:{}', mine.ratchet), 'alice', STEALTH_TO);
    const unrelated = memoRow(sealBurnerMemo('someone else', mine.ratchet), 'carol', STEALTH_TO);
    const peers = [peer('carol', other.publicKey, null), peer('alice', alice.publicKey, theirs.ratchet)];
    const traffic = readBurnerTraffic([direct, own, filler, unrelated], bob, peers);
    expect(burnerThreadEntries(traffic.parts).map(e => [e.text, e.from, e.to])).toEqual([['my reply', 'bob', 'alice']]);
    expect(traffic.notices).toEqual([]);
  });

  it('reads nothing once the session key is dropped or the tab is locked', () => {
    const { mine, theirs, parties } = handshake();
    establishBurnerSession('bob', 'alice', { sid: parties.sid, ratchet: theirs.ratchet, request: { time: 1, txId: 'a' }, startedAt: 2, peerPub: alice.publicKey });
    const copy = memoRow(sealBurnerMemo('gone soon', mine.ratchet), 'alice', STEALTH_TO);
    const read = () => readBurnerTraffic([copy], bob, [peer('alice', alice.publicKey, burnerSession('bob', 'alice')?.ratchet ?? null)]).parts.length;
    expect(read()).toBe(1);
    expect(burnerPeers('bob')).toEqual(['alice']);
    expect(dropBurnerSession('bob', 'alice')).toBe(parties.sid);
    expect(theirs.ratchet.wiped).toBe(true);
    expect(read()).toBe(0);
    expect(burnerPeers('bob')).toEqual([]);

    const again = handshake(SID2);
    establishBurnerSession('bob', 'alice', { sid: SID2, ratchet: again.theirs.ratchet, request: { time: 3, txId: 'b' }, startedAt: 4, peerPub: alice.publicKey });
    const pending = beginBurnerRequest('bob', 'carol', pub());
    expect(burnerPeers('bob')).toEqual(['alice', 'carol']);
    const memo = sealBurnerMemo('second', again.mine.ratchet);
    expect(openBurnerMemo(memo, again.theirs.ratchet)).not.toBeNull();
    wipeAllMaskedKeys(); // what every lock does
    expect(burnerSession('bob', 'alice')).toBeNull();
    expect(burnerPending('bob', 'carol')).toBeNull();
    expect(pending.secret.wiped).toBe(true);
    expect(burnerPeers('bob')).toEqual([]);
    expect(openBurnerMemo(memo, again.theirs.ratchet)).toBeNull();
    // Later tests need working long-term keys again.
    alice = generateKey('alice'); bob = generateKey('bob');
  });

  it('keeps showing messages on a later read with nothing cached, although their one-use keys are gone', () => {
    const { mine, theirs } = handshake();
    const rows = [memoRow(sealBurnerMemo('first', mine.ratchet), 'alice', STEALTH_TO), memoRow(sealBurnerMemo('mine', theirs.ratchet), 'bob', STEALTH_TO), memoRow(sealBurnerMemo('second', mine.ratchet), 'alice', STEALTH_TO)];
    const read = (list: ChainMemo[]) => burnerThreadEntries(readBurnerTraffic(list, bob, [peer('alice', alice.publicKey, theirs.ratchet)]).parts).map(e => [e.from, e.text]);
    // Newest first, as a history page arrives.
    expect(read([...rows].reverse()).sort()).toEqual([['alice', 'first'], ['alice', 'second'], ['bob', 'mine']]);
    expect(read(rows).sort()).toEqual([['alice', 'first'], ['alice', 'second'], ['bob', 'mine']]);
    // The same memo sent again from another account is not this chat's text.
    expect(read([{ ...rows[0], from: 'carol' }, { ...rows[1], from: 'alice' }])).toEqual([]);
  });

  it('picks a friend\u2019s eosio.null notice out as a notice: no chat row and no switch to stealth', () => {
    const request = encodeBurnerRequest(SID, pub());
    const copy = memoRow(encryptMemo(request, bob.publicKey, alice.secretKey), 'alice', STEALTH_TO);
    const mineToo = memoRow(encryptMemo(encodeBurnerEnd(SID), alice.publicKey, bob.secretKey), 'bob', STEALTH_TO);
    const chat = memoRow(encryptMemo('stealth hello', bob.publicKey, alice.secretKey), 'alice', STEALTH_TO);
    const found = resolveStealthRows([copy, mineToo, chat], bob, { alice: alice.publicKey });
    expect(found.rows).toEqual([{ ...chat, to: 'bob' }]);
    expect(found.incoming).toEqual(['alice']);
    expect(found.notices.map(x => [x.from, x.to, x.text, x.usedKey])).toEqual([['alice', 'bob', request, alice.publicKey], ['bob', 'alice', encodeBurnerEnd(SID), alice.publicKey]]);
    expect(resolveStealthRows([copy], bob, { alice: alice.publicKey }).incoming).toEqual([]);
  });

  it('reads a proposal from an account that is not a friend only when its published key is passed in', () => {
    const request = encodeBurnerRequest(SID, pub());
    const direct = memoRow(encryptMemo(request, bob.publicKey, alice.secretKey), 'alice', 'bob');
    const viaNull = memoRow(encryptMemo(request, bob.publicKey, alice.secretKey), 'alice', STEALTH_TO);
    const chatter = memoRow(encryptMemo('just a message', bob.publicKey, alice.secretKey), 'alice', 'bob');
    // Friends only (the default): nothing from a stranger is even tried.
    expect(readBurnerTraffic([direct, viaNull, chatter], bob, [])).toEqual({ notices: [], parts: [] });
    // Allowed: the directly addressed proposal is read; a stranger's eosio.null copy still is not, and ordinary text never is.
    const allowed = readBurnerTraffic([direct, viaNull, chatter], bob, [], { alice: alice.publicKey });
    expect(allowed.notices.map(x => [x.from, x.to, x.text, x.usedKey])).toEqual([['alice', 'bob', request, alice.publicKey]]);
    // A wrong published key opens nothing.
    expect(readBurnerTraffic([direct], bob, [], { alice: generateKey('alice').publicKey }).notices).toEqual([]);
  });

  it('reads a non-friend peer\u2019s notices in both directions once this tab holds something with them', () => {
    const { theirs } = handshake();
    const myRequest = memoRow(encryptMemo(encodeBurnerRequest(SID, pub()), alice.publicKey, bob.secretKey), 'bob', 'alice');
    const accept = memoRow(encryptMemo(encodeBurnerAccept(SID, pub(), new Uint8Array(16)), bob.publicKey, alice.secretKey), 'alice', STEALTH_TO);
    const myEnd = memoRow(encryptMemo(encodeBurnerEnd(SID), alice.publicKey, bob.secretKey), 'bob', STEALTH_TO);
    const rows = [myRequest, accept, myEnd];
    const kinds = (peers: BurnerPeer[]) => readBurnerTraffic(rows, bob, peers).notices.map(x => [x.from, x.to, parseBurnerNotice(x.text)?.kind]);
    expect(kinds([peer('alice', alice.publicKey, theirs.ratchet, true)])).toEqual([['bob', 'alice', 'request'], ['alice', 'bob', 'accept'], ['bob', 'alice', 'end']]);
    // A friend's notices are read with their chat instead, so they are not read twice.
    expect(kinds([peer('alice', alice.publicKey, theirs.ratchet, false)])).toEqual([]);
  });

  it('looks up published keys only for recent senders that are neither friends nor blocked', () => {
    const now = T + BURNER_REQUEST_TTL_MS;
    const rows = [memoRow('CRYPT2:x:y', 'old', 'bob', T - 1), memoRow('CRYPT2:x:y', 'carol', 'bob', T + 5000), memoRow('CRYPT2:x:y', 'dave', 'bob', T + 9000),
      memoRow('CRYPT2:x:y', 'friend', 'bob', T + 9000), memoRow('CRYPT2:x:y', 'blocked', 'bob', T + 9000), memoRow('CRYPT2:x:y', 'bob', 'erin', T + 9000), memoRow('CRYPT2:x:y', 'frank', STEALTH_TO, T + 9000)];
    expect(burnerCandidates(rows, 'bob', new Set(['friend', 'blocked']), now)).toEqual(['dave', 'carol']);
  });

  it('keeps an ephemeral edit inside its thread even when it names an ordinary message', () => {
    const ordinary = decodeConversations([memoRow(encryptMemo('ordinary', bob.publicKey, alice.secretKey), 'alice', 'bob', Date.now() - 5000)], bob, { alice: alice.publicKey })[0];
    const { mine, theirs } = handshake();
    const edit = memoRow(sealBurnerMemo(encodeEdit(editTarget(ordinary), 'rewritten from the thread'), mine.ratchet), 'alice', STEALTH_TO, Date.now() - 1000);
    const thread = burnerThreadEntries(readBurnerTraffic([edit], bob, [peer('alice', alice.publicKey, theirs.ratchet)]).parts);
    expect(thread).toHaveLength(1);
    const result = applyEdits([ordinary, ...thread]);
    expect(result.messages.map(m => m.text)).toEqual(['ordinary']);
    expect(result.log).toEqual([]);
  });
});

describe('burner keys held by the tab', () => {
  it('keeps the session whose request is later on chain, whichever order the two arrive in', () => {
    const one = handshake(SID), two = handshake(SID2);
    const early = { time: 100, txId: 'a' }, late = { time: 100, txId: 'b' };
    const s = (sid: string, ratchet: typeof one.mine.ratchet, request: typeof early) => ({ sid, ratchet, request, startedAt: 1, peerPub: 'k' });
    expect(establishBurnerSession('alice', 'bob', s(SID, one.mine.ratchet, early))).toBe(true);
    expect(establishBurnerSession('alice', 'bob', s(SID2, two.mine.ratchet, late))).toBe(true);
    expect(one.mine.ratchet.wiped).toBe(true);
    expect(establishBurnerSession('bob', 'alice', s(SID2, two.theirs.ratchet, late))).toBe(true);
    expect(establishBurnerSession('bob', 'alice', s(SID, one.theirs.ratchet, early))).toBe(false);
    expect(one.theirs.ratchet.wiped).toBe(true);
    expect([burnerSession('alice', 'bob')?.sid, burnerSession('bob', 'alice')?.sid]).toEqual([SID2, SID2]);
  });
});
