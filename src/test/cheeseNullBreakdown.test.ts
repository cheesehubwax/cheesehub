import { describe, it, expect, vi, beforeEach } from 'vitest';

const DAY_MS = 24 * 60 * 60 * 1000;

let sequence = 1;
function nullAction(from: string, amount: number, daysAgo: number) {
  return {
    global_sequence: sequence++,
    act: { data: { from, to: 'eosio.null', quantity: `${amount.toFixed(4)} CHEESE` } },
    '@timestamp': new Date(Date.now() - daysAgo * DAY_MS).toISOString(),
  };
}

const fetchActionsUnion = vi.fn();
const fetchContractStats = vi.fn();
const chainPost = vi.fn();

const readActionsSince = vi.fn();
const loadNullCheckpoint = vi.fn();

vi.mock('../lib/hyperionHistory', () => ({
  fetchActionsUnion: (...args: unknown[]) => fetchActionsUnion(...args),
  DEFAULT_HYPERION_ENDPOINTS: ['https://one', 'https://two', 'https://three'],
}));
vi.mock('../lib/hyperionCursor', () => ({
  readActionsSince: (...args: unknown[]) => readActionsSince(...args),
  cursorFetchWithin: () => undefined,
}));
vi.mock('../lib/nullCheckpoint', () => ({
  loadNullCheckpoint: (...args: unknown[]) => loadNullCheckpoint(...args),
}));
vi.mock('../lib/endpointHealth', () => ({
  STATIC_ENDPOINTS: { 'chain-api': [] },
  BENCH_MS: { error: 1 },
  resolveEndpoints: async (_feature: string, fallback: string[]) => fallback,
  benchEndpoint: () => {},
  clearBench: () => {},
}));
vi.mock('../lib/cheeseNullApi', () => ({
  fetchContractStats: (...args: unknown[]) => fetchContractStats(...args),
  parseAssetAmount: (s: string) => parseFloat(s.split(' ')[0]) || 0,
}));
vi.mock('../lib/chainRequest', () => ({
  chainPost: (...args: unknown[]) => chainPost(...args),
  MAX_CONCURRENT: 6,
}));

import { fetchNullBreakdown } from '../lib/cheeseNullBreakdown';
import { OVERLAP_MS, SETTLE_MS, resetRecentCacheMemory } from '../lib/nullRecentCache';

beforeEach(() => {
  fetchActionsUnion.mockReset();
  readActionsSince.mockReset();
  loadNullCheckpoint.mockReset();
  loadNullCheckpoint.mockResolvedValue(null);
  resetRecentCacheMemory();
  localStorage.clear();
  fetchContractStats.mockReset();
  chainPost.mockReset();
  fetchContractStats.mockResolvedValue(null);
  chainPost.mockResolvedValue({ rows: [] });
});

type MockAction = { act: { data: Record<string, unknown> }; '@timestamp': string };

/** Every provider completes; the first one carries the rows (identities make the union exact anyway). */
function hostReads(hosts: string[], actions: unknown[], complete = true) {
  return hosts.map((host, i) => ({
    host, complete, timedOut: false, actions: i === 0 ? actions : [], lastIndexedMs: null, expectedTotal: null, requests: 1,
    ...(complete ? {} : { error: 'HTTP 500' }),
  }));
}

function mockHistory(nullActions: unknown[], _powerActions: unknown[] = [], earliest: Record<string, number> = {}) {
  const all = nullActions as MockAction[];
  // Oldest-first start probes (only used when there is no checkpoint).
  fetchActionsUnion.mockImplementation(async (query: string) => {
    const from = /transfer\.from=([^&]+)/.exec(query)?.[1];
    const daysAgo = from ? earliest[from] : undefined;
    return {
      actions: daysAgo === undefined ? [] : [nullAction(from!, 0, daysAgo)],
      endpointsSucceeded: 3,
    };
  });
  readActionsSince.mockImplementation(async ({ query, hosts, fromMs }: { query: string; hosts: string[]; fromMs: number }) => {
    const from = /transfer\.from=([^&]+)/.exec(query)?.[1];
    const inRange = all.filter((a) => Date.parse(a['@timestamp']) >= fromMs);
    return hostReads(hosts, from ? inRange.filter((a) => a.act.data.from === from) : inRange);
  });
}

