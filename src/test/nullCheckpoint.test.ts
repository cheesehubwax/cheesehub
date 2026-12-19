import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advanceCheckpoint, DAY_MS } from '../lib/nullBreakdownCore';

const { readActionsSince } = vi.hoisted(() => ({ readActionsSince: vi.fn() }));
vi.mock('../lib/hyperionCursor', () => ({ readActionsSince, cursorFetchWithin: () => undefined }));
vi.mock('../lib/hyperionHistory', () => ({ DEFAULT_HYPERION_ENDPOINTS: ['https://one', 'https://two'] }));
vi.mock('../lib/endpointHealth', () => ({ resolveEndpoints: async (_: string, hosts: string[]) => hosts }));
import { loadNullCheckpoint, resetNullCheckpointCache } from '../lib/nullCheckpoint';

const cutoffMs = Date.UTC(2026, 11, 1);
afterEach(() => vi.unstubAllGlobals());
function legacy() {
  const checkpoint = advanceCheckpoint({ previous: null, executions: [{
    key: 'gs:1', from: 'ram.chz', memo: '', units: 30000, timeMs: cutoffMs - DAY_MS,
  }], cutoffMs, builtAtMs: cutoffMs + DAY_MS, chainBalanceUnits: 30000 });
  delete checkpoint.contracts.xcheeseliqst;
  delete checkpoint.contracts['rambo.chz'];
  return checkpoint;
}
beforeEach(() => {
  resetNullCheckpointCache();
  readActionsSince.mockReset();
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => legacy() })));
});
describe('legacy xCHEESE checkpoint', () => {
  it('keeps existing totals after two complete reads prove no earlier xCHEESE nulls', async () => {
    readActionsSince.mockResolvedValue(['https://one', 'https://two'].map((host) => ({ host, complete: true, actions: [] })));
    const checkpoint = await loadNullCheckpoint();
    expect(checkpoint?.contracts.xcheeseliqst).toEqual({ total: 0, firstSeen: null });
    expect(checkpoint?.contracts['ram.chz'].total).toBe(30000);
    expect(checkpoint?.allSenders).toBe(30000);
    expect(readActionsSince).toHaveBeenCalledWith(expect.objectContaining({ fromMs: 0, toMs: cutoffMs }));
    expect(await loadNullCheckpoint()).toBe(checkpoint);
    expect(readActionsSince).toHaveBeenCalledTimes(1);
  });
  it('falls back to full history when an earlier null is found, even on an incomplete host', async () => {
    readActionsSince.mockResolvedValue([
      ...['https://one', 'https://two'].map((host) => ({ host, complete: true, actions: [] })),
      { host: 'https://three', complete: false, actions: [{ global_sequence: 9,
        act: { account: 'cheeseburger', name: 'transfer', data: { from: 'xcheeseliqst', to: 'eosio.null', quantity: '0.0500 CHEESE' } },
        '@timestamp': '2026-11-30T00:00:00Z' }] },
    ]);
    expect(await loadNullCheckpoint()).toBeNull();
  });
  it('never trusts a single complete provider as proof of a zero baseline', async () => {
    readActionsSince.mockResolvedValue([{ host: 'https://one', complete: true, actions: [] }]);
    expect(await loadNullCheckpoint()).toBeNull();
  });
});