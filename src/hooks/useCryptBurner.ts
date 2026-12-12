import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ChainMemo, MessagingKey } from '@/lib/cheeseCrypt';
import {
  burnerStatus, deriveBurnerSession, deriveBurnerView, encodeBurnerAccept, encodeBurnerEnd, encodeBurnerRequest, isBurnerNotice,
  newBurnerKeyPair, readBurnerTraffic, sameTag, BURNER_ACCEPT_MARGIN_MS, BURNER_MAX_SESSION_MS, BURNER_REQUEST_TTL_MS, EMPTY_BURNER_VIEW,
  type BurnerCache, type BurnerNoticeRow, type BurnerPart, type BurnerPeer, type BurnerStatus, type BurnerTraffic, type BurnerView,
} from '@/lib/cryptBurner';
import {
  beginBurnerRequest, burnerPeers, burnerPending, burnerSession, burnerVersion, dropBurnerPending, dropBurnerSession, establishBurnerSession, subscribeBurner,
} from '@/lib/cryptBurnerState';
import type { BurnerRatchet } from '@/lib/cryptBurnerRatchet';
import { wipeKey } from '@/lib/cryptMaskedKey';

type Entry = { from: string; to: string; time: number; txId: string; text: string | null; missing: number; igroup?: string; group?: unknown; usedKey?: string };

/** Changes whenever this tab starts holding or stops holding an ephemeral-chat secret. */
export const useBurnerVersion = () => useSyncExternalStore(subscribeBurner, burnerVersion, burnerVersion);

const NONE: BurnerStatus = { state: { phase: 'none' }, incoming: null };
const NO_TRAFFIC: BurnerTraffic = { notices: [], parts: [] };
const NO_PARTS: BurnerPart[] = [];
const trafficSig = (t: BurnerTraffic) => `${t.parts.map(p => `${p.txId}:${p.to}:${p.memo.slice(7, 39)}`).join('|')}#${t.notices.map(n => `${n.txId}:${n.from}:${n.text}`).join('|')}`;

export interface BurnerThread { peer: string; friend: boolean; status: BurnerStatus }

/**
 * Ephemeral chats for the Messenger. Handshake notices come from three places: a friend's direct chat
 * (`entries`), a friend's eosio.null copies (`stealthNotices`) and, for accounts that are not friends, the
 * rows read here. The one-time secrets and each session's one-use keys live only in cryptBurnerState (memory).
 * `strangerKeys` must be empty unless this device allows proposals from accounts that are not friends.
 */