describe('fetchNullBreakdown averages', () => {
  it('divides the lifetime total by the tracked span (60-day example)', async () => {
    // cheesebannad: 6,000 CHEESE total, earliest null 60 days ago.
    mockHistory([
      nullAction('cheesebannad', 3000, 60),
      nullAction('cheesebannad', 3000, 1),
    ]);
    const { entries } = await fetchNullBreakdown();
    const entry = entries.find((e) => e.contract === 'cheesebannad')!;
    expect(entry.amount).toBeCloseTo(6000, 4);
    expect(entry.trackedDays).toBeCloseTo(60, 0);
    expect(entry.avg24h).toBeCloseTo(100, 0); // 6000 / 60 days
    expect(entry.avg7d).toBeCloseTo(700, 0); // 6000 / (60/7 weeks)
    expect(entry.avg30d).toBeCloseTo(3000, 0); // 6000 / (60/30 months)
  });

  it('keeps the avg7d = avg24h * 7 and avg30d = avg24h * 30 relationship', async () => {
    mockHistory([nullAction('cheesenftwax', 1234, 13), nullAction('cheesenftwax', 100, 2)]);
    const { entries } = await fetchNullBreakdown();
    const entry = entries.find((e) => e.contract === 'cheesenftwax')!;
    expect(entry.avg7d!).toBeCloseTo(entry.avg24h! * 7, 6);
    expect(entry.avg30d!).toBeCloseTo(entry.avg24h! * 30, 6);
  });

  it('clamps a span shorter than one day to one day', async () => {
    mockHistory([nullAction('ram.chz', 50, 0.1)]);
    const { entries } = await fetchNullBreakdown();
    const entry = entries.find((e) => e.contract === 'ram.chz')!;
    expect(entry.trackedDays).toBe(1);
    expect(entry.avg24h).toBeCloseTo(50, 4);
  });

  it('returns null averages when no history was observed for a contract', async () => {
    mockHistory([]);
    const { entries } = await fetchNullBreakdown();
    const entry = entries.find((e) => e.contract === 'liquidcheese')!;
    expect(entry.trackedDays).toBeNull();
    expect(entry.avg24h).toBeNull();
    expect(entry.avg7d).toBeNull();
    expect(entry.avg30d).toBeNull();
  });

  it('uses the authoritative stats figure as the total but the observed first transfer as the span', async () => {
    fetchContractStats.mockResolvedValue({ total_cheese_burned: '12000.0000 CHEESE' });
    mockHistory([nullAction('cheeseburner', 500, 30), nullAction('cheeseburner', 500, 5)]);
    const { entries } = await fetchNullBreakdown();
    const entry = entries.find((e) => e.contract === 'cheeseburner')!;
    expect(entry.amount).toBeCloseTo(12000, 4);
    expect(entry.trackedDays).toBeCloseTo(30, 0);
    expect(entry.avg24h).toBeCloseTo(400, 0); // 12000 / 30
  });
});

describe('fetchNullBreakdown contract rows', () => {
  it('does not list crypt, so CHEESECrypt nulls are not tallied there', async () => {
    mockHistory([
      {
        global_sequence: sequence++,
        act: { data: { from: 'alice.wam', to: 'eosio.null', quantity: '0.0100 CHEESE', memo: 'CHEESECrypt messaging fee' } },
        '@timestamp': new Date(Date.now() - DAY_MS / 2).toISOString(),
      },
    ]);
    const { entries } = await fetchNullBreakdown();
    expect(entries.some((e) => e.contract === 'crypt')).toBe(false);
    expect(entries.find((e) => e.contract === 'crypt')?.amount).toBeUndefined();
  });
});

function memoNull(from: string, amount: number, daysAgo: number, memo: string, to = 'eosio.null') {
  return {
    global_sequence: sequence++,
    act: { data: { from, to, quantity: `${amount.toFixed(4)} CHEESE`, memo } },
    '@timestamp': new Date(Date.now() - daysAgo * DAY_MS).toISOString(),
  };
}

