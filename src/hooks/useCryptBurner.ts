import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { MessagingKey } from '@/lib/cheeseCrypt';
import {
  burnerStatus, deriveBurnerSession, deriveBurnerView, encodeBurnerAccept, encodeBurnerEnd, encodeBurnerRequest, inBurnerWindow,
  isBurnerNotice, newBurnerKeyPair, sameTag, BURNER_ACCEPT_MARGIN_MS, BURNER_MAX_SESSION_MS, BURNER_REQUEST_TTL_MS, EMPTY_BURNER_VIEW,
  type BurnerEntry, type BurnerStatus, type BurnerView,
} from '@/lib/cryptBurner';
import {
  beginBurnerRequest, burnerPending, burnerSession, burnerVersion, dropBurnerPending, dropBurnerSession, establishBurnerSession, subscribeBurner,
} from '@/lib/cryptBurnerState';
import { wipeKey, type MaskedKey } from '@/lib/cryptMaskedKey';

type Entry = BurnerEntry & { igroup?: string; group?: unknown; usedKey?: string; burner?: true; voice?: unknown };

/** Changes whenever this tab starts holding or stops holding a burner secret; decoding depends on it. */
export const useBurnerVersion = () => useSyncExternalStore(subscribeBurner, burnerVersion, burnerVersion);

const NONE: BurnerStatus = { state: { phase: 'none' }, incoming: null };

/**
 * Burner sessions for the Messenger. The handshake is read from decrypted direct history; the one-time
 * secrets and session keys live only in cryptBurnerState (memory). `entries` must be the full decoded list,
 * including the hidden notices; `visible` then hides those notices and the session text that can no longer
 * be opened.
 */
