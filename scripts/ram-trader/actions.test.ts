import { describe, expect, test } from 'bun:test';
import buyHistory from './fixtures/buy-history.json';
import claimHistory from './fixtures/claim-history.json';
import powerupHistory from './fixtures/powerup-history.json';
import saleHistory from './fixtures/sale-history.json';
import {
  blockContains, buyActions, checkPermission, claimActions, distributionActions, parseHistoryTransaction,
  powerupActions, receiptFromTrace, sellActions, type TraceAction,
} from './actions';
import { splitExcessProfit } from './policy';

const ACCOUNT = 'rambo.chz';
const PERM = 'ramtrader';
const KEY = 'EOS872iHdHbpbRxyvujDGsckuvokP484NE4hDWgqgreTdrf2mvZxN';

/** rambo.chz as the chain returned it on 2026-12-10 after setup. */
function account(overrides: { links?: { account: string; action: string }[]; keys?: string[]; parent?: string; activeKeys?: string[] } = {}) {
  const auth = (keys: string[]) => ({ threshold: 1, keys: keys.map((key) => ({ key, weight: 1 })), accounts: [], waits: [] });
  return {
    account_name: ACCOUNT,
    permissions: [
      { perm_name: 'active', parent: 'owner', required_auth: auth(overrides.activeKeys ?? ['EOS4xuw5Hy7KXN5nB53NWgmwSQV9RyQXCM8dHfehdASjgkVPZnej9']), linked_actions: [] },
      { perm_name: 'owner', parent: '', required_auth: auth(['EOS88hdSLg6nRgMp3HcUTsGHwWq1vXkxUjU1MexPNyWwgpZwgUGei']), linked_actions: [] },
      {
        perm_name: PERM, parent: overrides.parent ?? 'active', required_auth: auth(overrides.keys ?? [KEY]),
        linked_actions: overrides.links ?? [
          { account: 'cheeseburger', action: 'transfer' },
          { account: 'eosio', action: 'ramtransfer' },
          { account: 'ram.chz', action: 'claimvotes' },
        ],
      },
    ],
  };
}

describe('signed action shapes', () => {
  test('a buy is the same CHEESE payment the CHEESERam page signs, for the account itself', () => {
    expect(buyActions(ACCOUNT, PERM, 1_000_000n)).toEqual([{
      account: 'cheeseburger', name: 'transfer', authorization: [{ actor: ACCOUNT, permission: PERM }],
      data: { from: ACCOUNT, to: 'ram.chz', quantity: '100.0000 CHEESE', memo: '' },
    }]);
  });

  test('a sale is a RAM transfer to ram.chz with its sell memo', () => {
    expect(sellActions(ACCOUNT, PERM, 341_466n)).toEqual([{
      account: 'eosio', name: 'ramtransfer', authorization: [{ actor: ACCOUNT, permission: PERM }],
      data: { from: ACCOUNT, to: 'ram.chz', bytes: '341466', memo: 'CHEESERam sell' },
    }]);
  });

  test('a vote claim names the trader as caller', () => {
    expect(claimActions(ACCOUNT, PERM)[0]!.data).toEqual({ caller: ACCOUNT });
  });

  test('the profit split is two transfers in one transaction, odd unit nulled', () => {
    const actions = distributionActions(ACCOUNT, PERM, splitExcessProfit(50_000_003n));
    expect(actions.map((action) => action.data)).toEqual([
      { from: ACCOUNT, to: 'eosio.null', quantity: '0.0002 CHEESE', memo: 'RAM trading profit nulled' },
      { from: ACCOUNT, to: 'xcheeseliqst', quantity: '0.0001 CHEESE', memo: 'RAM trading profit to xCHEESE liquidity' },
    ]);
    expect(distributionActions(ACCOUNT, PERM, splitExcessProfit(50_000_001n))).toHaveLength(1);
    expect(() => distributionActions(ACCOUNT, PERM, splitExcessProfit(50_000_000n))).toThrow('50/50');
  });

  test('never signs with owner or active, and never for zero', () => {
    expect(() => buyActions(ACCOUNT, 'active', 1n)).toThrow('never signs with owner or active');
    expect(() => sellActions(ACCOUNT, 'owner', 1n)).toThrow('never signs with owner or active');
    expect(() => buyActions(ACCOUNT, PERM, 0n)).toThrow('positive');
    expect(() => sellActions(ACCOUNT, PERM, 0n)).toThrow('positive');
  });
});