describe('CHEESECrypt null tracking', () => {
  it('counts pre-contract direct fees and crypt.cheese router nulls together', async () => {
    mockHistory([
      memoNull('alice', 80, 40, 'CHEESECrypt key creation fee'),
      memoNull('bob', 0.01, 30, 'GPK messaging fee'),
      memoNull('bob', 0.008, 20, 'CHEESECrypt messaging fee'),
      memoNull('carol', 80, 10, 'CRYPTROOM1:{"i":"r1"}'),
      memoNull('crypt.cheese', 80, 2, 'CHEESECrypt key creation fee'),
      memoNull('crypt.cheese', 0.008, 1, 'CHEESECrypt messaging fee'),
    ]);
    const { entries } = await fetchNullBreakdown();
    const e = entries.find((x) => x.contract === 'crypt.cheese')!;
    expect(e.displayName).toBe('CHEESECrypt');
    expect(e.amount).toBeCloseTo(240.026, 4);
    expect(e.amount7d).toBeCloseTo(80.008, 4);
    expect(e.trackedDays).toBeCloseTo(40, 0);
  });

  it('ignores liquidity legs and unrelated user nulls', async () => {
    mockHistory([
      memoNull('alice', 20, 3, 'CHEESECrypt key creation fee', 'xcheeseliqst'),
      memoNull('alice', 5, 3, 'random burn'),
    ]);
    const { entries } = await fetchNullBreakdown();
    expect(entries.find((x) => x.contract === 'crypt.cheese')!.amount).toBe(0);
  });
});

describe('fetchNullBreakdown tracked span', () => {
  it('uses the confirmed oldest-first start, not a truncated recent read', async () => {
    // The read only returned recent nulls, but the contract began 200 days ago.
    mockHistory([nullAction('cheesebannad', 2000, 2)], [], { cheesebannad: 200 });
    const { entries } = await fetchNullBreakdown();
    const entry = entries.find((e) => e.contract === 'cheesebannad')!;
    expect(entry.trackedDays).toBeCloseTo(200, 0);
    expect(entry.avg24h).toBeCloseTo(10, 1); // 2000 / 200, not 2000 / 2
  });

  it('remembers confirmed starts when a later start read fails', async () => {
    mockHistory([nullAction('ram.chz', 100, 1)], [], { 'ram.chz': 100 });
    await fetchNullBreakdown();
    mockHistory([nullAction('ram.chz', 100, 1)]);
    const { entries } = await fetchNullBreakdown();
    expect(entries.find((e) => e.contract === 'ram.chz')!.trackedDays).toBeCloseTo(100, 0);
  });

  it('flags the table partial when one contract read fails', async () => {
    mockHistory([nullAction('cheesenftwax', 5, 3)]);
    const base = readActionsSince.getMockImplementation()!;
    readActionsSince.mockImplementation(async (options: { query: string; hosts: string[] }) => {
      if (options.query.includes('transfer.from=cheesefeefee')) return hostReads(options.hosts, [], false);
      return base(options);
    });
    const { isPartial, entries } = await fetchNullBreakdown();
    expect(isPartial).toBe(true);
    expect(entries.find((e) => e.contract === 'cheesenftwax')!.amount).toBeCloseTo(5, 4);
  });

  it('is not partial when every provider completes every read', async () => {
    mockHistory([nullAction('cheesenftwax', 5, 3)]);
    expect((await fetchNullBreakdown()).isPartial).toBe(false);
  });
});

