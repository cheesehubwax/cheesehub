import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  OVERLAP_MS,
  RECENT_CACHE_VERSION,
  RECENT_RULES,
  buildRecentCache,
  cachedExecutions,
  loadRecentCache,
  resetRecentCacheMemory,
  resumeFromMs,
  saveRecentCache,
  usableRecentCache,
  validateRecentCache,
  type RecentCache,
} from '../lib/nullRecentCache';
import { computeRowFigures, type NullExecution } from '../lib/nullBreakdownCore';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 16, 10);
const FROM = NOW - 30 * DAY;

const exec = (key: string, from: string, units: number, timeMs: number, memo = ''): NullExecution => ({ key, from, memo, units, timeMs });

function cache(overrides: Partial<RecentCache> = {}): RecentCache {
  return {
    version: RECENT_CACHE_VERSION,
    rules: RECENT_RULES,
    coveredFromMs: FROM,
    coveredToMs: NOW - HOUR,
    rows: [{ key: 'gs:1', account: 'ram.chz', units: 50_000, timeMs: NOW - 2 * DAY }],
    ...overrides,
  };
}

describe('buildRecentCache', () => {
  it('keeps only counted, final executions inside the window, without senders or memos', () => {
    const built = buildRecentCache({
      executions: [
        exec('gs:1', 'ram.chz', 50_000, NOW - 2 * DAY),
        exec('gs:2', 'alice', 800_000, NOW - 3 * DAY, 'CHEESECrypt key creation fee'),
        exec('gs:3', 'alice', 10_000, NOW - 3 * DAY, 'random'), // not a table row
        exec('gs:4', 'ram.chz', 10_000, FROM - 1), // older than the window
        exec('gs:5', 'ram.chz', 10_000, NOW - 60_000), // not final yet
      ],
      fromMs: FROM,
      settledMs: NOW - 10 * 60_000,
      coveredToMs: NOW - 10 * 60_000,
    })!;
    expect(built.rows).toEqual([
      { key: 'gs:1', account: 'ram.chz', units: 50_000, timeMs: NOW - 2 * DAY },
      { key: 'gs:2', account: 'crypt.cheese', units: 800_000, timeMs: NOW - 3 * DAY },
    ]);
    expect(built.coveredFromMs).toBe(FROM);
    expect(built.coveredToMs).toBe(NOW - 10 * 60_000);
    expect(validateRecentCache(JSON.parse(JSON.stringify(built)))).toEqual(built);
  });

  it('refuses a set it could not match again, rather than dropping part of it', () => {
    expect(buildRecentCache({
      executions: [exec('anon:1', 'ram.chz', 5, NOW - DAY)], fromMs: FROM, settledMs: NOW, coveredToMs: NOW,
    })).toBeNull();
  });

  it('gives the same table figures as the executions it was built from', () => {
    const executions = [
      exec('gs:1', 'ram.chz', 50_000, NOW - 2 * DAY),
      exec('gs:2', 'bob', 80, NOW - 12 * HOUR, 'CRYPTROOM1:{"i":"r"}'),
      exec('gs:3', 'cheesepowerz', 100, NOW - 20 * DAY),
    ];
    const built = buildRecentCache({ executions, fromMs: FROM, settledMs: NOW - HOUR, coveredToMs: NOW - HOUR })!;
    const figures = (list: NullExecution[]) => computeRowFigures({ checkpoint: null, executions: list, nowMs: NOW }).rows;
    expect(figures(cachedExecutions(built, FROM))).toEqual(figures(executions));
  });
});

describe('usableRecentCache', () => {
  it('accepts a cache that reaches back to the needed start and resumes six hours behind its covered point', () => {
    const c = cache();
    expect(usableRecentCache(c, FROM + DAY, NOW)).toBe(c);
    expect(resumeFromMs(c, FROM + DAY)).toBe(NOW - HOUR - OVERLAP_MS);
    // Rows that have left the window are not replayed.
    expect(cachedExecutions(cache({ rows: [{ key: 'gs:9', account: 'ram.chz', units: 1, timeMs: FROM }] }), FROM + DAY)).toEqual([]);
  });

  it('rejects one that starts too late, ends before the window, claims the future or used other counting rules', () => {
    expect(usableRecentCache(cache({ coveredFromMs: FROM + 1 }), FROM, NOW)).toBeNull();
    expect(usableRecentCache(cache({ coveredFromMs: FROM - 40 * DAY, coveredToMs: FROM }), FROM, NOW)).toBeNull();
    expect(usableRecentCache(cache({ coveredToMs: NOW + 1 }), FROM, NOW)).toBeNull();
    expect(usableRecentCache(cache({ rules: 'older rules' }), FROM, NOW)).toBeNull();
    expect(usableRecentCache(null, FROM, NOW)).toBeNull();
  });
});

describe('validateRecentCache', () => {
  it('rejects malformed stored data as a whole', () => {
    const row = cache().rows[0];
    expect(validateRecentCache(cache({ version: 99 }))).toBeNull();
    expect(validateRecentCache(cache({ rows: [row, row] }))).toBeNull(); // counted twice
    expect(validateRecentCache(cache({ rows: [{ ...row, account: 'alice' }] }))).toBeNull();
    expect(validateRecentCache(cache({ rows: [{ ...row, units: 1.5 }] }))).toBeNull();
    expect(validateRecentCache(cache({ rows: [{ ...row, units: 0 }] }))).toBeNull();
    expect(validateRecentCache(cache({ rows: [{ ...row, key: 'anon:3' }] }))).toBeNull();
    expect(validateRecentCache(cache({ coveredToMs: FROM - 1 }))).toBeNull();
    expect(validateRecentCache('nope')).toBeNull();
  });
});

describe('device storage', () => {
  beforeEach(() => resetRecentCacheMemory());

  it('returns what was saved after the page session copy is gone', async () => {
    expect(await loadRecentCache()).toBeNull();
    const c = cache();
    await saveRecentCache(c);
    resetRecentCacheMemory();
    expect(await loadRecentCache()).toEqual(c);
  });
});