describe('permission check', () => {
  test('accepts rambo.chz exactly as it was set up', () => {
    expect(() => checkPermission(account(), ACCOUNT, PERM, [KEY])).not.toThrow();
  });

  test('refuses a missing, misplaced or shared key', () => {
    expect(() => checkPermission(account(), ACCOUNT, 'other', [KEY])).toThrow('has no "other"');
    expect(() => checkPermission(account({ parent: 'owner' }), ACCOUNT, PERM, [KEY])).toThrow('directly under active');
    expect(() => checkPermission(account({ keys: ['EOS5other'] }), ACCOUNT, PERM, [KEY])).toThrow('not the one on "ramtrader"');
    expect(() => checkPermission(account({ keys: [KEY, 'EOS5other'] }), ACCOUNT, PERM, [KEY])).toThrow('only the trader\'s key');
    expect(() => checkPermission(account({ activeKeys: [KEY] }), ACCOUNT, PERM, [KEY])).toThrow('also on "active"');
    expect(() => checkPermission(account(), ACCOUNT, 'active', [KEY])).toThrow('never signs with owner or active');
  });

  test('refuses extra, wildcard or missing links', () => {
    const base = account().permissions[2]!.linked_actions;
    expect(() => checkPermission(account({ links: [...base, { account: 'eosio.token', action: 'transfer' }] }), ACCOUNT, PERM, [KEY]))
      .toThrow('more than the trader needs: eosio.token::transfer');
    expect(() => checkPermission(account({ links: [...base, { account: 'eosio', action: '' }] }), ACCOUNT, PERM, [KEY]))
      .toThrow('eosio::*');
    expect(() => checkPermission(account({ links: base.slice(0, 2) }), ACCOUNT, PERM, [KEY])).toThrow('not linked to ram.chz::claimvotes');
    const unlisted = account();
    delete (unlisted.permissions[2] as { linked_actions?: unknown }).linked_actions;
    expect(() => checkPermission(unlisted, ACCOUNT, PERM, [KEY])).toThrow('does not list linked actions');
  });
});

const SALE_ID = '243095b3cd25aad287156b54bae6e6ed350a4c310eba394ba2a9c10ec1ec6727';
const BUY_ID = 'b9c3954f000976b72429960b2953cb7d66b92c829add2b630c22b26a987b97d9';
const CLAIM_ID = 'ff64b6f5549965f933cdcfde4ba4f9488bb6c573f403e4a1f063940978e0d121';
const POWERUP_ID = '4a7ae4a22cf3932dca8bb9cc096799de5f091b1fb52b90bfed5f008a0ad90acd';

function trace(history: unknown, id: string): TraceAction[] {
  const parsed = parseHistoryTransaction(history, id);
  if (parsed === null) throw new Error('fixture did not parse');
  return parsed.actions;
}

