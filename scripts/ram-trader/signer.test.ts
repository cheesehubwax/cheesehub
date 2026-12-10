import { describe, expect, test } from 'bun:test';
import { PrivateKey, PackedTransaction, Serializer, Signature, Transaction } from '@wharfkit/antelope';
import { buyActions, claimActions, sellActions } from './actions';
import { CHAIN_ID } from './chain';
import { buildSigned, loadKey, signTransaction, verifyLiveAbi } from './signer';

const INFO = {
  server_version: 'e0d79b6b', chain_id: CHAIN_ID, head_block_num: 470800960, last_irreversible_block_num: 470800867,
  last_irreversible_block_id: '1c0fd9e36e14e30e5107daf2eac25ff663a43df3ea5d75b3dd7bebedda3bc698',
  head_block_id: '1c0fda40296c355b47ef4c54c82306a295e05b873da07a2e77f51440e449dacb', head_block_time: '2026-12-10T07:38:34.000',
  head_block_producer: 'eosphereiobp', virtual_block_cpu_limit: 63507498, virtual_block_net_limit: 1048576000,
  block_cpu_limit: 200000, block_net_limit: 1048576,
};

/** The live ABIs' relevant parts, captured 2026-12-10. */
const ABIS: Record<string, unknown> = {
  cheeseburger: { account_name: 'cheeseburger', abi: {
    types: [{ new_type_name: 'account_name', type: 'name' }],
    structs: [{ name: 'transfer', base: '', fields: [{ name: 'from', type: 'account_name' }, { name: 'to', type: 'account_name' }, { name: 'quantity', type: 'asset' }, { name: 'memo', type: 'string' }] }],
    actions: [{ name: 'transfer', type: 'transfer' }],
  } },
  eosio: { account_name: 'eosio', abi: {
    types: [],
    structs: [{ name: 'ramtransfer', base: '', fields: [{ name: 'from', type: 'name' }, { name: 'to', type: 'name' }, { name: 'bytes', type: 'int64' }, { name: 'memo', type: 'string' }] }],
    actions: [{ name: 'ramtransfer', type: 'ramtransfer' }],
  } },
  'ram.chz': { account_name: 'ram.chz', abi: {
    types: [], structs: [{ name: 'claimvotes', base: '', fields: [{ name: 'caller', type: 'name' }] }],
    actions: [{ name: 'claimvotes', type: 'claimvotes' }],
  } },
};

const secret = String(PrivateKey.generate('K1'));
const key = loadKey(secret);

describe('signing', () => {
  test('signs a short-lived WAX transaction carrying exactly the planned action', () => {
    const signed = buildSigned(INFO, key, buyActions('rambo.chz', 'ramtrader', 1_000_000n));
    expect(signed.expiresAtMs - Date.parse('2026-12-10T07:38:34.000Z')).toBe(60_000);
    expect(signed.txId).toMatch(/^[0-9a-f]{64}$/);
    const body = JSON.parse(signed.body) as { packed_trx: string; signatures: string[] };
    const tx = Serializer.decode({ data: body.packed_trx, type: Transaction });
    expect(String(tx.id)).toBe(signed.txId);
    expect(tx.actions).toHaveLength(1);
    expect(String(tx.actions[0]!.account)).toBe('cheeseburger');
    expect(String(tx.actions[0]!.authorization[0]!.permission)).toBe('ramtrader');
    const decoded = tx.actions[0]!.decodeData({ structs: [{ name: 'transfer', base: '', fields: [{ name: 'from', type: 'name' }, { name: 'to', type: 'name' }, { name: 'quantity', type: 'asset' }, { name: 'memo', type: 'string' }] }], actions: [{ name: 'transfer', type: 'transfer', ricardian_contract: '' }] } as never) as unknown as Record<string, { toString(): string }>;
    expect(String(decoded.quantity)).toBe('100.0000 CHEESE');
    expect(String(decoded.to)).toBe('ram.chz');
    const recovered = Signature.from(body.signatures[0]!).recoverDigest(tx.signingDigest(CHAIN_ID));
    expect(key.publicForms).toContain(String(recovered));
    expect(PackedTransaction.from({ packed_trx: body.packed_trx }).getTransaction().id.toString()).toBe(signed.txId);
  });

  test('refuses another chain and never puts the key in an error', () => {
    expect(() => buildSigned({ ...INFO, chain_id: 'a'.repeat(64) }, key, claimActions('rambo.chz', 'ramtrader'))).toThrow('not on WAX mainnet');
    let message = '';
    try { loadKey(`${secret}x`); } catch (error) { message = (error as Error).message; }
    expect(message).toBe('The signing key is not a valid WAX private key.');
    expect(message).not.toContain(secret.slice(4, 20));
  });

  test('checks each live contract layout before signing', async () => {
    const paths: string[] = [];
    const post = async (path: string, body: unknown) => {
      paths.push(path);
      if (path === 'get_info') return INFO;
      return ABIS[(body as { account_name: string }).account_name];
    };
    const verified = new Set<string>();
    for (const actions of [buyActions('rambo.chz', 'ramtrader', 1n), sellActions('rambo.chz', 'ramtrader', 2n), claimActions('rambo.chz', 'ramtrader')]) {
      await signTransaction(post, key, actions, verified);
    }
    await signTransaction(post, key, buyActions('rambo.chz', 'ramtrader', 1n), verified);
    expect(paths.filter((path) => path === 'get_abi')).toHaveLength(3);
  });

  test('a changed contract layout stops signing', () => {
    const changed = structuredClone(ABIS.eosio) as { abi: { structs: { fields: { name: string; type: string }[] }[] } };
    changed.abi.structs[0]!.fields[2]!.type = 'uint32';
    expect(() => verifyLiveAbi(changed, sellActions('rambo.chz', 'ramtrader', 1n)[0]!)).toThrow('no longer has the layout');
    const extra = structuredClone(ABIS['ram.chz']) as { abi: { structs: { fields: { name: string; type: string }[] }[] } };
    extra.abi.structs[0]!.fields.push({ name: 'amount', type: 'asset' });
    expect(() => verifyLiveAbi(extra, claimActions('rambo.chz', 'ramtrader')[0]!)).toThrow('no longer has the layout');
  });
});
