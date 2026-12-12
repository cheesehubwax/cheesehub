import { beforeEach, describe, expect, it } from 'vitest';
import { decryptMemo, encryptMemo, generateKey, partCount, type ChainMemo, type MessagingKey } from '@/lib/cheeseCrypt';
import { decodeConversations } from '@/lib/cryptGroups';
import { resolveStealthRows, STEALTH_TO } from '@/lib/cryptStealth';
import { wipeAllMaskedKeys, sameKey } from '@/lib/cryptMaskedKey';
import {
  BURNER_MAX_SESSION_MS, BURNER_REQUEST_TTL_MS, burnerStatus, deriveBurnerSession, deriveBurnerView, encodeBurnerAccept, encodeBurnerEnd,
  encodeBurnerRequest, inBurnerWindow, newBurnerKeyPair, openBurnerMemo, parseBurnerNotice, sameTag, sealBurnerMemo, type BurnerEntry,
} from '@/lib/cryptBurner';
import { beginBurnerRequest, burnerPending, burnerSession, clearBurner, dropBurnerSession, establishBurnerSession, openBurner } from '@/lib/cryptBurnerState';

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
    expect(sameKey(mine.key, theirs.key)).toBe(true);
    expect(sameTag(mine.tag, theirs.tag)).toBe(true);
    const mallory = generateKey('mallory');
    const other = deriveBurnerSession({ ...parties, initiator: { ...parties.initiator, publicKey: mallory.publicKey }, iAmInitiator: true, myEphSecret: a.secret, mySecret: alice.secretKey });
    expect(sameTag(other.tag, theirs.tag)).toBe(false);
    const renamed = deriveBurnerSession({ ...parties, sid: SID2, iAmInitiator: true, myEphSecret: a.secret, mySecret: alice.secretKey });
    expect(sameKey(renamed.key, theirs.key)).toBe(false);
  });

  it('refuses a degenerate one-time key and a handshake with oneself', () => {
    const { a, parties } = handshake();
    const zero = { ...parties, responder: { ...parties.responder, ephPub: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } };
    expect(() => deriveBurnerSession({ ...zero, iAmInitiator: true, myEphSecret: a.secret, mySecret: alice.secretKey })).toThrow();
    expect(() => deriveBurnerSession({ ...parties, responder: { ...parties.responder, account: 'alice' }, iAmInitiator: true, myEphSecret: a.secret, mySecret: alice.secretKey })).toThrow();
  });

  it('seals text in the ordinary memo size that only the session key opens', () => {
    const { mine, theirs } = handshake();
    const memo = sealBurnerMemo('burn after reading', mine.key);
    expect(memo.length).toBe(encryptMemo('burn after reading', bob.publicKey, alice.secretKey).length);
    expect(new TextDecoder().decode(openBurnerMemo(memo, theirs.key)!)).toBe('burn after reading');
    // The long-term keys alone open nothing.
    expect(decryptMemo(memo, alice.publicKey, bob.secretKey)).toBeNull();
    expect(decryptMemo(memo, bob.publicKey, alice.secretKey)).toBeNull();
    theirs.key.wipe();
    expect(openBurnerMemo(memo, theirs.key)).toBeNull();
    expect(() => sealBurnerMemo('late', theirs.key)).toThrow('ended');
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
    expect(view.windows).toEqual([{ from: t0 + 2000, to: t0 + 60_000 }]);
    expect([t0 + 1999, t0 + 2000, t0 + 60_000, t0 + 60_001].map(t => inBurnerWindow(view, t))).toEqual([false, true, true, false]);
  });

  it('closes a session that was never ended after 24 hours, and an end before the accept cancels the request', () => {
    const tag = new Uint8Array(16);
    const open = deriveBurnerView([row('alice', t0, encodeBurnerRequest(SID, pub())), row('bob', t0 + 1000, encodeBurnerAccept(SID, pub(), tag))], 'alice', 'bob');
    expect(open.windows).toEqual([{ from: t0 + 1000, to: t0 + 1000 + BURNER_MAX_SESSION_MS }]);
    const cancelled = deriveBurnerView([row('alice', t0, encodeBurnerRequest(SID, pub())), row('alice', t0 + 500, encodeBurnerEnd(SID)), row('bob', t0 + 1000, encodeBurnerAccept(SID, pub(), tag))], 'alice', 'bob');
    expect(cancelled.windows).toEqual([]);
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

describe('burner keys held by the tab', () => {
  const memoRow = (memo: string, from = 'alice', to = 'bob', time = 1_800_000_000_000): ChainMemo => ({ txId: 't'.repeat(64), time, from, to, memo, quantity: '0.0001 CHEESE' });

  it('marks session text while the key is held and reads nothing once it is dropped or the tab is locked', () => {
    const { mine, theirs, parties } = handshake();
    establishBurnerSession('bob', 'alice', { sid: parties.sid, key: theirs.key, request: { time: 1, txId: 'a' }, startedAt: 2 });
    const rows = [memoRow(sealBurnerMemo('burn after reading', mine.key)), memoRow(encryptMemo('ordinary', bob.publicKey, alice.secretKey))];
    const read = () => decodeConversations(rows, bob, { alice: alice.publicKey }).map(e => [e.text, e.burner ?? false]);
    expect(read()).toEqual(expect.arrayContaining([['burn after reading', true], ['ordinary', false]]));
    expect(dropBurnerSession('bob', 'alice')).toBe(parties.sid);
    expect(theirs.key.wiped).toBe(true);
    expect(read()).toEqual(expect.arrayContaining([[null, false], ['ordinary', false]]));

    const again = handshake(SID2);
    establishBurnerSession('bob', 'alice', { sid: SID2, key: again.theirs.key, request: { time: 3, txId: 'b' }, startedAt: 4 });
    const pending = beginBurnerRequest('bob', 'alice');
    const memo = sealBurnerMemo('second', again.mine.key);
    expect(openBurner('bob', 'alice', memo)).not.toBeNull();
    wipeAllMaskedKeys(); // what every lock does
    expect(burnerSession('bob', 'alice')).toBeNull();
    expect(burnerPending('bob', 'alice')).toBeNull();
    expect(pending.secret.wiped).toBe(true);
    expect(openBurner('bob', 'alice', memo)).toBeNull();
    // Later tests need working long-term keys again.
    alice = generateKey('alice'); bob = generateKey('bob');
  });

  it('keeps the session whose request is later on chain, whichever order the two arrive in', () => {
    const one = handshake(SID), two = handshake(SID2);
    const early = { time: 100, txId: 'a' }, late = { time: 100, txId: 'b' };
    expect(establishBurnerSession('alice', 'bob', { sid: SID, key: one.mine.key, request: early, startedAt: 1 })).toBe(true);
    expect(establishBurnerSession('alice', 'bob', { sid: SID2, key: two.mine.key, request: late, startedAt: 1 })).toBe(true);
    expect(one.mine.key.wiped).toBe(true);
    expect(establishBurnerSession('bob', 'alice', { sid: SID2, key: two.theirs.key, request: late, startedAt: 1 })).toBe(true);
    expect(establishBurnerSession('bob', 'alice', { sid: SID, key: one.theirs.key, request: early, startedAt: 1 })).toBe(false);
    expect(one.theirs.key.wiped).toBe(true);
    expect([burnerSession('alice', 'bob')?.sid, burnerSession('bob', 'alice')?.sid]).toEqual([SID2, SID2]);
  });

  it('finds a stealth copy of session text only while the key is held', () => {
    const { mine, theirs, parties } = handshake();
    const copy = memoRow(sealBurnerMemo('hidden recipient', mine.key), 'alice', STEALTH_TO);
    expect(resolveStealthRows([copy], bob, { alice: alice.publicKey }).rows).toEqual([]);
    establishBurnerSession('bob', 'alice', { sid: parties.sid, key: theirs.key, request: { time: 1, txId: 'a' }, startedAt: 2 });
    expect(resolveStealthRows([copy], bob, { alice: alice.publicKey }).rows).toEqual([{ ...copy, to: 'bob' }]);
  });
});
