/** Wallet-unlocked, account/key-bound encrypted folder backups; no plaintext rosters on disk. */
import nacl from 'tweetnacl';
import { decodeBase64, decodeUTF8, encodeBase64, encodeUTF8 } from 'tweetnacl-util';
import type { ChainMemo, MessagingKey } from './cheeseCrypt';
import { validateHistory } from './cryptHistoryCache';
import { memberKey, validateInvite, type InviteGroup, type LocalDecision } from './cryptInviteGroups';
import type { RoomRequest } from './cryptRooms';
import type { DirHandle } from './cryptVault';
import { base64Ascii, wipeBytes, withUnmaskedKey } from './cryptMaskedKey';

export interface GroupBackup {
  invites: Record<string, InviteGroup>;
  decisions: Record<string, LocalDecision>;
  requests: Record<string, RoomRequest>;
  controls: ChainMemo[];
}
export const groupBackupName = (account: string) => `${account}-cheesecrypt-groups.json`;
/**
 * SHA-512("CHEESECrypt groups v1:<account>:<Base64 secret>") truncated to 32 bytes, exactly as before; the Base64
 * form is built as bytes so the secret never becomes text. The caller overwrites the returned key.
 */
const backupKey = (key: Pick<MessagingKey, 'account' | 'secretKey'>) => withUnmaskedKey(key.secretKey, secret => {
  const label = decodeUTF8(`CHEESECrypt groups v1:${key.account}:`), ascii = base64Ascii(secret);
  const buf = new Uint8Array(label.length + ascii.length);
  buf.set(label); buf.set(ascii, label.length);
  const h = nacl.hash(buf);
  try { return h.slice(0, 32); } finally { wipeBytes(ascii, buf, h); }
});

function validate(raw: unknown, key: MessagingKey): GroupBackup | null {
  const b = raw as Partial<GroupBackup> | null;
  if (!b || !b.invites || !b.decisions || !b.requests || !Array.isArray(b.controls)) return null;
  const invites: GroupBackup['invites'] = {}, decisions: GroupBackup['decisions'] = {}, requests: GroupBackup['requests'] = {};
  const mine = [key.publicKey, ...(key.retired ?? []).map(k => k.publicKey)];
  for (const [id, g] of Object.entries(b.invites)) {
    if (!g || typeof g !== 'object') return null;
    const parsed = validateInvite({ i: g.id, n: g.name, o: g.creator, c: g.created, m: g.members?.map(m => [m.account, m.publicKey]), ...(g.avatar ? { a: g.avatar.pixels } : {}) }, g.publicRoom === true);
    if (!parsed || parsed.id !== id || !mine.includes(memberKey(parsed, key.account) ?? '')) return null;
    invites[id] = parsed;
  }
  for (const [id, d] of Object.entries(b.decisions)) {
    if (!/^[a-f0-9]{16}$/.test(id) || !d || !['joined', 'left', 'declined'].includes(d.status) || !Number.isFinite(d.at) || d.at < 0) return null;
    decisions[id] = { status: d.status, at: d.at };
  }
  for (const [id, r] of Object.entries(b.requests)) {
    if (!r || r.id !== id || !/^[a-f0-9]{16}$/.test(id) || !/^[a-z1-5.]{1,12}$/.test(r.creator) || r.creator === key.account || !Number.isFinite(r.time) || r.time < 0 || decodeBase64(r.publicKey).length !== 32) return null;
    requests[id] = { id, creator: r.creator, publicKey: r.publicKey, time: r.time, ...(typeof r.name === 'string' && r.name.length <= 64 ? { name: r.name } : {}) };
  }
  const history = validateHistory({ version: 1, account: key.account, mode: 'standard', rows: b.controls, cursor: Date.now(), depth: 1 }, key.account, 'standard');
  return history ? { invites, decisions, requests, controls: history.rows } : null;
}

export async function readGroupBackup(root: DirHandle, key: MessagingKey): Promise<GroupBackup | null> {
  let existing = false;
  try {
    const file = await root.getFileHandle(groupBackupName(key.account));
    existing = true;
    if (!file.getFile) throw new Error('Cannot read group backup');
    const text = await (await file.getFile()).text();
    if (text.length > 16_000_000) throw new Error('Group backup is too large');
    const envelope = JSON.parse(text);
    if (envelope.type !== 'cheesecrypt-groups' || envelope.version !== 1 || envelope.account !== key.account) throw new Error('Invalid group backup');
    const ring = [key, ...(key.retired ?? []).map(k => ({ ...key, ...k }))];
    const matched = ring.find(k => k.publicKey === envelope.publicKey);
    if (!matched) throw new Error('Group backup belongs to a different messaging key');
    const openKey = backupKey(matched);
    let plain: Uint8Array | null;
    try { plain = nacl.secretbox.open(decodeBase64(envelope.box), decodeBase64(envelope.nonce), openKey); } finally { wipeBytes(openKey); }
    const parsed = plain ? validate(JSON.parse(encodeUTF8(plain)), key) : null;
    if (!parsed) throw new Error('Group backup could not be verified');
    return parsed;
  } catch (error) {
    if (!existing && (error as DOMException)?.name === 'NotFoundError') return null;
    throw error;
  }
}

export async function writeGroupBackup(root: DirHandle, key: MessagingKey, data: GroupBackup): Promise<void> {
  const checked = validate(data, key);
  if (!checked) throw new Error('Invalid group backup');
  // Never replace an unreadable or different-key backup even if another tab changed it.
  await readGroupBackup(root, key);
  const nonce = nacl.randomBytes(nacl.secretbox.nonceLength);
  const sealKey = backupKey(key);
  let box: string;
  try { box = encodeBase64(nacl.secretbox(decodeUTF8(JSON.stringify(checked)), nonce, sealKey)); } finally { wipeBytes(sealKey); }
  const envelope = { type: 'cheesecrypt-groups', version: 1, account: key.account, publicKey: key.publicKey, nonce: encodeBase64(nonce), box };
  const writer = await (await root.getFileHandle(groupBackupName(key.account), { create: true })).createWritable();
  try { await writer.write(JSON.stringify(envelope)); await writer.close(); }
  catch (error) { await writer.abort?.().catch(() => {}); throw error; }
}