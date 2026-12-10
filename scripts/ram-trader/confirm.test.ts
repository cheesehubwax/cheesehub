import { describe, expect, test } from 'bun:test';
import saleHistory from './fixtures/sale-history.json';
import { CHAIN_ID } from './chain';
import { resolveTransaction, type ConfirmDeps } from './confirm';
import type { PendingAction } from './state';

const T0 = Date.parse('2026-12-10T08:00:00.000Z');
const FIRST = 1_000;
const ID = 'a'.repeat(64);
const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 23);

/**
 * A fake chain making one block every half second from block FIRST at T0. The
 * irreversible block trails the clock by `libLagMs`; `includeAt` puts ID into a block.
 */
function fakeChain(options: { includeAt?: number; libLagMs?: number; history?: () => unknown[]; flaky?: number } = {}) {
  let clock = T0;
  let calls = 0;
  const lag = options.libLagMs ?? 3_000;
  const timeOf = (num: number): number => T0 + (num - FIRST) * 500;
  const libNum = (): number => FIRST + Math.floor((clock - lag - T0) / 500);
  const deps: ConfirmDeps = {
    post: async (path, body) => {
      calls += 1;
      if (options.flaky && calls % options.flaky === 0) throw new Error('flaky node');
      const request = body as Record<string, number>;
      if (path === 'get_info') return { chain_id: CHAIN_ID, last_irreversible_block_num: libNum(), last_irreversible_block_time: iso(timeOf(libNum())) };
      const num = request.block_num ?? request.block_num_or_id!;
      if (num > libNum() + 6) throw new Error('unknown block');
      if (path === 'get_block_info') return { block_num: num, timestamp: iso(timeOf(num)) };
      if (path === 'get_block') {
        return { block_num: num, timestamp: iso(timeOf(num)), transactions: num === options.includeAt ? [{ status: 'executed', trx: { id: ID } }] : [] };
      }
      throw new Error(`unexpected ${path}`);
    },
    history: async () => options.history?.() ?? [],
    sleep: async (ms) => { clock += ms; },
    now: () => clock,
    log: () => {},
  };
  return { deps, advance: (ms: number) => { clock += ms; }, timeOf, calls: () => calls };
}

const pending = (createdAtMs: number): PendingAction => ({ kind: 'sell', txId: ID, createdAtMs, expiresAtMs: createdAtMs + 60_000 });

function historyFor(blockNum: number, timeMs: number): unknown {
  const copy = structuredClone(saleHistory) as { trx_id: string; actions: { trx_id: string; block_num: number; '@timestamp': string }[] };
  copy.trx_id = ID;
  for (const action of copy.actions) {
    action.trx_id = ID;
    action.block_num = blockNum;
    action['@timestamp'] = iso(timeMs);
  }
  return copy;
}

describe('settling a broadcast', () => {
  test('executed only once the block is irreversible and on chain', async () => {
    const chain = fakeChain({ includeAt: FIRST + 20 });
    chain.advance(11_000); // block FIRST+20 exists but is not irreversible yet
    const deps = { ...chain.deps, history: async () => [historyFor(FIRST + 20, chain.timeOf(FIRST + 20))] };
    const result = await resolveTransaction(deps, pending(T0 + 5_000), { pollMs: 1_000 });
    expect(result.outcome).toBe('executed');
    if (result.outcome === 'executed') {
      expect(result.blockNum).toBe(FIRST + 20);
      expect(result.actions.some((action) => action.name === 'logsell')).toBe(true);
    }
  });

  test('history pointing at a block that does not hold it is not believed', async () => {
    const chain = fakeChain({});
    chain.advance(200_000);
    const deps = { ...chain.deps, history: async () => [historyFor(FIRST + 20, chain.timeOf(FIRST + 20))] };
    const result = await resolveTransaction(deps, pending(T0 + 5_000), { pollMs: 1_000 });
    expect(result.outcome).toBe('absent');
  });

  test('absent only after its expiry is irreversible and every possible block was read', async () => {
    const chain = fakeChain({});
    chain.advance(10_000);
    const result = await resolveTransaction(chain.deps, pending(T0 + 5_000), { pollMs: 5_000 });
    expect(result.outcome).toBe('absent');
    if (result.outcome === 'absent') expect(result.lastIrreversibleBlockTimeMs).toBeGreaterThan(T0 + 65_000);
  });

  test('in a block but not yet in history: keeps waiting instead of calling it absent', async () => {
    const chain = fakeChain({ includeAt: FIRST + 30 });
    chain.advance(10_000);
    const result = await resolveTransaction(chain.deps, pending(T0 + 5_000), { pollMs: 5_000, timeoutMs: 120_000 });
    expect(result).toEqual({ outcome: 'unknown', reason: `it executed in block ${FIRST + 30}, but no history node has its details yet` });
  });

  test('an unreadable chain gives unknown, never absent', async () => {
    const chain = fakeChain({});
    chain.advance(200_000);
    const deps = { ...chain.deps, post: async () => { throw new Error('down'); } };
    const result = await resolveTransaction(deps, pending(T0 + 5_000), { pollMs: 5_000, timeoutMs: 30_000 });
    expect(result.outcome).toBe('unknown');
  });

  test('a node that fails now and then does not change the answer', async () => {
    const chain = fakeChain({ flaky: 7 });
    chain.advance(10_000);
    const result = await resolveTransaction(chain.deps, pending(T0 + 5_000), { pollMs: 5_000 });
    expect(result.outcome).toBe('absent');
  });
});