export function useCryptBurner(o: {
  account: string; key: MessagingKey | null; contacts: Record<string, string>; now: number;
  entries: readonly Entry[]; stealthNotices: readonly BurnerNoticeRow[];
  /** My history rows and the shared eosio.null copies (blocked accounts already removed). */
  rows: readonly ChainMemo[]; strangerKeys: Record<string, string>;
}) {
  const { account, key, contacts, now, entries, stealthNotices, rows, strangerKeys } = o;
  const version = useBurnerVersion();
  const [ignored, setIgnored] = useState<ReadonlySet<string>>(() => new Set());

  // `version` is listed so a change in what this tab holds is picked up.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const held = useMemo<BurnerPeer[]>(() => burnerPeers(account).flatMap(peer => {
    const s = burnerSession(account, peer), p = burnerPending(account, peer);
    const publicKey = s?.peerPub ?? p?.peerPub;
    return publicKey ? [{ account: peer, publicKey, session: s?.ratchet ?? null, notices: !contacts[peer] }] : [];
  }), [account, contacts, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const cache = useMemo<BurnerCache>(() => new Map(), [key, held, strangerKeys]);
  const lastTraffic = useRef(NO_TRAFFIC);
  const traffic = useMemo(() => {
    const next = key && (held.length || Object.keys(strangerKeys).length) ? readBurnerTraffic(rows, key, held, strangerKeys, cache) : NO_TRAFFIC;
    // Keep the previous object while nothing changed, so a quiet check never rebuilds the threads.
    if (trafficSig(next) === trafficSig(lastTraffic.current)) return lastTraffic.current;
    lastTraffic.current = next;
    return next;
  }, [rows, key, held, strangerKeys, cache]);

  /** The long-term public key a handshake with `peer` is bound to. */
  const pubOf = useCallback((peer: string): string | undefined =>
    held.find(h => h.account === peer)?.publicKey ?? contacts[peer] ?? strangerKeys[peer], [held, contacts, strangerKeys]);

  // Notices per peer, counted only when opened with the key the handshake is bound to.
  const views = useMemo(() => {
    const byPeer = new Map<string, BurnerNoticeRow[]>();
    const add = (e: BurnerNoticeRow) => {
      const peer = e.from === account ? e.to : e.from;
      if (peer === account || e.usedKey !== pubOf(peer)) return;
      byPeer.set(peer, [...(byPeer.get(peer) ?? []), e]);
    };
    for (const e of entries) {
      if (!e || e.igroup || e.group || !e.usedKey || e.missing || !isBurnerNotice(e.text)) continue;
      add({ from: e.from, to: e.to, time: e.time, txId: e.txId, text: e.text, missing: 0, usedKey: e.usedKey });
    }
    stealthNotices.forEach(add);
    traffic.notices.forEach(add);
    const out = new Map<string, BurnerView>();
    for (const [peer, list] of byPeer) out.set(peer, deriveBurnerView(list, account, peer));
    return out;
  }, [entries, stealthNotices, traffic, account, pubOf]);

  // Keep what this tab holds in step with the notices: finish my accepted request, drop ended or expired secrets.
  useEffect(() => {
    if (!key) return;
    for (const peer of new Set([...views.keys(), ...held.map(h => h.account)])) {
      const view = views.get(peer) ?? EMPTY_BURNER_VIEW;
      const s = burnerSession(account, peer);
      if (s) {
        const h = view.handshakes.find(x => x.sid === s.sid);
        if (h?.end || now >= (h?.accept?.time ?? s.startedAt) + BURNER_MAX_SESSION_MS) dropBurnerSession(account, peer, s.sid);
      }
      const p = burnerPending(account, peer);
      if (!p) continue;
      const h = view.handshakes.find(x => x.sid === p.sid);
      if (h?.end || now - p.createdAt >= BURNER_REQUEST_TTL_MS || (h && (h.initiator !== account || h.request.ephPub !== p.ephPub))) { dropBurnerPending(account, peer, p.sid); continue; }
      if (!h?.accept) continue;
      try {
        const made = deriveBurnerSession({
          sid: p.sid, iAmInitiator: true, myEphSecret: p.secret, mySecret: key.secretKey,
          initiator: { account, publicKey: key.publicKey, ephPub: p.ephPub },
          responder: { account: peer, publicKey: p.peerPub, ephPub: h.accept.ephPub },
        });
        // A wrong tag means the two sides do not share a key: nothing is held and the request is spent.
        if (sameTag(made.tag, h.accept.tag)) establishBurnerSession(account, peer, { sid: p.sid, ratchet: made.ratchet, request: { time: h.request.time, txId: h.request.txId }, startedAt: h.accept.time, peerPub: p.peerPub });
        else made.ratchet.wipe();
      } catch { /* malformed handshake: the request is simply dropped */ }
      dropBurnerPending(account, peer, p.sid);
    }
  }, [views, held, account, key, now, version]);

  const statusFor = useCallback((peer: string | null): BurnerStatus => {
    if (!peer || !key || peer === account) return NONE;
    const s = burnerSession(account, peer), p = burnerPending(account, peer);
    return burnerStatus(views.get(peer) ?? EMPTY_BURNER_VIEW, { account, peer, now, ignored,
      held: s ? { sid: s.sid, request: s.request, startedAt: s.startedAt } : null,
      pending: p ? { sid: p.sid, createdAt: p.createdAt } : null });
    // `version` is listed so a change in what this tab holds is picked up.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [views, account, key, now, ignored, version]);

  /** Every account with something to show: a proposal, my waiting request, a live thread or a lost one. */
  const threads = useMemo<BurnerThread[]>(() => [...new Set([...views.keys(), ...held.map(h => h.account)])].sort()
    .map(peer => ({ peer, friend: !!contacts[peer], status: statusFor(peer) }))
    .filter(t => t.status.state.phase !== 'none' || !!t.status.incoming), [views, held, contacts, statusFor]);

  /** The session's one-use keys to seal with, only while the session is live. */
  const sendKey = useCallback((peer: string | null): BurnerRatchet | null => {
    if (!peer || statusFor(peer).state.phase !== 'active') return null;
    return burnerSession(account, peer)?.ratchet ?? null;
  }, [account, statusFor]);

  /** Starts my request to `peer` under their long-term key; the caller sends `text` and calls `cancel` if it could not be sent. */
  const begin = useCallback((peer: string, peerPub: string) => {
    if (!key || !peerPub || peer === account) throw new Error('That account has no key to start with.');
    const p = beginBurnerRequest(account, peer, peerPub);
    return { sid: p.sid, text: encodeBurnerRequest(p.sid, p.ephPub), cancel: () => dropBurnerPending(account, peer, p.sid) };
  }, [account, key]);

  /** Answers the waiting request from `peer`. The key is held only after `commit` (once the accept was sent). */
  const accept = useCallback((peer: string) => {
    const h = statusFor(peer).incoming, peerPub = pubOf(peer);
    if (!key || !peerPub || !h || Date.now() - h.request.time >= BURNER_REQUEST_TTL_MS - BURNER_ACCEPT_MARGIN_MS / 2) throw new Error('This proposal is no longer waiting.');
    const eph = newBurnerKeyPair();
    try {
      const made = deriveBurnerSession({
        sid: h.sid, iAmInitiator: false, myEphSecret: eph.secret, mySecret: key.secretKey,
        initiator: { account: peer, publicKey: peerPub, ephPub: h.request.ephPub },
        responder: { account, publicKey: key.publicKey, ephPub: eph.publicKey },
      });
      return {
        sid: h.sid, peerPub, text: encodeBurnerAccept(h.sid, eph.publicKey, made.tag),
        commit: () => { establishBurnerSession(account, peer, { sid: h.sid, ratchet: made.ratchet, request: { time: h.request.time, txId: h.request.txId }, startedAt: Date.now(), peerPub }); },
        abort: () => made.ratchet.wipe(),
      };
    } finally { wipeKey(eph.secret); }
  }, [account, key, statusFor, pubOf]);

  /** Overwrites whatever this tab holds for `sid` at once and returns the notice that tells the other account. */
  const end = useCallback((peer: string, sid: string) => {
    dropBurnerSession(account, peer, sid);
    dropBurnerPending(account, peer, sid);
    return encodeBurnerEnd(sid);
  }, [account]);

  const ignore = useCallback((sid: string) => setIgnored(prev => new Set(prev).add(sid)), []);

  return { threads, statusFor, sendKey, pubOf, begin, accept, end, ignore, parts: traffic.parts.length ? traffic.parts : NO_PARTS };
}