describe('reading real ram.chz transactions back', () => {
  test('real buy: CHEESE paid and the bytes the system credited (not ram.chz\'s estimate)', () => {
    const parsed = parseHistoryTransaction(buyHistory, BUY_ID)!;
    expect(parsed.blockNum).toBe(470650101);
    expect(parsed.blockTimeMs).toBe(Date.parse('2026-12-09T10:41:23.500Z'));
    expect(receiptFromTrace('buy', parsed.actions, 'm23qs.wam')).toEqual({ kind: 'buy', cheeseUnits: 1_000_000n, bytes: 342_321n });
  });

  test('real sale: bytes sent and CHEESE actually paid out', () => {
    expect(receiptFromTrace('sell', trace(saleHistory, SALE_ID), 'm23qs.wam')).toEqual({ kind: 'sell', bytes: 500_000n, payoutUnits: 1_469_075n });
  });

  test('real vote claim by another caller is not mistaken for ours', () => {
    expect(() => receiptFromTrace('claim-votes', trace(claimHistory, CLAIM_ID), 'rambo.chz')).toThrow('not authorised by rambo.chz');
    expect(receiptFromTrace('claim-votes', trace(claimHistory, CLAIM_ID), 'cheesepromoz')).toEqual({ kind: 'claim-votes' });
  });

  test('a CPU top-up is a CHEESE payment to CHEESEUp with the account itself as the memo', () => {
    expect(powerupActions(ACCOUNT, PERM, 100n)).toEqual([{
      account: 'cheeseburger', name: 'transfer', authorization: [{ actor: ACCOUNT, permission: PERM }],
      data: { from: ACCOUNT, to: 'cheesepowerz', quantity: '0.0100 CHEESE', memo: ACCOUNT },
    }]);
    expect(() => powerupActions(ACCOUNT, 'active', 100n)).toThrow('owner or active');
    expect(() => powerupActions(ACCOUNT, PERM, 0n)).toThrow('positive');
  });

  test('real CHEESEUp top-up: the CHEESE paid, confirmed by its record and the system powerup', () => {
    expect(receiptFromTrace('powerup', trace(powerupHistory, POWERUP_ID), 'stinkywinky1')).toEqual({ kind: 'powerup', cheeseUnits: 100n });
    expect(() => receiptFromTrace('powerup', trace(powerupHistory, POWERUP_ID), 'rambo.chz')).toThrow('not authorised by rambo.chz');
    expect(() => receiptFromTrace('buy', trace(powerupHistory, POWERUP_ID), 'stinkywinky1')).toThrow('not a CHEESE payment to ram.chz');
    expect(() => receiptFromTrace('powerup', trace(buyHistory, BUY_ID), 'm23qs.wam')).toThrow('not a CHEESEUp payment');
  });

  test('a top-up that powered up someone else, or whose record disagrees, is refused', () => {
    const change = (name: string, edit: (data: Record<string, unknown>) => void) => {
      const changed = structuredClone(powerupHistory) as typeof powerupHistory;
      edit(changed.actions.find((entry) => entry.act.name === name)!.act.data as Record<string, unknown>);
      return trace(changed, POWERUP_ID);
    };
    expect(() => receiptFromTrace('powerup', change('powerup', (data) => { data.receiver = 'someoneelse'; }), 'stinkywinky1')).toThrow('system powerup');
    expect(() => receiptFromTrace('powerup', change('logpowerup', (data) => { data.cheese_sent = '0.0200 CHEESE'; }), 'stinkywinky1')).toThrow('disagrees');
    expect(() => receiptFromTrace('powerup', change('logpowerup', (data) => { data.recipient = 'someoneelse'; }), 'stinkywinky1')).toThrow('disagrees');
    const noRecord = structuredClone(powerupHistory) as typeof powerupHistory;
    noRecord.actions = noRecord.actions.filter((entry) => entry.act.name !== 'logpowerup');
    expect(() => receiptFromTrace('powerup', trace(noRecord, POWERUP_ID), 'stinkywinky1')).toThrow('CHEESEUp record');
  });

  test('a receipt of the wrong kind or account is refused', () => {
    expect(() => receiptFromTrace('sell', trace(buyHistory, BUY_ID), 'm23qs.wam')).toThrow('not a RAM sale');
    expect(() => receiptFromTrace('buy', trace(saleHistory, SALE_ID), 'm23qs.wam')).toThrow('not a CHEESE payment');
    expect(() => receiptFromTrace('buy', trace(buyHistory, BUY_ID), 'rambo.chz')).toThrow('not authorised by rambo.chz');
  });

  test('a sale whose record disagrees with the payout is refused', () => {
    const changed = structuredClone(saleHistory) as typeof saleHistory;
    const log = changed.actions.find((entry) => entry.act.name === 'logsell')!;
    (log.act.data as Record<string, unknown>).cheese_paid = '146.9076 CHEESE';
    expect(() => receiptFromTrace('sell', trace(changed, SALE_ID), 'm23qs.wam')).toThrow('disagrees');
  });

  test('history that is not indexed yet, or about another transaction, is handled', () => {
    expect(parseHistoryTransaction({ executed: false, trx_id: SALE_ID }, SALE_ID)).toBeNull();
    expect(() => parseHistoryTransaction(saleHistory, BUY_ID)).toThrow('another transaction');
  });

  test('a block lists the transaction only when executed', () => {
    const block = { block_num: 5, timestamp: '2026-12-10T07:00:00.000', transactions: [{ status: 'executed', trx: { id: SALE_ID } }, { status: 'executed', trx: 'f'.repeat(64) }] };
    expect(blockContains(block, SALE_ID)).toEqual({ found: true, blockNum: 5, blockTimeMs: Date.parse('2026-12-10T07:00:00.000Z') });
    expect(blockContains(block, BUY_ID).found).toBe(false);
    expect(() => blockContains({ ...block, transactions: [{ status: 'hard_fail', trx: { id: SALE_ID } }] }, SALE_ID)).toThrow('hard_fail');
  });
});
