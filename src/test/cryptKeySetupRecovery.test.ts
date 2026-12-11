import { beforeEach, describe, expect, it, vi } from 'vitest';
import { keyView, plainKeyFile, secretB64 } from './cryptTestKeys';
import { clearPendingSetup, loadPendingSetup, savePendingSetup, verifiedCreationPayment, checkCreationPayment, findRecentCreationPayment } from '@/lib/cryptKeySetupRecovery';
import { clearVerifiedKeys, isVerifiedKey, openLockedKey, sealKey, type LockedKeyFile } from '@/lib/cryptKeyLock';
import { generateKey } from '@/lib/cheeseCrypt';

const io = vi.hoisted(() => ({ history: vi.fn(), chain: vi.fn() }));
vi.mock('@/lib/cryptNetworkPrivacy', async original => ({ ...await original<typeof import('@/lib/cryptNetworkPrivacy')>(), cryptHistoryEndpoints: async () => ['http://127.0.0.1:8088'], fetchCryptHistoryJson: io.history }));
vi.mock('@/lib/cryptChainRead', () => ({ cryptChainPost: io.chain }));
const id = 'a'.repeat(64);
const now = Date.parse('2026-11-30T06:00:00Z');
const payment = (time = now - 60_000, txId = id, blockNum = 100) => {
  const row = (account: string, name: string, actor: string, data: Record<string, unknown>) => ({ trx_id: txId, block_num: blockNum, timestamp: new Date(time).toISOString(), act: { account, name, authorization: [{ actor }], data } });
  const transfer = (from: string, to: string, quantity: string, memo: string) => row('cheeseburger', 'transfer', from, { from, to, quantity, memo });
  return [
    row('crypt.cheese', 'payfee', 'alice', { payer: 'alice', fee: '500.0000 CHEESE', memo: 'CHEESECrypt key creation fee' }),
    transfer('alice', 'crypt.cheese', '500.0000 CHEESE', 'CHEESECrypt messaging fee'),
    transfer('crypt.cheese', 'eosio.null', '400.0000 CHEESE', 'CHEESECrypt key creation fee'),
    transfer('crypt.cheese', 'xcheeseliqst', '100.0000 CHEESE', 'CHEESECrypt key creation fee'),
  ];
};
beforeEach(() => {
  localStorage.clear(); clearVerifiedKeys(); vi.clearAllMocks();
  io.chain.mockResolvedValue({ chain_id: '1064487b3cd1a897ce03ae5b6a865651747e2e152090f99c1d19d44e01aea5a4', last_irreversible_block_num: 100 });
  io.history.mockResolvedValue({ actions: [], total: { value: 0 } });
});
describe('interrupted phone setup', () => {
  it('requires exactly 500 CHEESE with the 400/100 fee legs', () => {
    expect(verifiedCreationPayment(payment(), 'alice', id, 100, now)).toBe(true);
    const wrong = payment(); wrong[0].act.data.fee = '499.0000 CHEESE';
    expect(verifiedCreationPayment(wrong, 'alice', id, 100, now)).toBe(false);
    expect(verifiedCreationPayment(payment().slice(0, 3), 'alice', id, 100, now)).toBe(false);
  });
  it('accepts only the owning authorizing payer and matching transaction', () => {
    expect(verifiedCreationPayment(payment(), 'bob', id, 100, now)).toBe(false);
    expect(verifiedCreationPayment(payment(), 'alice', 'b'.repeat(64), 100, now)).toBe(false);
    const forged = payment(); forged[0].act.authorization = [{ actor: 'bob' }];
    expect(verifiedCreationPayment(forged, 'alice', id, 100, now)).toBe(false);
  });
  it('requires irreversible execution before recovery', () => {
    expect(verifiedCreationPayment(payment(), 'alice', id, 99, now)).toBe(false);
    expect(verifiedCreationPayment(payment(), 'alice', id, 0, now)).toBe(false);
  });
  it('allows two hours inclusive, rejects older and future receipts', () => {
    expect(verifiedCreationPayment(payment(now - 7_200_000), 'alice', id, 100, now)).toBe(true);
    expect(verifiedCreationPayment(payment(now - 7_200_001), 'alice', id, 100, now)).toBe(false);
    expect(verifiedCreationPayment(payment(now + 1), 'alice', id, 100, now)).toBe(false);
  });
  it('fails closed for malformed history', () => {
    expect(verifiedCreationPayment([null, {}, { trx_id: 23 }, { ...payment()[0], act: { authorization: {} } }], 'alice', id, 100, now)).toBe(false);
  });
  it('persists only a sealed checkpoint and reopens the same key after a cancelled second signature', async () => {
    const key = generateKey('alice'); let calls = 0;
    await expect(sealKey(async () => { if (++calls === 2) throw new Error('cancelled'); return 'SIG_K1_abc'; }, key, 'alice', file => savePendingSetup('alice', id, file))).rejects.toThrow('cancelled');
    const pending = loadPendingSetup('alice');
    expect(pending?.file?.publicKey).toBe(key.publicKey);
    expect(JSON.stringify(pending)).not.toContain(secretB64(key.secretKey));
    expect(JSON.stringify(pending)).not.toContain('SIG_K1_abc');
    expect(isVerifiedKey(key)).toBe(false);
    if (!pending?.file) throw new Error('Missing checkpoint');
    const opened = await openLockedKey(async () => 'SIG_K1_abc', pending.file, 'alice');
    expect(secretB64(opened.secretKey)).toBe(secretB64(key.secretKey));
    expect(isVerifiedKey(opened)).toBe(true);
    await expect(openLockedKey(async () => 'SIG_K1_wrong', pending.file, 'alice')).rejects.toThrow();
    expect(loadPendingSetup('bob')).toBeNull();
    clearPendingSetup('alice'); expect(loadPendingSetup('alice')).toBeNull();
  });
  it('refuses plaintext as a pending backup', () => {
    expect(() => savePendingSetup('alice', id, generateKey('alice') as unknown as LockedKeyFile)).toThrow();
  });
  it('keeps payment lookup on the chosen history transport and refuses an unavailable helper', async () => {
    io.chain.mockResolvedValue({ chain_id: '1064487b3cd1a897ce03ae5b6a865651747e2e152090f99c1d19d44e01aea5a4', last_irreversible_block_num: 100 });
    io.history.mockResolvedValue({ actions: payment(Date.now() - 1000) });
    await checkCreationPayment('alice', id);
    expect(io.history).toHaveBeenCalledWith('http://127.0.0.1:8088', `/v2/history/get_transaction?id=${id}`);
    io.history.mockRejectedValue(new Error('unreachable'));
    await expect(checkCreationPayment('alice', id)).rejects.toThrow('could be verified');
  });
  it('finds only the newest fully verified recent payment', async () => {
    const newest = 'b'.repeat(64), older = 'a'.repeat(64);
    io.history.mockImplementation(async (_base: string, path: string) => {
      if (path.startsWith('/v2/history/get_actions?')) return { actions: [payment(now - 1_000, newest)[0], payment(now - 2_000, older)[0]], total: { value: 2 } };
      if (path === `/v2/history/get_transaction?id=${newest}`) return { actions: payment(now - 1_000, newest) };
      throw new Error('The older transaction should not be needed');
    });
    await expect(findRecentCreationPayment('alice', now)).resolves.toBe(newest);
    expect(io.history.mock.calls.filter(([, path]) => String(path).startsWith('/v2/history/get_transaction?'))).toHaveLength(1);
  });
  it('returns no payment only after a complete empty scan', async () => {
    await expect(findRecentCreationPayment('alice', now)).resolves.toBeNull();
    const path = String(io.history.mock.calls[0][1]);
    expect(path).toContain('filter=crypt.cheese%3Apayfee');
    expect(path).toContain(`after=${encodeURIComponent(new Date(now - 7_200_000).toISOString())}`);
  });
  it('does not treat a wrong-fee action as a key payment', async () => {
    const wrong = payment()[0]; wrong.act.data.fee = '499.0000 CHEESE';
    io.history.mockResolvedValue({ actions: [wrong], total: { value: 1 } });
    await expect(findRecentCreationPayment('alice', now)).resolves.toBeNull();
    expect(io.history).toHaveBeenCalledTimes(1);
  });
  it('fails closed for unavailable or truncated recent-payment history', async () => {
    io.history.mockRejectedValue(new Error('unreachable'));
    await expect(findRecentCreationPayment('alice', now)).rejects.toThrow('unreachable');
    io.history.mockResolvedValue({ actions: [payment()[0]], total: { value: 2 } });
    await expect(findRecentCreationPayment('alice', now)).rejects.toThrow('too large');
  });
  it('fails closed while a matching payment is still reversible', async () => {
    io.history.mockResolvedValue({ actions: [payment(now - 1_000, id, 101)[0]], total: { value: 1 } });
    await expect(findRecentCreationPayment('alice', now)).rejects.toThrow('awaiting finality');
  });
  it('fails closed rather than letting the candidate bound hide a payment', async () => {
    const rows = Array.from({ length: 11 }, (_, index) => payment(now - (index + 1) * 1_000, String(index + 1).padStart(64, '0'))[0]);
    io.history.mockResolvedValue({ actions: rows, total: { value: rows.length } });
    await expect(findRecentCreationPayment('alice', now)).rejects.toThrow('Too many');
  });
});