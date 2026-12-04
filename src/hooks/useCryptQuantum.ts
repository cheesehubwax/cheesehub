import { useCallback, useEffect, useMemo, useState } from 'react';
import { encodeBase64 } from 'tweetnacl-util';
import { partCount, saveKey, type MessagingKey } from '@/lib/cheeseCrypt';
import { saveLockedEnvelope, sealKey, withPqc, type LockedKeyFile } from '@/lib/cryptKeyLock';
import { buildAccept, clearPqcMemo, derivePairState, encodeOffer, isPqcNotice, newHandshakeId, pqcKeyPairFromSeed, type PqcEntry, type PqcPairState } from '@/lib/cryptPqcHandshake';
import { mergeSessions, newPqcMaterial, upgradeBannerVisible, upgradeSnoozeStore } from '@/lib/cryptPqcState';
import { cryptStorage } from '@/lib/cryptStorage';
import { replaceWithLocked, vaultWritable, type DirHandle } from '@/lib/cryptVault';

type Entry = PqcEntry & { igroup?: string; group?: unknown; usedKey?: string };

/**
 * Quantum Shield state for the Messenger: the free upgrade (no signature: the seed is sealed under the
 * already Anchor-sealed secret), per-friend handshake state re-derived from history, and session sync
 * into the locked file. Groups, rooms and voice stay classical.
 */
export function useCryptQuantum(o: {
  account: string; key: MessagingKey | null; lockedFile: LockedKeyFile | null;
  signer: (publicKey: string) => Promise<string>;
  setKey: (k: MessagingKey) => void; setLockedFile: (f: LockedKeyFile) => void;
  decoded: readonly Entry[]; contacts: Record<string, string>; vault: DirHandle | null;
}) {
  const { account, key, lockedFile, setKey, setLockedFile, decoded, contacts, vault, signer } = o;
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

  // New sessions found in history are sealed into the locked file once.
  useEffect(() => {
    if (!key?.pqc || !lockedFile) return;
    const known = new Set(key.pqc.sessions.map(s => s.hid));
    const fresh = [...pairs.values()].flatMap(p => p.sessions).filter(s => !known.has(s.hid));
    if (!fresh.length) return;
    void commit({ ...key, pqc: { ...key.pqc, sessions: mergeSessions(key.pqc.sessions, fresh) } }, false).catch(() => {});
  }, [pairs, key, lockedFile, commit]);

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

  return { upgraded, bannerVisible, snooze, upgrade, stateFor, offerText, acceptText, offerParts, acceptParts };
}
