import { useCallback, useEffect, useMemo, useState } from 'react';
import { encodeBase64 } from 'tweetnacl-util';
import { partCount, saveKey, senderKey, type ChainMemo, type MessagingKey } from '@/lib/cheeseCrypt';
import { saveLockedEnvelope, sealKey, withPqc, type LockedKeyFile } from '@/lib/cryptKeyLock';
import { buildAccept, clearPqcMemo, derivePairState, encodeOffer, isPqcNotice, newHandshakeId, pqcKeyPairFromSeed, type PqcEntry, type PqcPairState } from '@/lib/cryptPqcHandshake';
import { mergeSessions, messageKeyFromRoot, newPqcMaterial, upgradeBannerVisible, upgradeSnoozeStore } from '@/lib/cryptPqcState';
import { hybridNewestKey } from '@/lib/cryptPqcRegistry';
import { maskAndWipe, wipeKey, type MaskedKey } from '@/lib/cryptMaskedKey';
import { decodePqNotices, shieldPairId, type ShieldPair } from '@/lib/cryptRoomShield';
import { cryptStorage } from '@/lib/cryptStorage';
import { replaceWithLocked, vaultWritable, type DirHandle } from '@/lib/cryptVault';

type Entry = PqcEntry & { igroup?: string; group?: unknown; usedKey?: string };

/**
 * Quantum Shield state for the Messenger: the free upgrade with two verified Anchor signatures,
 * per-friend handshake state re-derived from history, and session sync
 * into the locked file. Rooms that require Quantum Shield reuse the same handshake between each member and
 * the owner (`roomPairs`); private groups and voice stay classical.
 */