describe('fetchNullBreakdown with the monthly checkpoint', () => {
  const now = Date.now();
  const monthStart = (ms: number) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };
  // Two months back, so the cutoff is always older than the 30-day window.
  const cutoffMs = monthStart(monthStart(monthStart(now) - 1) - 1);
  const zero = { total: 0, firstSeen: null };
  const checkpoint = {
    version: 1,
    cutoff: new Date(cutoffMs).toISOString(),
    builtAt: new Date(cutoffMs + DAY_MS).toISOString(),
    contracts: {
      cheeseburner: zero, cheesefeefee: zero, cheesepowerz: zero, 'ram.chz': zero, cheesebannad: zero,
      cheesenftwax: { total: 530_000_000, firstSeen: new Date(cutoffMs - 200 * DAY_MS).toISOString() },
      'crypt.cheese': zero, liquidcheese: zero,
    },
    allSenders: 530_000_000,
    months: [],
    audit: { chainBalanceUnits: 530_000_000, indexedUnits: 530_000_000, unindexedUnits: 0, readAt: new Date(cutoffMs + DAY_MS).toISOString() },
  };

  it('adds only nulls after the cutoff to the checkpoint total and reads no older history', async () => {
    loadNullCheckpoint.mockResolvedValue(checkpoint);
    mockHistory([
      nullAction('cheesenftwax', 999, (now - cutoffMs) / DAY_MS + 10), // before the cutoff: already in the checkpoint
      nullAction('cheesenftwax', 40, 2),
    ]);
    const { entries } = await fetchNullBreakdown();
    const entry = entries.find((e) => e.contract === 'cheesenftwax')!;
    expect(entry.amount).toBeCloseTo(53_040, 4);
    expect(entry.amount7d).toBeCloseTo(40, 4);
    expect(entry.trackedDays).toBeCloseTo((now - cutoffMs) / DAY_MS + 200, 0);
    for (const [options] of readActionsSince.mock.calls) expect(options.fromMs).toBe(cutoffMs);
    // The checkpoint already holds the contract starts: no oldest-first probes.
    expect(fetchActionsUnion).not.toHaveBeenCalled();
  });

  it('still shows checkpoint totals, flagged partial, when every history read fails', async () => {
    loadNullCheckpoint.mockResolvedValue(checkpoint);
    readActionsSince.mockImplementation(async ({ hosts }: { hosts: string[] }) => hostReads(hosts, [], false));
    const { entries, isPartial } = await fetchNullBreakdown();
    expect(isPartial).toBe(true);
    expect(entries.find((e) => e.contract === 'cheesenftwax')!.amount).toBeCloseTo(53_000, 4);
  });

  it('reads the whole history when no checkpoint is available', async () => {
    mockHistory([nullAction('cheesenftwax', 999, 400), nullAction('cheesenftwax', 40, 2)]);
    const { entries } = await fetchNullBreakdown();
    expect(entries.find((e) => e.contract === 'cheesenftwax')!.amount).toBeCloseTo(1039, 4);
    for (const [options] of readActionsSince.mock.calls) expect(options.fromMs).toBe(0);
  });

  it('flags a full read partial when a provider ran out of time, but not a checkpoint read', async () => {
    const slow = async ({ hosts }: { hosts: string[] }) =>
      hostReads(hosts, []).map((read, i) => (i === 2 ? { ...read, complete: false, timedOut: true } : read));
    readActionsSince.mockImplementation(slow);
    expect((await fetchNullBreakdown()).isPartial).toBe(true);
    loadNullCheckpoint.mockResolvedValue(checkpoint);
    expect((await fetchNullBreakdown()).isPartial).toBe(false);
  });

  it('counts merged identical transfers in the rolling columns', async () => {
    mockHistory([{
      global_sequence: 900_001,
      act: { account: 'cheeseburger', name: 'transfer', data: { from: 'cheesepowerz', to: 'eosio.null', quantity: '1.0000 CHEESE' } },
      '@timestamp': new Date(now - DAY_MS / 2).toISOString(),
      receipts: [
        { receiver: 'cheeseburger', global_sequence: 900_001 }, { receiver: 'eosio.null', global_sequence: 900_002 },
        { receiver: 'cheeseburger', global_sequence: 900_003 }, { receiver: 'eosio.null', global_sequence: 900_004 },
        { receiver: 'cheeseburger', global_sequence: 900_005 }, { receiver: 'eosio.null', global_sequence: 900_006 },
      ],
    }]);
    const { entries } = await fetchNullBreakdown();
    expect(entries.find((e) => e.contract === 'cheesepowerz')!.amount24h).toBeCloseTo(3, 4);
  });

  it('reads the busiest sender once, through the sweep, and holds the sweep to two providers', async () => {
    loadNullCheckpoint.mockResolvedValue(checkpoint);
    mockHistory([nullAction('cheesepowerz', 12, 3)]);
    const first = await fetchNullBreakdown();
    expect(first.isPartial).toBe(false);
    expect(first.entries.find((e) => e.contract === 'cheesepowerz')!.amount7d).toBeCloseTo(12, 4);
    const queries = readActionsSince.mock.calls.map(([options]) => options.query as string);
    expect(queries.some((q) => q.includes('transfer.from=cheesepowerz'))).toBe(false);
    expect(queries.filter((q) => !q.includes('transfer.from='))).toHaveLength(1);

    // Only one provider completes the sweep; every contract read completes on all three.
    resetRecentCacheMemory();
    const base = readActionsSince.getMockImplementation()!;
    readActionsSince.mockImplementation(async (options: { query: string; hosts: string[] }) => {
      const reads = await base(options);
      if (options.query.includes('transfer.from=')) return reads;
      return reads.map((read: { complete: boolean }, i: number) => (i === 0 ? read : { ...read, complete: false, error: 'HTTP 500' }));
    });
    expect((await fetchNullBreakdown()).isPartial).toBe(true);
  });

  describe('remembered recent nulls', () => {
    const starts = () => readActionsSince.mock.calls.map(([options]) => options.fromMs as number);

    it('reads only the newest stretch on a reopen and keeps every figure', async () => {
      loadNullCheckpoint.mockResolvedValue(checkpoint);
      const earlier = [nullAction('cheesenftwax', 40, 2), nullAction('cheesepowerz', 3, 10), memoNull('carol', 80, 5, 'CRYPTROOM1:{"i":"r1"}')];
      mockHistory(earlier);
      const first = await fetchNullBreakdown();
      expect(first.entries.find((e) => e.contract === 'cheesenftwax')!.amount).toBeCloseTo(53_040, 4);
      for (const from of starts()) expect(from).toBe(cutoffMs);

      // One new null an hour ago. The mock only returns rows from the requested
      // start, so the older figures below can only come from the remembered rows.
      readActionsSince.mockClear();
      mockHistory([...earlier, nullAction('cheesenftwax', 7, 1 / 24)]);
      const before = Date.now();
      const second = await fetchNullBreakdown();
      for (const from of starts()) {
        expect(from).toBeGreaterThanOrEqual(before - SETTLE_MS - OVERLAP_MS - 60_000);
        expect(from).toBeLessThanOrEqual(Date.now() - SETTLE_MS - OVERLAP_MS);
      }
      const nft = second.entries.find((e) => e.contract === 'cheesenftwax')!;
      expect(nft.amount).toBeCloseTo(53_047, 4);
      expect(nft.amount24h).toBeCloseTo(7, 4);
      expect(nft.amount7d).toBeCloseTo(47, 4);
      expect(second.entries.find((e) => e.contract === 'cheesepowerz')!.amount30d).toBeCloseTo(3, 4);
      expect(second.entries.find((e) => e.contract === 'crypt.cheese')!.amount7d).toBeCloseTo(80, 4);
      expect(second.isPartial).toBe(false);
    });

    it('never trusts a thin read as complete', async () => {
      loadNullCheckpoint.mockResolvedValue(checkpoint);
      const failing = async ({ hosts }: { hosts: string[] }) => hostReads(hosts, [], false);

      // A thin first read starts no memory: the next open reads from the cutoff again.
      readActionsSince.mockImplementation(failing);
      expect((await fetchNullBreakdown()).isPartial).toBe(true);
      readActionsSince.mockClear();
      mockHistory([nullAction('cheesenftwax', 40, 2)]);
      await fetchNullBreakdown();
      for (const from of starts()) expect(from).toBe(cutoffMs);

      // A thin later read does not move the covered point forward.
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const base = Date.now();
        const covered = base - SETTLE_MS; // set by the complete read at `base`
        vi.setSystemTime(base);
        await fetchNullBreakdown();

        vi.setSystemTime(base + 2 * 60 * 60 * 1000);
        readActionsSince.mockClear();
        readActionsSince.mockImplementation(failing);
        const thin = await fetchNullBreakdown();
        expect(thin.isPartial).toBe(true);
        expect(thin.entries.find((e) => e.contract === 'cheesenftwax')!.amount).toBeCloseTo(53_040, 4);
        for (const from of starts()) expect(from).toBe(covered - OVERLAP_MS);

        // Two hours later the next read still resumes from the old covered point.
        readActionsSince.mockClear();
        mockHistory([nullAction('cheesenftwax', 40, 2)]);
        await fetchNullBreakdown();
        for (const from of starts()) expect(from).toBe(covered - OVERLAP_MS);

        // That complete read moved it to its own time.
        readActionsSince.mockClear();
        await fetchNullBreakdown();
        for (const from of starts()) expect(from).toBe(base + 2 * 60 * 60 * 1000 - SETTLE_MS - OVERLAP_MS);
      } finally {
        vi.useRealTimers();
      }
    });

    it('is not used without a checkpoint', async () => {
      loadNullCheckpoint.mockResolvedValue(checkpoint);
      mockHistory([nullAction('cheesenftwax', 40, 2)]);
      await fetchNullBreakdown();
      loadNullCheckpoint.mockResolvedValue(null);
      readActionsSince.mockClear();
      await fetchNullBreakdown();
      for (const from of starts()) expect(from).toBe(0);
    });
  });
});
