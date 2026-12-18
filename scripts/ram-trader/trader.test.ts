import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PermissionError, type ActionJson, type TraceAction } from './actions';
import { ChainError, readSnapshot } from './chain';
import type { Resolution } from './confirm';
import { fakeChain, fakePost, HEAD_MS, VOTER_ROW, type FakeChain } from './fixtures';
import { formatCheese, parseAssetUnits } from './policy';
import type { BroadcastResult } from './rpc';
import type { SignedTx } from './signer';
import { applyConfirmedBuy, beginPending, parseState, type PendingAction } from './state';
import { initState, loadState, saveState } from './stateStore';
import { newMemory, RetryLater, runCycle, StopError, type TraderDeps } from './trader';

const ACCOUNT = 'rambo.chz';
const PERM = 'ramtrader';
const KEY = 'EOS872iHdHbpbRxyvujDGsckuvokP484NE4hDWgqgreTdrf2mvZxN';
const DAY = 24 * 60 * 60 * 1000;

const LINKS = [
  { account: 'cheeseburger', action: 'transfer' },
  { account: 'eosio', action: 'ramtransfer' },
  { account: 'ram.chz', action: 'claimvotes' },
];

function accountRow(links = LINKS) {
  const auth = (key: string) => ({ threshold: 1, keys: [{ key, weight: 1 }], accounts: [], waits: [] });
  return {
    account_name: ACCOUNT,
    permissions: [
      { perm_name: 'active', parent: 'owner', required_auth: auth('EOS4xuw5Hy7KXN5nB53NWgmwSQV9RyQXCM8dHfehdASjgkVPZnej9'), linked_actions: [] },
      { perm_name: 'owner', parent: '', required_auth: auth('EOS88hdSLg6nRgMp3HcUTsGHwWq1vXkxUjU1MexPNyWwgpZwgUGei'), linked_actions: [] },
      { perm_name: PERM, parent: 'active', required_auth: auth(KEY), linked_actions: links },
    ],
  };
}

const units = (asset: string): bigint => parseAssetUnits(asset, 'CHEESE', 4);
const root = (account: string, name: string, data: Record<string, unknown>): TraceAction => ({ account, name, actors: [ACCOUNT], data, ordinal: 1, creatorOrdinal: 0 });

type Fate = 'execute' | 'reject' | 'unclear-then-execute' | 'never-settles' | 'bad-trace';

/**
 * A small simulated WAX world: the chain answers come from the fixtures, and
 * every executed transaction changes balances the way ram.chz would.
 */