export function useCryptQuantum(o: {
  account: string; key: MessagingKey | null; lockedFile: LockedKeyFile | null;
  signer: (publicKey: string) => Promise<string>;
  setKey: (k: MessagingKey) => void; setLockedFile: (f: LockedKeyFile) => void;
  decoded: readonly Entry[]; contacts: Record<string, string>; vault: DirHandle | null;
  /** Owner↔member links of rooms that require Quantum Shield, and the ciphertext to look for their handshakes in. */
  roomPairs?: readonly ShieldPair[]; memos?: readonly ChainMemo[];
}) {
  const { account, key, lockedFile, setKey, setLockedFile, decoded, contacts, vault, signer, roomPairs, memos } = o;
  const upgraded = !!key?.pqc;
  useEffect(() => () => clearPqcMemo(), []);
  const [snoozedAt, setSnoozedAt] = useState<number | null>(() => Number(cryptStorage.getItem(upgradeSnoozeStore(account))) || null);
  useEffect(() => { setSnoozedAt(Number(cryptStorage.getItem(upgradeSnoozeStore(account))) || null); }, [account]);
  const bannerVisible = !!key && !!lockedFile && upgradeBannerVisible(upgraded, snoozedAt, Date.now());
  const snooze = useCallback(() => { const now = Date.now(); cryptStorage.setItem(upgradeSnoozeStore(account), String(now)); setSnoozedAt(now); }, [account]);

  const commit = useCallback(async (next: MessagingKey, refreshBackup: boolean) => {
    if (!lockedFile) throw new Error('Unlock your key first.');
    const file = withPqc(lockedFile, next);
    saveKey(next); setKey(next); saveLockedEnvelope(file); setLockedFile(file);
    let backedUp = false;
    // Only a verified matching backup in the remembered folder is replaced; nothing is uploaded anywhere.
    if (refreshBackup && vault && (await vaultWritable(vault, false).catch(() => false))) {
      try { await replaceWithLocked(vault, file, next); backedUp = true; } catch { backedUp = false; }
    }
    return { file, backedUp };
  }, [lockedFile, setKey, setLockedFile, vault]);

  const upgrade = useCallback(async () => {
    if (!key || !lockedFile) throw new Error('Unlock your key first.');
    if (key.pqc) return { file: lockedFile, backedUp: false };
    const next = { ...key, pqc: newPqcMaterial() };
    // Re-verify the wallet before committing the upgrade; cancellation keeps the old file intact.
    await sealKey(signer, next, account);
    return commit(next, true);
  }, [key, lockedFile, commit, signer, account]);

  // Direct-chat notices per friend, only from the friend's current key.
  const byPeer = useMemo(() => {
    const m = new Map<string, Entry[]>();
    if (!key) return m;
    for (const e of decoded) {
      if (!e || e.igroup || e.group || !isPqcNotice(e.text)) continue;
      const peer = e.from === account ? e.to : e.from;
      if (!contacts[peer] || e.usedKey !== contacts[peer]) continue;
      m.set(peer, [...(m.get(peer) ?? []), e]);
    }
    return m;
  }, [decoded, account, contacts, key]);

  const pairs = useMemo(() => {
    const out = new Map<string, PqcPairState>();
    if (!key) return out;
    for (const [peer, entries] of byPeer) {
      try {
        out.set(peer, derivePairState(entries, { account, peer, myPub: key.publicKey, mySecret: key.secretKey, theirPub: contacts[peer], seed: key.pqc?.seed ?? null }));
      } catch { /* malformed history never breaks the chat */ }
    }
    return out;
  }, [byPeer, key, account, contacts]);

  /** My key pair behind a pinned public key (current or retired); null when I no longer hold it. */
  const pairKey = useCallback((myPub: string) => {
    if (!key) return null;
    const k = senderKey(key, myPub);
    return k.publicKey === myPub && !k.secretKey.wiped ? k : null;
  }, [key]);

  // Room links: the same handshake, between a member and the room owner on their roster-pinned keys.
  const roomStates = useMemo(() => {
    const out = new Map<string, PqcPairState>();
    if (!key || !roomPairs?.length || !memos?.length) return out;
    for (const p of roomPairs) {
      const id = shieldPairId(p);
      const mine = pairKey(p.myPub);
      if (out.has(id) || !mine || p.peer === account) continue;
      try {
        const entries = decodePqNotices(memos, key, p.peer, p.theirPub);
        if (entries.length) out.set(id, derivePairState(entries, { account, peer: p.peer, myPub: p.myPub, mySecret: mine.secretKey, theirPub: p.theirPub, seed: key.pqc?.seed ?? null }));
      } catch { /* malformed history never breaks the room */ }
    }
    return out;
  }, [roomPairs, memos, key, account, pairKey]);

  // New sessions found in history are sealed into the locked file once.
  useEffect(() => {
    if (!key?.pqc || !lockedFile) return;
    const known = new Set(key.pqc.sessions.map(s => s.hid));
    const fresh = [...pairs.values(), ...roomStates.values()].flatMap(p => p.sessions).filter(s => !known.has(s.hid));
    if (!fresh.length) return;
    const merged = mergeSessions(key.pqc.sessions, fresh);
    // The stored list is bounded: when the new ones would only be dropped again, saving would repeat forever.
    if (merged.length === known.size && merged.every(s => known.has(s.hid))) return;
    void commit({ ...key, pqc: { ...key.pqc, sessions: merged } }, false).catch(() => {});
  }, [pairs, roomStates, key, lockedFile, commit]);

  /** Sealing key of a completed room link, from the unlocked key only; null when there is none. */
  const roomKeyFor = useCallback((theirPub: string, myPub: string): MaskedKey | null => {
    const mine = pairKey(myPub);
    return mine && theirPub ? hybridNewestKey(theirPub, mine.secretKey) : null;
  }, [pairKey]);

  const roomState = useCallback((p: ShieldPair) => {
    const s = roomStates.get(shieldPairId(p));
    return { on: !!roomKeyFor(p.theirPub, p.myPub), incoming: s?.incoming ?? null, outgoing: s?.outgoing ?? null };
  }, [roomStates, roomKeyFor]);

  /** My offer to a room owner (or a member's to me), bound to the pinned key pair. */
  const roomOfferText = useCallback((theirPub: string, myPub: string) => {
    if (!key?.pqc) throw new Error('Upgrade your key first.');
    if (!pairKey(myPub)) throw new Error('The key this room knows you by is no longer on this device.');
    const kp = pqcKeyPairFromSeed(key.pqc.seed);
    kp.secretKey.fill(0);
    return encodeOffer({ hid: newHandshakeId(), initiatorPub: myPub, responderPub: theirPub, pqPub: kp.publicKey });
  }, [key, pairKey]);

  /** Owner: answers a member's waiting offer. Returns the accept notice and the link's sealing key, usable at once. */
  const roomAccept = useCallback((p: ShieldPair): { text: string; key: MaskedKey } => {
    const mine = pairKey(p.myPub);
    const offer = roomStates.get(shieldPairId(p))?.incoming;
    if (!key?.pqc || !mine) throw new Error('Upgrade your key first.');
    if (!offer) throw new Error('No Quantum Shield key from this person.');
    const { text, root } = buildAccept(offer, { account, peer: p.peer, mySecret: mine.secretKey, seed: key.pqc.seed });
    const masked = maskAndWipe(root);
    try { return { text, key: messageKeyFromRoot(masked) }; } finally { wipeKey(masked); }
  }, [key, account, pairKey, roomStates]);

  /** Shield state for one friend on the current key pairs. */
  const stateFor = useCallback((peer: string | null) => {
    if (!peer || !key || !contacts[peer]) return null;
    const on = !!key.pqc?.sessions.some(s => s.peer === peer && s.myPub === key.publicKey && s.theirPub === contacts[peer]);
    const p = pairs.get(peer);
    return { on, incoming: p?.incoming ?? null, outgoing: p?.outgoing ?? null };
  }, [key, contacts, pairs]);

  const offerText = useCallback((peer: string) => {
    if (!key?.pqc || !contacts[peer]) throw new Error('Upgrade your key first.');
    const kp = pqcKeyPairFromSeed(key.pqc.seed);
    kp.secretKey.fill(0);
    return encodeOffer({ hid: newHandshakeId(), initiatorPub: key.publicKey, responderPub: contacts[peer], pqPub: kp.publicKey });
  }, [key, contacts]);

  const acceptText = useCallback((peer: string) => {
    const s = stateFor(peer);
    if (!key?.pqc || !s?.incoming) throw new Error('Nothing to accept.');
    const { text, root } = buildAccept(s.incoming, { account, peer, mySecret: key.secretKey, seed: key.pqc.seed });
    root.fill(0);
    return text;
  }, [key, account, stateFor]);

  // Sizes never depend on secrets, so a fixed-length sample gives the exact part count.
  const sampleKey = useMemo(() => encodeBase64(new Uint8Array(32)), []);
  const offerParts = useMemo(() => partCount(encodeOffer({ hid: '0'.repeat(16), initiatorPub: sampleKey, responderPub: sampleKey, pqPub: new Uint8Array(1184) })), [sampleKey]);
  const acceptParts = useMemo(() => partCount(`\u0002PQ1:a:${'0'.repeat(16)}:${encodeBase64(new Uint8Array(1088))}:${encodeBase64(new Uint8Array(16))}`), []);

  return { upgraded, bannerVisible, snooze, upgrade, stateFor, offerText, acceptText, offerParts, acceptParts, roomState, roomKeyFor, roomOfferText, roomAccept };
}
