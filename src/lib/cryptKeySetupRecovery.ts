/** Device-only interrupted setup. Persist ciphertext/receipt IDs, never plaintext keys or signatures. */
import { cryptStorage } from '@/lib/cryptStorage';
import { parseLockedKeyFile, type LockedKeyFile } from '@/lib/cryptKeyLock';
import { cryptHistoryEndpoints, fetchCryptHistoryJson } from '@/lib/cryptNetworkPrivacy';
import { cryptChainPost } from '@/lib/cryptChainRead';

export const CREATION_RECOVERY_WINDOW_MS = 2 * 60 * 60 * 1000;
const store = (account: string) => `cheesecrypt-pending-setup-${account}`;
export function loadPendingSetup(account: string): { txId: string; file: LockedKeyFile | null } | null {
  try {
    const raw = JSON.parse(cryptStorage.getItem(store(account)) || 'null');
    if (!raw || typeof raw.txId !== 'string') return null;
    const file = parseLockedKeyFile(raw.file);
    if (file && file.account !== account) return null;
    return { txId: raw.txId, file };
  } catch { return null; }
}
export function savePendingSetup(account: string, txId: string, file?: LockedKeyFile) {
  if (file && (file.account !== account || !parseLockedKeyFile(file))) throw new Error('Invalid locked setup backup');
  cryptStorage.setItem(store(account), JSON.stringify({ txId, file: file ?? null }));
}
export const clearPendingSetup = (account: string) => cryptStorage.removeItem(store(account));

type Row = { trx_id?: string; block_num?: number; timestamp?: string; '@timestamp'?: string; act?: { account?: string; name?: string; authorization?: { actor?: string }[]; data?: Record<string, unknown> } };
/** Require the exact authorized router payment and both executed fee legs, finalized on WAX. */
export function verifiedCreationPayment(raw: unknown, account: string, txId: string, irreversibleBlock: number, now = Date.now()): boolean {
  if (!/^[a-f0-9]{64}$/i.test(txId) || !Number.isSafeInteger(irreversibleBlock) || irreversibleBlock <= 0 || !Array.isArray(raw)) return false;
  const rows = raw as Row[];
  const valid = rows.filter(r => {
    const stamp = r?.['@timestamp'] ?? r?.timestamp;
    const time = typeof stamp === 'string' ? Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(stamp) ? stamp : `${stamp}Z`) : NaN;
    return typeof r?.trx_id === 'string' && r.trx_id.toLowerCase() === txId.toLowerCase() && Number.isSafeInteger(r.block_num) && Number(r.block_num) > 0 && Number(r.block_num) <= irreversibleBlock && time <= now && now - time <= CREATION_RECOVERY_WINDOW_MS;
  });
  const authorized = (r: Row, actor: string) => Array.isArray(r.act?.authorization) && r.act.authorization.some(a => a?.actor === actor);
  const transfer = (from: string, to: string, quantity: string, memo: string) => valid.some(r => r.act?.account === 'cheeseburger' && r.act.name === 'transfer' && authorized(r, from) && r.act.data?.from === from && r.act.data.to === to && r.act.data.quantity === quantity && r.act.data.memo === memo);
  return valid.some(r => r.act?.account === 'crypt.cheese' && r.act.name === 'payfee' && authorized(r, account) && r.act.data?.payer === account && r.act.data.fee === '500.0000 CHEESE' && r.act.data.memo === 'CHEESECrypt key creation fee')
    && transfer(account, 'crypt.cheese', '500.0000 CHEESE', 'CHEESECrypt messaging fee')
    && transfer('crypt.cheese', 'eosio.null', '400.0000 CHEESE', 'CHEESECrypt key creation fee')
    && transfer('crypt.cheese', 'xcheeseliqst', '100.0000 CHEESE', 'CHEESECrypt key creation fee');
}
export async function checkCreationPayment(account: string, txId: string): Promise<void> {
  if (!/^[a-f0-9]{64}$/i.test(txId)) throw new Error('Enter the 64-character transaction ID from Anchor or the explorer.');
  const info = await cryptChainPost<{ chain_id: string; last_irreversible_block_num: number }>('/v1/chain/get_info', {});
  if (info.chain_id !== '1064487b3cd1a897ce03ae5b6a865651747e2e152090f99c1d19d44e01aea5a4') throw new Error('Could not verify WAX mainnet.');
  for (const base of await cryptHistoryEndpoints()) {
    try {
      const result = await fetchCryptHistoryJson(base, `/v2/history/get_transaction?id=${txId}`);
      if (verifiedCreationPayment(result.actions, account, txId, info.last_irreversible_block_num)) return;
    } catch { /* Read fallback only; no broadcasts. */ }
  }
  throw new Error('No finalized 500 CHEESE key-creation payment for this account within the last two hours could be verified. Wait briefly if it was just paid, then check again.');
}