function world(options: { chain?: Partial<FakeChain>; fates?: Fate[]; links?: typeof LINKS; salePayoutPer500k?: bigint } = {}) {
  // CHEESE units paid per 500,000 bytes sold. The default pays a little above the trader's own upper estimate.
  const salePayoutPer500k = options.salePayoutPer500k ?? 1_469_075n;
  const chain = fakeChain({ ramQuota: 4_399, ramUsage: 4_376, ...options.chain });
  const { post } = fakePost(chain, ACCOUNT);
  const fates = [...(options.fates ?? [])];
  const sent: { kind: string; actions: ActionJson[]; ledgerPendingAtSend: string | null }[] = [];
  const txs = new Map<string, { actions: ActionJson[]; fate: Fate; trace: TraceAction[] | null }>();
  const dir = mkdtempSync(join(tmpdir(), 'ram-trader-live-'));
  const statePath = join(dir, 'state.json');
  let counter = 0;
  const logs: string[] = [];

  const apply = (actions: ActionJson[]): TraceAction[] => {
    const first = actions[0]!;
    if (first.name === 'transfer' && first.data.to === 'ram.chz') {
      const paid = units(first.data.quantity!);
      const bytes = 340_000n * paid / 1_000_000n;
      chain.wallet = [formatCheese(units(chain.wallet[0]!) - paid)];
      chain.ramQuota += Number(bytes);
      return [root('cheeseburger', 'transfer', first.data), {
        account: 'eosio', name: 'logbuyram', actors: ['eosio'], ordinal: 13, creatorOrdinal: 4,
        data: { payer: 'ram.chz', receiver: ACCOUNT, quantity: '145.00000000 WAX', bytes: bytes.toString() },
      }];
    }
    if (first.name === 'ramtransfer') {
      const bytes = BigInt(first.data.bytes!);
      const payout = salePayoutPer500k * bytes / 500_000n;
      chain.ramQuota -= Number(bytes);
      chain.wallet = [formatCheese(units(chain.wallet[0]!) + payout)];
      chain.cheesePool = [formatCheese(units(chain.cheesePool[0]!) - payout)];
      chain.cpuAvailableUs = Math.max(0, chain.cpuAvailableUs - 1_255);
      return [root('eosio', 'ramtransfer', first.data), {
        account: 'cheeseburger', name: 'transfer', actors: ['ram.chz'], ordinal: 7, creatorOrdinal: 5,
        data: { from: 'ram.chz', to: ACCOUNT, quantity: formatCheese(payout), memo: `CHEESERam: ${bytes} bytes sold` },
      }, {
        account: 'ram.chz', name: 'logsell', actors: ['ram.chz'], ordinal: 8, creatorOrdinal: 5,
        data: { seller: ACCOUNT, bytes_sold: bytes.toString(), cheese_paid: formatCheese(payout) },
      }];
    }
    if (first.name === 'claimvotes') {
      chain.voter = { ...chain.voter, last_claim_time: new Date(HEAD_MS).toISOString().slice(0, 19) };
      chain.liquidWax = ['880.00000000 WAX'];
      return [root('ram.chz', 'claimvotes', first.data)];
    }
    if (first.name === 'transfer' && first.data.to === 'cheesepowerz') {
      const paid = units(first.data.quantity!);
      chain.wallet = [formatCheese(units(chain.wallet[0]!) - paid)];
      chain.cpuAvailableUs += 20_000;
      const powerz = (account: string, name: string, data: Record<string, unknown>, ordinal: number): TraceAction => ({ account, name, actors: ['cheesepowerz'], data, ordinal, creatorOrdinal: 3 });
      return [
        root('cheeseburger', 'transfer', first.data),
        powerz('eosio', 'powerup', { payer: 'cheesepowerz', receiver: first.data.memo, days: 1, net_frac: '0', cpu_frac: '969404729', max_payment: '0.02950266 WAX' }, 4),
        powerz('cheeseburger', 'transfer', { from: 'cheesepowerz', to: 'eosio.null', quantity: first.data.quantity, memo: 'CHEESE burned for powerup' }, 5),
        powerz('cheesepowerz', 'logpowerup', { sender: ACCOUNT, recipient: first.data.memo, cheese_sent: first.data.quantity }, 6),
      ];
    }
    let spent = 0n;
    const trace = actions.map((action, index) => {
      spent += units(action.data.quantity!);
      return { ...root('cheeseburger', 'transfer', action.data), ordinal: index + 1 };
    });
    chain.wallet = [formatCheese(units(chain.wallet[0]!) - spent)];
    return trace;
  };

  const deps: TraderDeps = {
    account: ACCOUNT,
    permission: PERM,
    statePath,
    keyForms: [KEY],
    readSnapshot: () => readSnapshot(post, ACCOUNT, () => HEAD_MS),
    readAccount: async () => accountRow(options.links),
    sign: async (actions) => {
      counter += 1;
      const txId = createHash('sha256').update(`tx${counter}`).digest('hex');
      txs.set(txId, { actions, fate: fates.shift() ?? 'execute', trace: null });
      return { txId, createdAtMs: HEAD_MS, expiresAtMs: HEAD_MS + 60_000, body: '{}' } satisfies SignedTx;
    },
    broadcast: async (tx): Promise<BroadcastResult> => {
      const entry = txs.get(tx.txId)!;
      sent.push({ kind: `${entry.actions[0]!.account}::${entry.actions[0]!.name}`, actions: entry.actions, ledgerPendingAtSend: parseState(readFileSync(statePath, 'utf8')).pending?.txId ?? null });
      if (entry.fate === 'reject') return { status: 'rejected', message: 'assertion failure' };
      if (entry.fate !== 'never-settles') entry.trace = apply(entry.actions);
      return entry.fate === 'unclear-then-execute' ? { status: 'unknown', message: 'timeout' } : { status: 'accepted' };
    },
    resolve: async (pending: PendingAction): Promise<Resolution> => {
      const entry = txs.get(pending.txId);
      if (!entry || entry.fate === 'never-settles') return { outcome: 'unknown', reason: 'not proven' };
      if (entry.fate === 'reject') return { outcome: 'absent', lastIrreversibleBlockTimeMs: pending.expiresAtMs + 1 };
      const trace = entry.fate === 'bad-trace' ? entry.trace!.slice(0, 1) : entry.trace!;
      return { outcome: 'executed', blockNum: 1, blockTimeMs: HEAD_MS, actions: trace };
    },
    log: (message) => logs.push(message),
  };
  return { chain, deps, sent, statePath, logs, txs };
}