export function useCryptBurner(o: { account: string; key: MessagingKey | null; entries: readonly Entry[]; contacts: Record<string, string>; now: number }) {
  const { account, key, entries, contacts, now } = o;
  const version = useBurnerVersion();
  const [ignored, setIgnored] = useState<ReadonlySet<string>>(() => new Set());

  // Notices per friend: direct chat only, opened with the friend's current key, never from inside a session.
  const views = useMemo(() => {
    const byPeer = new Map<string, Entry[]>();
    for (const e of entries) {
      if (!e || e.igroup || e.group || e.burner || !isBurnerNotice(e.text)) continue;
      const peer = e.from === account ? e.to : e.from;
      if (!contacts[peer] || e.usedKey !== contacts[peer]) continue;
      byPeer.set(peer, [...(byPeer.get(peer) ?? []), e]);
    }
    const out = new Map<string, BurnerView>();
    for (const [peer, list] of byPeer) out.set(peer, deriveBurnerView(list, account, peer));
    return out;
  }, [entries, account, contacts]);

  // Keep what this tab holds in step with history: finish my accepted request, drop ended or expired secrets.
  useEffect(() => {
    if (!key) return;
    const peers = new Set([...views.keys(), ...Object.keys(contacts)]);
    for (const peer of peers) {
      const view = views.get(peer) ?? EMPTY_BURNER_VIEW;
      const held = burnerSession(account, peer);
      if (held) {
        const h = view.handshakes.find(x => x.sid === held.sid);
        if (h?.end || now >= (h?.accept?.time ?? held.startedAt) + BURNER_MAX_SESSION_MS) dropBurnerSession(account, peer, held.sid);
      }
      const p = burnerPending(account, peer);
      if (!p) continue;
      const h = view.handshakes.find(x => x.sid === p.sid);
      if (h?.end || now - p.createdAt >= BURNER_REQUEST_TTL_MS || (h && (h.initiator !== account || h.request.ephPub !== p.ephPub))) { dropBurnerPending(account, peer, p.sid); continue; }
      if (!h?.accept || !contacts[peer]) continue;
      try {
        const made = deriveBurnerSession({
          sid: p.sid, iAmInitiator: true, myEphSecret: p.secret, mySecret: key.secretKey,
          initiator: { account, publicKey: key.publicKey, ephPub: p.ephPub },
          responder: { account: peer, publicKey: contacts[peer], ephPub: h.accept.ephPub },
        });
        // A wrong tag means the two sides do not share a key: nothing is held and the request is spent.
        if (sameTag(made.tag, h.accept.tag)) establishBurnerSession(account, peer, { sid: p.sid, key: made.key, request: { time: h.request.time, txId: h.request.txId }, startedAt: h.accept.time });
        else wipeKey(made.key);
      } catch { /* malformed handshake: the request is simply dropped */ }
      dropBurnerPending(account, peer, p.sid);
    }
  }, [views, account, key, contacts, now, version]);

  const statusFor = useCallback((peer: string | null): BurnerStatus => {
    if (!peer || !key || !contacts[peer]) return NONE;
    const held = burnerSession(account, peer), p = burnerPending(account, peer);
    return burnerStatus(views.get(peer) ?? EMPTY_BURNER_VIEW, { account, peer, now, ignored,
      held: held ? { sid: held.sid, request: held.request, startedAt: held.startedAt } : null,
      pending: p ? { sid: p.sid, createdAt: p.createdAt } : null });
    // `version` is listed so a change in what this tab holds is picked up.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [views, account, key, contacts, now, ignored, version]);

  /** Session key to seal with, only while the session is live. */
  const sendKey = useCallback((peer: string | null): MaskedKey | null => {
    if (!peer || statusFor(peer).state.phase !== 'active') return null;
    return burnerSession(account, peer)?.key ?? null;
  }, [account, statusFor]);

  /** Starts my request; the caller sends `text` and calls `cancel` if it could not be sent. */
  const begin = useCallback((peer: string) => {
    if (!key || !contacts[peer]) throw new Error('Add this friend\u2019s key first.');
    const p = beginBurnerRequest(account, peer);
    return { sid: p.sid, text: encodeBurnerRequest(p.sid, p.ephPub), cancel: () => dropBurnerPending(account, peer, p.sid) };
  }, [account, key, contacts]);

  /** Answers the friend's waiting request. The key is held only after `commit` (once the accept was sent). */
  const accept = useCallback((peer: string) => {
    const h = statusFor(peer).incoming;
    if (!key || !contacts[peer] || !h || Date.now() - h.request.time >= BURNER_REQUEST_TTL_MS - BURNER_ACCEPT_MARGIN_MS / 2) throw new Error('This request is no longer waiting.');
    const eph = newBurnerKeyPair();
    try {
      const made = deriveBurnerSession({
        sid: h.sid, iAmInitiator: false, myEphSecret: eph.secret, mySecret: key.secretKey,
        initiator: { account: peer, publicKey: contacts[peer], ephPub: h.request.ephPub },
        responder: { account, publicKey: key.publicKey, ephPub: eph.publicKey },
      });
      return {
        sid: h.sid, text: encodeBurnerAccept(h.sid, eph.publicKey, made.tag),
        commit: () => { establishBurnerSession(account, peer, { sid: h.sid, key: made.key, request: { time: h.request.time, txId: h.request.txId }, startedAt: Date.now() }); },
        abort: () => wipeKey(made.key),
      };
    } finally { wipeKey(eph.secret); }
  }, [account, key, contacts, statusFor]);

  /** Overwrites whatever this tab holds for `sid` at once and returns the notice that tells the friend. */
  const end = useCallback((peer: string, sid: string) => {
    dropBurnerSession(account, peer, sid);
    dropBurnerPending(account, peer, sid);
    return encodeBurnerEnd(sid);
  }, [account]);

  const ignore = useCallback((sid: string) => setIgnored(prev => new Set(prev).add(sid)), []);

  /** Hides the handshake notices and the session text that no key in this tab opens any more. */
  const visible = useCallback(<T extends Entry>(list: readonly T[]): readonly T[] => {
    const out = list.filter(e => {
      if (!e || e.igroup || e.group) return true;
      if (isBurnerNotice(e.text)) return false;
      if (e.text !== null || e.voice) return true;
      const view = views.get(e.from === account ? e.to : e.from);
      return !view || !inBurnerWindow(view, e.time);
    });
    return out.length === list.length ? list : out;
  }, [views, account]);

  return { statusFor, sendKey, begin, accept, end, ignore, visible };
}