describe('live cycle', () => {
  test('first run: buys 100 CHEESE of RAM, saving the transaction ID before sending it', async () => {
    const w = world();
    initState(w.statePath, ACCOUNT);
    expect(await runCycle(w.deps, newMemory())).toEqual(['buy:executed']);
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]!.actions[0]!.data).toEqual({ from: ACCOUNT, to: 'ram.chz', quantity: '100.0000 CHEESE', memo: '' });
    expect(w.sent[0]!.ledgerPendingAtSend).toMatch(/^[0-9a-f]{64}$/);
    const state = loadState(w.statePath, ACCOUNT);
    expect(state.pending).toBeNull();
    expect(state.tranches).toHaveLength(1);
    expect(state.tranches[0]).toMatchObject({ bytes: 340_000n, costBasisUnits: 1_000_000n, boughtAtMs: HEAD_MS });
    expect(state.nextBuyCheckAtMs).toBe(HEAD_MS + 3 * DAY);
  });

  test('a second cycle straight after holds the RAM and does not buy again', async () => {
    const w = world();
    initState(w.statePath, ACCOUNT);
    await runCycle(w.deps, newMemory());
    expect(await runCycle(w.deps, newMemory())).toEqual([]);
    expect(w.sent).toHaveLength(1);
  });

  test('a due vote claim goes first, then the buy is planned from fresh figures', async () => {
    const w = world({ chain: { voter: { ...VOTER_ROW, last_claim_time: '2026-12-08T00:00:00.000' }, stats: { total_purchases: 72, last_claim_attempt: 0, claim_pending: 0 } } });
    initState(w.statePath, ACCOUNT);
    expect(await runCycle(w.deps, newMemory())).toEqual(['claim-votes:executed', 'buy:executed']);
    expect(w.sent.map((item) => item.kind)).toEqual(['ram.chz::claimvotes', 'cheeseburger::transfer']);
    expect(w.sent[0]!.actions[0]!.data).toEqual({ caller: ACCOUNT });
  });

  test('a refused buy is put off 24 hours and records nothing', async () => {
    const w = world({ fates: ['reject'] });
    initState(w.statePath, ACCOUNT);
    expect(await runCycle(w.deps, newMemory())).toEqual(['buy:absent', 'buy:deferred']);
    const state = loadState(w.statePath, ACCOUNT);
    expect(state.tranches).toEqual([]);
    expect(state.lastSuccessfulBuyAtMs).toBeNull();
    expect(state.nextBuyCheckAtMs).toBe(HEAD_MS + DAY);
  });

  test('an unclear answer from the node is never resent; the chain decides', async () => {
    const w = world({ fates: ['unclear-then-execute'] });
    initState(w.statePath, ACCOUNT);
    expect(await runCycle(w.deps, newMemory())).toEqual(['buy:executed']);
    expect(w.sent).toHaveLength(1);
  });

  test('an unsettled transaction blocks everything, even after a restart', async () => {
    const w = world({ fates: ['never-settles'] });
    initState(w.statePath, ACCOUNT);
    await expect(runCycle(w.deps, newMemory())).rejects.toBeInstanceOf(RetryLater);
    expect(loadState(w.statePath, ACCOUNT).pending?.kind).toBe('buy');
    // A restart: same ledger, nothing new may be signed.
    await expect(runCycle(w.deps, newMemory())).rejects.toBeInstanceOf(RetryLater);
    expect(w.sent).toHaveLength(1);
  });

  test('a dropped permission read leaves the ledger untouched and recovery buys only once', async () => {
    const w = world();
    initState(w.statePath, ACCOUNT);
    const before = readFileSync(w.statePath, 'utf8');
    const readAccount = w.deps.readAccount;
    w.deps.readAccount = async () => { throw new ChainError('get_account connection failed or timed out'); };
    await expect(runCycle(w.deps, newMemory())).rejects.toBeInstanceOf(ChainError);
    expect(w.sent).toHaveLength(0);
    expect(readFileSync(w.statePath, 'utf8')).toBe(before);
    w.deps.readAccount = readAccount;
    expect(await runCycle(w.deps, newMemory())).toEqual(['buy:executed']);
    expect(await runCycle(w.deps, newMemory())).toEqual([]);
    expect(w.sent).toHaveLength(1);
    expect(loadState(w.statePath, ACCOUNT).totals.buyCount).toBe(1);
  });

  test('a confirmation disconnect preserves the pending ID and recovers before permission reads without resending', async () => {
    const w = world();
    initState(w.statePath, ACCOUNT);
    const resolve = w.deps.resolve;
    w.deps.resolve = async () => { throw new ChainError('get_block connection failed or timed out'); };
    await expect(runCycle(w.deps, newMemory())).rejects.toBeInstanceOf(ChainError);
    const pendingId = loadState(w.statePath, ACCOUNT).pending?.txId;
    expect(pendingId).toMatch(/^[0-9a-f]{64}$/);
    expect(w.sent).toHaveLength(1);
    const order: string[] = [];
    const readAccount = w.deps.readAccount;
    w.deps.readAccount = async () => { order.push('permission'); return readAccount(); };
    w.deps.resolve = async (pending) => { order.push('settle'); expect(pending.txId).toBe(pendingId); return resolve(pending); };
    expect(await runCycle(w.deps, newMemory())).toEqual(['buy:executed']);
    expect(order).toEqual(['settle', 'permission']);
    expect(w.sent).toHaveLength(1);
    const state = loadState(w.statePath, ACCOUNT);
    expect(state.pending).toBeNull();
    expect(state.totals.buyCount).toBe(1);
    expect(state.tranches[0]?.buyTxId).toBe(pendingId);
  });

  test('a pending marker from a crash is settled before anything else', async () => {
    const w = world();
    let state = initState(w.statePath, ACCOUNT);
    const signed = await w.deps.sign([{ account: 'cheeseburger', name: 'transfer', authorization: [{ actor: ACCOUNT, permission: PERM }], data: { from: ACCOUNT, to: 'ram.chz', quantity: '100.0000 CHEESE', memo: '' } }]);
    state = beginPending(state, { kind: 'buy', txId: signed.txId, createdAtMs: signed.createdAtMs, expiresAtMs: signed.expiresAtMs });
    saveState(w.statePath, state);
    await w.deps.broadcast(signed); // it went out just before the crash
    expect(await runCycle(w.deps, newMemory())).toEqual(['buy:executed']);
    expect(w.sent).toHaveLength(1);
    expect(loadState(w.statePath, ACCOUNT).tranches).toHaveLength(1);
  });

  test('an executed transaction that cannot be read safely stops the trader and keeps the marker', async () => {
    const w = world({ fates: ['bad-trace'] });
    initState(w.statePath, ACCOUNT);
    await expect(runCycle(w.deps, newMemory())).rejects.toBeInstanceOf(StopError);
    expect(loadState(w.statePath, ACCOUNT).pending).not.toBeNull();
  });

  test('a key with extra powers stops the trader before anything is signed', async () => {
    const w = world({ links: [...LINKS, { account: 'eosio.token', action: 'transfer' }] });
    initState(w.statePath, ACCOUNT);
    await expect(runCycle(w.deps, newMemory())).rejects.toBeInstanceOf(PermissionError);
    expect(w.sent).toEqual([]);
  });

  test('a sale inside the buy cooldown confirms the profit split before one replacement buy and resets the timer', async () => {
    const w = world({ chain: { wallet: ['4950.0000 CHEESE'], ramQuota: 4_399 + 340_000 } });
    let state = initState(w.statePath, ACCOUNT);
    const old = createHash('sha256').update('old buy').digest('hex');
    state = beginPending(state, { kind: 'buy', txId: old, createdAtMs: HEAD_MS - DAY, expiresAtMs: HEAD_MS - DAY + 60_000 });
    state = applyConfirmedBuy(state, { txId: old, blockTimeMs: HEAD_MS - DAY, irreversible: true, cheeseUnits: 500_000n, bytes: 340_000n });
    saveState(w.statePath, state);

    expect(await runCycle(w.deps, newMemory())).toEqual(['sell:executed', 'distribute:executed', 'buy:executed']);
    const sale = w.sent[0]!;
    expect(sale.actions[0]!.data).toEqual({ from: ACCOUNT, to: 'ram.chz', bytes: '340000', memo: 'CHEESERam sell' });
    const after = loadState(w.statePath, ACCOUNT);
    const profit = after.totals.soldUnits - after.totals.soldCostBasisUnits;
    expect(profit).toBeGreaterThan(0n);
    // Wallet was 4,950 + payout, so only the part above 5,000 is split, never more than the profit.
    const excess = 49_500_000n + after.totals.soldUnits - 50_000_000n;
    const split = excess < profit ? excess : profit;
    expect(after.totals.nulledUnits + after.totals.xcheeseUnits).toBe(split);
    expect(after.totals.nulledUnits - after.totals.xcheeseUnits).toBeLessThanOrEqual(1n);
    expect(w.sent[1]!.actions.map((action) => action.data.to)).toEqual(['eosio.null', 'xcheeseliqst']);
    expect(after.tranches).toHaveLength(1);
    expect(after.tranches[0]!.boughtAtMs).toBe(HEAD_MS);
    expect(after.nextBuyCheckAtMs).toBe(HEAD_MS + 3 * DAY);
    expect(w.sent[2]!.actions[0]!.data.quantity).toBe('100.0000 CHEESE');
    expect(await runCycle(w.deps, newMemory())).toEqual([]);
  });

  /** A ledger of equal lots bought a day ago, each 340,000 bytes for 50 CHEESE. */
  const seedLots = (w: ReturnType<typeof world>, count: number) => {
    let state = initState(w.statePath, ACCOUNT);
    for (let lot = 0; lot < count; lot += 1) {
      const txId = createHash('sha256').update(`seed lot ${lot}`).digest('hex');
      const at = HEAD_MS - DAY + lot;
      state = beginPending(state, { kind: 'buy', txId, createdAtMs: at, expiresAtMs: at + 60_000 });
      state = applyConfirmedBuy(state, { txId, blockTimeMs: at, irreversible: true, cheeseUnits: 500_000n, bytes: 340_000n });
    }
    saveState(w.statePath, state);
  };

  test('every profitable lot is sold in one cycle, then one profit split and one replacement buy', async () => {
    const w = world({ chain: { wallet: ['4750.0000 CHEESE'], ramQuota: 4_399 + 5 * 340_000 } });
    seedLots(w, 5);
    expect(await runCycle(w.deps, newMemory())).toEqual([
      'sell:executed', 'sell:executed', 'sell:executed', 'sell:executed', 'sell:executed', 'distribute:executed', 'buy:executed',
    ]);
    expect(w.sent.slice(0, 5).map((item) => item.actions[0]!.data.bytes)).toEqual(['340000', '340000', '340000', '340000', '340000']);
    const after = loadState(w.statePath, ACCOUNT);
    expect(after.totals.saleCount).toBe(5);
    // Only the replacement buy is left in the ledger.
    expect(after.tranches).toHaveLength(1);
    expect(after.tranches[0]!.boughtAtMs).toBe(HEAD_MS);
    expect(after.nextBuyCheckAtMs).toBe(HEAD_MS + 3 * DAY);
  });

  test('sales stop at the 100 CHEESE pool floor, keeping the unsold RAM and its cost', async () => {
    const w = world({ chain: { wallet: ['4750.0000 CHEESE'], ramQuota: 4_399 + 5 * 340_000, cheesePool: ['350.0000 CHEESE'] }, salePayoutPer500k: 1_440_000n });
    seedLots(w, 5);
    const events = await runCycle(w.deps, newMemory());
    const sales = events.filter((event) => event === 'sell:executed').length;
    expect(sales).toBeGreaterThanOrEqual(2);
    expect(sales).toBeLessThan(5);
    // The last sale is a partial one, sized to what the pool can pay above its floor.
    expect(BigInt(w.sent[sales - 1]!.actions[0]!.data.bytes!)).toBeLessThan(340_000n);
    expect(units(w.chain.cheesePool[0]!)).toBeGreaterThanOrEqual(1_000_000n);
    const after = loadState(w.statePath, ACCOUNT);
    const sold = after.totals.soldCostBasisUnits;
    const kept = after.tranches.filter((lot) => lot.boughtAtMs < HEAD_MS);
    expect(kept.length).toBeGreaterThan(0);
    expect(sold + kept.reduce((sum, lot) => sum + lot.costBasisUnits, 0n)).toBe(5n * 500_000n);
    // The next cycle has nothing more the pool can pay for.
    expect((await runCycle(w.deps, newMemory())).filter((event) => event.startsWith('sell'))).toEqual([]);
  });

  test('a sale that does not go through ends the run of sales and pauses them', async () => {
    const w = world({ chain: { wallet: ['4750.0000 CHEESE'], ramQuota: 4_399 + 5 * 340_000 }, fates: ['execute', 'execute', 'reject'] });
    seedLots(w, 5);
    const memory = newMemory();
    const events = await runCycle(w.deps, memory);
    expect(events.slice(0, 3)).toEqual(['sell:executed', 'sell:executed', 'sell:absent']);
    expect(events.filter((event) => event.startsWith('sell'))).toHaveLength(3);
    expect(memory.saleRetryAtMs).toBe(HEAD_MS + 6 * 60 * 60 * 1000);
    expect(loadState(w.statePath, ACCOUNT).totals.saleCount).toBe(2);
  });

  test('CPU that runs low part-way through the sales is topped up once before the next sale', async () => {
    const w = world({ chain: { wallet: ['4750.0000 CHEESE'], ramQuota: 4_399 + 5 * 340_000, cpuAvailableUs: 8_000 } });
    seedLots(w, 5);
    const events = await runCycle(w.deps, newMemory());
    expect(events.slice(0, 4)).toEqual(['sell:executed', 'sell:executed', 'powerup:executed', 'sell:executed']);
    expect(events.filter((event) => event === 'powerup:executed')).toHaveLength(1);
    expect(events.filter((event) => event === 'sell:executed')).toHaveLength(5);
    expect(loadState(w.statePath, ACCOUNT).totals.powerupCount).toBe(1);
  });

  test.each(['reject', 'never-settles'] as const)('a %s profit distribution blocks re-buy; restart distributes before buying', async (fate) => {
    const w = world({ chain: { wallet: ['4950.0000 CHEESE'], ramQuota: 4_399 + 340_000 }, fates: ['execute', fate] });
    let state = initState(w.statePath, ACCOUNT);
    const old = createHash('sha256').update('recent buy').digest('hex');
    state = applyConfirmedBuy(state, { txId: old, blockTimeMs: HEAD_MS - DAY, irreversible: true, cheeseUnits: 500_000n, bytes: 340_000n });
    saveState(w.statePath, state);
    if (fate === 'reject') {
      expect(await runCycle(w.deps, newMemory())).toEqual(['sell:executed', 'distribute:absent']);
    } else {
      await expect(runCycle(w.deps, newMemory())).rejects.toBeInstanceOf(RetryLater);
      const pending = loadState(w.statePath, ACCOUNT).pending!;
      // Resolve the earlier attempt as absent on restart, never rebroadcast it.
      w.txs.get(pending.txId)!.fate = 'reject';
    }
    expect(w.sent).toHaveLength(2);
    expect(loadState(w.statePath, ACCOUNT).nextBuyCheckAtMs).toBe(HEAD_MS);
    const events = await runCycle(w.deps, newMemory());
    expect(events.slice(-2)).toEqual(['distribute:executed', 'buy:executed']);
    expect(w.sent[2]!.actions.map((action) => action.data.to)).toEqual(['eosio.null', 'xcheeseliqst']);
    expect(w.sent[3]!.actions[0]!.data.to).toBe('ram.chz');
    expect(loadState(w.statePath, ACCOUNT).nextBuyCheckAtMs).toBe(HEAD_MS + 3 * DAY);
  });

  test('a top-up above 5,000 CHEESE is never split away', async () => {
    const w = world({ chain: { wallet: ['7000.0000 CHEESE'] } });
    initState(w.statePath, ACCOUNT);
    expect(await runCycle(w.deps, newMemory())).toEqual(['buy:executed']);
    expect(w.sent.every((item) => item.actions.every((action) => action.data.to === 'ram.chz'))).toBe(true);
  });

  test('a failed sale pauses sales for six hours in this run', async () => {
    const w = world({ chain: { ramQuota: 4_399 + 340_000 }, fates: ['reject'] });
    let state = initState(w.statePath, ACCOUNT);
    const old = createHash('sha256').update('old buy').digest('hex');
    state = beginPending(state, { kind: 'buy', txId: old, createdAtMs: HEAD_MS - DAY, expiresAtMs: HEAD_MS - DAY + 60_000 });
    state = applyConfirmedBuy(state, { txId: old, blockTimeMs: HEAD_MS - DAY, irreversible: true, cheeseUnits: 500_000n, bytes: 340_000n });
    saveState(w.statePath, state);
    const memory = newMemory();
    expect(await runCycle(w.deps, memory)).toEqual(['sell:absent']);
    expect(memory.saleRetryAtMs).toBe(HEAD_MS + 6 * 60 * 60 * 1000);
    expect(await runCycle(w.deps, memory)).toEqual([]);
    expect(w.sent).toHaveLength(1);
  });

  test('RAM the ledger records but the account no longer holds stops the trader', async () => {
    const w = world({ chain: { ramQuota: 4_399 } });
    let state = initState(w.statePath, ACCOUNT);
    const old = createHash('sha256').update('old buy').digest('hex');
    state = beginPending(state, { kind: 'buy', txId: old, createdAtMs: HEAD_MS - DAY, expiresAtMs: HEAD_MS - DAY + 60_000 });
    state = applyConfirmedBuy(state, { txId: old, blockTimeMs: HEAD_MS - DAY, irreversible: true, cheeseUnits: 500_000n, bytes: 340_000n });
    saveState(w.statePath, state);
    await expect(runCycle(w.deps, newMemory())).rejects.toThrow('can only transfer');
    expect(w.sent).toEqual([]);
  });

  test('low CPU with a buy due: rents CPU through CHEESEUp first, then buys', async () => {
    const w = world({ chain: { cpuAvailableUs: 900 } });
    initState(w.statePath, ACCOUNT);
    expect(await runCycle(w.deps, newMemory())).toEqual(['powerup:executed', 'buy:executed']);
    expect(w.sent[0]!.actions).toEqual([{
      account: 'cheeseburger', name: 'transfer', authorization: [{ actor: ACCOUNT, permission: PERM }],
      data: { from: ACCOUNT, to: 'cheesepowerz', quantity: '0.0100 CHEESE', memo: ACCOUNT },
    }]);
    expect(w.sent[0]!.ledgerPendingAtSend).toMatch(/^[0-9a-f]{64}$/);
    expect(w.sent[1]!.actions[0]!.data.to).toBe('ram.chz');
    const state = loadState(w.statePath, ACCOUNT);
    expect(state.totals).toMatchObject({ powerupCount: 1, powerupUnits: 100n, buyCount: 1, boughtUnits: 1_000_000n });
    expect(state.lastPowerupAtMs).toBe(HEAD_MS);
    expect(state.tranches).toHaveLength(1);
    expect(w.chain.wallet).toEqual(['4899.9900 CHEESE']);
  });

  test('low CPU with nothing to sign costs nothing', async () => {
    const w = world();
    initState(w.statePath, ACCOUNT);
    await runCycle(w.deps, newMemory());
    w.chain.cpuAvailableUs = 300;
    expect(await runCycle(w.deps, newMemory())).toEqual([]);
    expect(w.sent).toHaveLength(1);
    expect(loadState(w.statePath, ACCOUNT).totals.powerupCount).toBe(0);
  });

  test('a top-up confirmed under 6 hours ago is not repeated, even after a restart', async () => {
    const w = world({ chain: { cpuAvailableUs: 900 }, fates: ['execute', 'reject'] });
    initState(w.statePath, ACCOUNT);
    expect(await runCycle(w.deps, newMemory())).toEqual(['powerup:executed', 'buy:absent', 'buy:deferred']);
    // Make the buy due again with CPU still low: the saved top-up time blocks a second one.
    let state = loadState(w.statePath, ACCOUNT);
    state = { ...state, nextBuyCheckAtMs: HEAD_MS };
    saveState(w.statePath, state);
    w.chain.cpuAvailableUs = 900;
    expect(await runCycle(w.deps, newMemory())).toEqual(['buy:executed']);
    expect(w.sent.map((item) => item.actions[0]!.data.to)).toEqual(['cheesepowerz', 'ram.chz', 'ram.chz']);
    expect(loadState(w.statePath, ACCOUNT).totals.powerupCount).toBe(1);
  });

  test('a refused top-up records nothing, still tries the buy and is not retried in this run', async () => {
    const w = world({ chain: { cpuAvailableUs: 900 }, fates: ['reject', 'reject'] });
    initState(w.statePath, ACCOUNT);
    const memory = newMemory();
    expect(await runCycle(w.deps, memory)).toEqual(['powerup:absent', 'buy:absent', 'buy:deferred']);
    expect(memory.powerupRetryAtMs).toBe(HEAD_MS + 6 * 60 * 60 * 1000);
    let state = loadState(w.statePath, ACCOUNT);
    expect(state.totals.powerupCount).toBe(0);
    expect(state.lastPowerupAtMs).toBeNull();
    expect(w.chain.wallet).toEqual(['5000.0000 CHEESE']);
    state = { ...state, nextBuyCheckAtMs: HEAD_MS };
    saveState(w.statePath, state);
    expect(await runCycle(w.deps, memory)).toEqual(['buy:executed']);
    expect(w.sent.map((item) => item.actions[0]!.data.to)).toEqual(['cheesepowerz', 'ram.chz', 'ram.chz']);
  });

  test('a top-up left unsettled by a crash is settled before anything else is signed', async () => {
    const w = world({ chain: { cpuAvailableUs: 900 } });
    let state = initState(w.statePath, ACCOUNT);
    const signed = await w.deps.sign([{ account: 'cheeseburger', name: 'transfer', authorization: [{ actor: ACCOUNT, permission: PERM }], data: { from: ACCOUNT, to: 'cheesepowerz', quantity: '0.0100 CHEESE', memo: ACCOUNT } }]);
    state = beginPending(state, { kind: 'powerup', txId: signed.txId, createdAtMs: signed.createdAtMs, expiresAtMs: signed.expiresAtMs });
    saveState(w.statePath, state);
    await w.deps.broadcast(signed);
    expect(await runCycle(w.deps, newMemory())).toEqual(['powerup:executed', 'buy:executed']);
    expect(w.sent.map((item) => item.actions[0]!.data.to)).toEqual(['cheesepowerz', 'ram.chz']);
    expect(loadState(w.statePath, ACCOUNT).totals.powerupCount).toBe(1);
  });
});
