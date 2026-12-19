import { describe, it, expect } from 'vitest';
import {
  CHEESE_UNITS,
  CRYPT_MEMO_EXACT,
  CRYPT_MEMO_PREFIXES,
  CRYPT_ROUTER,
  DAY_MS,
  advanceCheckpoint,
  bucketByMonth,
  cheeseUnits,
  collectExecutions,
  computeRowFigures,
  diffMonths,
  isCryptNullMemo,
  liveReadStartMs,
  requireCompleteReads,
  sameMonths,
  validateCheckpoint,
  type NullActionRecord,
  type NullCheckpoint,
  type NullExecution,
} from '../lib/nullBreakdownCore';
import { FEE_MEMO, KEY_CREATION_MEMO, KEY_PREFIX, LEGACY_KEY_PREFIX, CRYPT_ROUTER_ACCOUNT } from '../lib/cheeseCrypt';
import { ROOM_PREFIX } from '../lib/cryptRooms';
import { HIDE_PREFIX } from '../lib/cryptRoomDenylist';
import { REPORT_PREFIX } from '../lib/cryptRoomReports';

const NOV = Date.UTC(2026, 10, 1);
const DEC = Date.UTC(2026, 11, 1);
const JAN = Date.UTC(2027, 0, 1);

let seq = 1000;
/** One indexed transfer to eosio.null; `copies` > 1 mimics Hyperion merging identical transfers. */
function record(from: string, cheese: number, timeMs: number, opts: { memo?: string; copies?: number; to?: string } = {}): NullActionRecord {
  const receipts = [];
  const first = seq;
  for (let i = 0; i < (opts.copies ?? 1); i++) {
    receipts.push({ receiver: 'cheeseburger', global_sequence: seq++ });
    receipts.push({ receiver: from, global_sequence: seq++ });
    receipts.push({ receiver: 'eosio.null', global_sequence: seq++ });
  }
  return {
    global_sequence: first,
    '@timestamp': new Date(timeMs).toISOString().replace('Z', ''),
    act: {
      account: 'cheeseburger',
      name: 'transfer',
      data: { from, to: opts.to ?? 'eosio.null', quantity: `${cheese.toFixed(4)} CHEESE`, memo: opts.memo ?? '' },
    },
    receipts,
  };
}
const execs = (records: NullActionRecord[]): NullExecution[] => [...collectExecutions(records).values()];
const build = (records: NullActionRecord[], cutoffMs: number, previous: NullCheckpoint | null = null, extra = 0) => {
  const executions = execs(records);
  const indexed = (previous?.allSenders ?? 0) + executions.reduce((s, e) => s + e.units, 0);
  return advanceCheckpoint({
    previous, executions, cutoffMs, builtAtMs: cutoffMs + DAY_MS,
    chainBalanceUnits: indexed + (previous?.audit.unindexedUnits ?? 0) + extra,
  });
};

describe('counting rules', () => {
  it('counts xCHEESE nulls separately, not transfers into its liquidity pool', () => {
    const { rows } = computeRowFigures({ checkpoint: null, nowMs: DEC + DAY_MS, executions: execs([
      record('xcheeseliqst', 0.05, DEC + 1000),
      record('xcheeseliqst', 2, DEC + 2000, { to: 'alice' }),
      record('rambo.chz', 7, DEC + 3000, { to: 'xcheeseliqst' }),
      record('rambo.chz', 3, DEC + 4000),
    ]) });
    expect(rows.find((r) => r.contract === 'xcheeseliqst')).toMatchObject({
      displayName: 'xCHEESE', amount: 0.05, amount24h: 0.05, amount7d: 0.05, amount30d: 0.05,
    });
    expect(rows.find((r) => r.contract === 'rambo.chz')?.amount).toBe(3);
  });

  it('counts only RAMbot transfers to eosio.null and keeps ram.chz separate', () => {
    const { rows } = computeRowFigures({ checkpoint: null, nowMs: DEC + DAY_MS, executions: execs([
      record('rambo.chz', 12.5, DEC + 1000),
      record('rambo.chz', 7, DEC + 2000, { to: 'xcheeseliqst' }),
      record('ram.chz', 3, DEC + 3000),
    ]) });
    expect(rows.find((r) => r.contract === 'rambo.chz')).toMatchObject({
      displayName: 'RAMbot', amount: 12.5, amount24h: 12.5, amount7d: 12.5, amount30d: 12.5,
    });
    expect(rows.find((r) => r.contract === 'ram.chz')?.amount).toBe(3);
  });

  it('keeps the CHEESECrypt memo labels in step with the messenger constants', () => {
    expect([...CRYPT_MEMO_EXACT].sort()).toEqual([FEE_MEMO, KEY_CREATION_MEMO, 'GPK messaging fee'].sort());
    expect([...CRYPT_MEMO_PREFIXES].sort()).toEqual(
      [KEY_PREFIX, LEGACY_KEY_PREFIX, ROOM_PREFIX, HIDE_PREFIX, REPORT_PREFIX].sort(),
    );
    expect(CRYPT_ROUTER).toBe(CRYPT_ROUTER_ACCOUNT);
    expect(isCryptNullMemo('CRYPTROOM1:{"i":"r"}')).toBe(true);
    expect(isCryptNullMemo('random')).toBe(false);
  });

  it('reads amounts as exact integer units and rejects anything that is not CHEESE', () => {
    expect(cheeseUnits('1.2500 CHEESE')).toBe(12500);
    expect(cheeseUnits('0.0001 CHEESE')).toBe(1);
    expect(cheeseUnits('54039.4160 CHEESE')).toBe(540394160);
    expect(cheeseUnits('1.0000 WAX')).toBe(0);
    expect(cheeseUnits('1.00000 CHEESE')).toBe(0);
    expect(cheeseUnits(5)).toBe(0);
  });

  it('counts every execution of a merged record (three identical 1 CHEESE transfers are 3 CHEESE)', () => {
    const list = execs([record('cheesepowerz', 1, NOV + 1000, { copies: 3 })]);
    expect(list).toHaveLength(3);
    expect(list.reduce((s, e) => s + e.units, 0)).toBe(3 * CHEESE_UNITS);
  });

  it('never double counts when one provider merged a record and another did not', () => {
    const merged = record('cheesepowerz', 1, NOV + 1000, { copies: 2 });
    const [a, , , b] = merged.receipts!;
    const split: NullActionRecord[] = [a, b].map((r) => ({
      ...merged, global_sequence: r.global_sequence, receipts: [r],
    }));
    const list = execs([merged, ...split]);
    expect(list).toHaveLength(2);
  });

  it('ignores transfers that do not go to eosio.null', () => {
    expect(execs([record('cheesebannad', 5, NOV, { to: 'xcheeseliqst' })])).toHaveLength(0);
  });
});

describe('checkpoint', () => {
  it('extends checkpoints from before RAMbot existed without changing or mutating their totals', () => {
    const old = build([record('ram.chz', 3, NOV + 1000)], DEC);
    delete old.contracts['rambo.chz'];
    const accepted = validateCheckpoint(old, DEC + DAY_MS)!;
    expect(accepted).not.toBeNull();
    expect(accepted.contracts['rambo.chz']).toEqual({ total: 0, firstSeen: null });
    expect(old.contracts['rambo.chz']).toBeUndefined();
    expect(accepted.allSenders).toBe(old.allSenders);
    const { rows } = computeRowFigures({ checkpoint: accepted, nowMs: DEC + 20 * DAY_MS,
      executions: execs([record('rambo.chz', 5, DEC + 12 * DAY_MS)]) });
    expect(rows.find((r) => r.contract === 'rambo.chz')?.amount).toBe(5);
  });

  it('rejects a missing RAMbot baseline after its creation or a contradictory earlier aggregate', () => {
    const later = build([record('rambo.chz', 5, DEC + 12 * DAY_MS)], JAN);
    delete later.contracts['rambo.chz'];
    expect(validateCheckpoint(later, JAN + DAY_MS)).toBeNull();
    const inconsistent = build([record('rambo.chz', 5, NOV + DAY_MS)], DEC);
    delete inconsistent.contracts['rambo.chz'];
    expect(validateCheckpoint(inconsistent, DEC + DAY_MS)).toBeNull();
  });

  const history = [
    record('cheesenftwax', 100, NOV - 40 * DAY_MS),
    record('cheesenftwax', 50, NOV + 5 * DAY_MS),
    record('alice', 2, NOV + 6 * DAY_MS, { memo: 'CHEESECrypt messaging fee' }),
    record('louie', 11.11, NOV + 7 * DAY_MS),
    record('cheesepowerz', 1, NOV + 8 * DAY_MS, { copies: 4 }),
    record('ram.chz', 7, DEC + 3 * DAY_MS),
    record('cheesenftwax', 20, DEC + 4 * DAY_MS),
  ];

  it('records totals strictly before the cutoff, with no account names for user legs', () => {
    const cp = build(history, DEC);
    expect(cp.contracts.cheesenftwax.total).toBe(150 * CHEESE_UNITS);
    expect(cp.contracts.cheesepowerz.total).toBe(4 * CHEESE_UNITS);
    expect(cp.contracts[CRYPT_ROUTER].total).toBe(2 * CHEESE_UNITS);
    expect(cp.contracts['ram.chz']).toEqual({ total: 0, firstSeen: null });
    expect(cp.allSenders).toBe(Math.round(167.11 * CHEESE_UNITS));
    expect(JSON.stringify(cp)).not.toContain('alice');
    expect(JSON.stringify(cp)).not.toContain('louie');
    expect(validateCheckpoint(cp, DEC + DAY_MS)).not.toBeNull();
  });

  it('advancing month by month equals building once from the start', () => {
    const toNov = build(history.filter((r) => Date.parse(`${r['@timestamp']}Z`) < NOV + 30 * DAY_MS), NOV);
    const after = history.filter((r) => Date.parse(`${r['@timestamp']}Z`) >= NOV);
    const stepped = build(after, DEC, toNov);
    const direct = build(history, DEC);
    expect(stepped.contracts).toEqual(direct.contracts);
    expect(stepped.allSenders).toBe(direct.allSenders);
    expect(stepped.months).toEqual(direct.months);
  });

  it('counts a null exactly on the cutoff second once: in the newer span, not the checkpoint', () => {
    const onCutoff = [record('cheesebannad', 10, DEC - 500), record('cheesebannad', 3, DEC)];
    const cp = build(onCutoff, DEC);
    expect(cp.contracts.cheesebannad.total).toBe(10 * CHEESE_UNITS);
    const { rows } = computeRowFigures({ checkpoint: cp, executions: execs(onCutoff), nowMs: DEC + DAY_MS });
    expect(rows.find((r) => r.contract === 'cheesebannad')!.amount).toBeCloseTo(13, 4);
  });

  it('checkpoint plus recent nulls equals a full read', () => {
    const now = DEC + 10 * DAY_MS;
    const cp = build(history, DEC);
    const start = liveReadStartMs(cp, now);
    const recent = history.filter((r) => Date.parse(`${r['@timestamp']}Z`) >= start);
    const withCheckpoint = computeRowFigures({ checkpoint: cp, executions: execs(recent), nowMs: now }).rows;
    const full = computeRowFigures({ checkpoint: null, executions: execs(history), nowMs: now }).rows;
    expect(withCheckpoint).toEqual(full);
  });

  it('rolling columns are right when the 30-day window starts before the checkpoint', () => {
    const now = DEC + 10 * DAY_MS; // window starts 11 Nov, before the 1 Dec cutoff
    const cp = build(history, DEC);
    expect(liveReadStartMs(cp, now)).toBe(now - 30 * DAY_MS);
    const recent = history.filter((r) => Date.parse(`${r['@timestamp']}Z`) >= liveReadStartMs(cp, now));
    const row = computeRowFigures({ checkpoint: cp, executions: execs(recent), nowMs: now }).rows
      .find((r) => r.contract === 'cheesenftwax')!;
    expect(row.amount30d).toBeCloseTo(20, 4); // 5 Nov is outside the window
    expect(row.amount7d).toBeCloseTo(20, 4);
    expect(row.amount).toBeCloseTo(170, 4); // 150 in the checkpoint + 20 after it
  });

  it('rolling columns are right when the 30-day window starts after the checkpoint', () => {
    const now = DEC + 45 * DAY_MS; // a missed month: checkpoint is older than the window
    const cp = build(history, DEC);
    expect(liveReadStartMs(cp, now)).toBe(DEC);
    const recent = history.filter((r) => Date.parse(`${r['@timestamp']}Z`) >= DEC);
    const row = computeRowFigures({ checkpoint: cp, executions: execs(recent), nowMs: now }).rows
      .find((r) => r.contract === 'cheesenftwax')!;
    expect(row.amount30d).toBe(0); // 5 Dec is 41 days back
    expect(row.amount).toBeCloseTo(170, 4);
  });

  it('rejects damaged or inconsistent checkpoints so readers fall back to a full read', () => {
    const cp = build(history, DEC);
    const now = DEC + DAY_MS;
    expect(validateCheckpoint(null, now)).toBeNull();
    expect(validateCheckpoint({ ...cp, version: 2 }, now)).toBeNull();
    expect(validateCheckpoint({ ...cp, cutoff: new Date(DEC + 1000).toISOString() }, now)).toBeNull();
    expect(validateCheckpoint({ ...cp, cutoff: new Date(JAN).toISOString() }, now)).toBeNull();
    const lower = structuredClone(cp);
    lower.contracts.cheesenftwax.total -= 1;
    expect(validateCheckpoint(lower, now)).toBeNull();
    const missing = structuredClone(cp);
    delete (missing.contracts as Record<string, unknown>)['ram.chz'];
    expect(validateCheckpoint(missing, now)).toBeNull();
    const negative = structuredClone(cp);
    negative.months[0].allSenders = -5;
    expect(validateCheckpoint(negative, now)).toBeNull();
  });
});

describe('builder safety rules', () => {
  const base = [record('cheesenftwax', 100, NOV + DAY_MS)];

  it('refuses a read any host did not complete, or that is not indexed past the cutoff', () => {
    const ok = { host: 'a', complete: true, lastIndexedMs: DEC + DAY_MS };
    expect(() => requireCompleteReads([ok, ok], DEC)).not.toThrow();
    expect(() => requireCompleteReads([ok, { ...ok, host: 'b', complete: false, error: 'HTTP 429' }], DEC)).toThrow(/did not complete/);
    expect(() => requireCompleteReads([ok, { ...ok, host: 'b', lastIndexedMs: DEC - 1 }], DEC)).toThrow(/indexed far enough/);
    expect(() => requireCompleteReads([{ ...ok, lastIndexedMs: null }], DEC)).toThrow();
    expect(() => requireCompleteReads([], DEC)).toThrow();
  });

  it('detects two reads that disagree', () => {
    const a = bucketByMonth(execs([record('ram.chz', 5, NOV + DAY_MS), record('ram.chz', 6, NOV + 2 * DAY_MS)]), NOV, DEC);
    const b = bucketByMonth(execs([record('ram.chz', 5, NOV + DAY_MS)]), NOV, DEC);
    expect(sameMonths(a, a)).toBe(true);
    expect(sameMonths(a, b)).toBe(false);
  });

  it('refuses when the indexers show more than eosio.null holds (double counting)', () => {
    expect(() => build(base, DEC, null, -1)).toThrow(/exceed/);
  });

  it('refuses when the unindexed remainder grows: a record since the last checkpoint is missing', () => {
    const cp = build(base, DEC, null, 5);
    expect(cp.audit.unindexedUnits).toBe(5);
    const next = [record('cheesenftwax', 10, DEC + DAY_MS)];
    expect(() => build(next, JAN, cp, 1)).toThrow(/missing records/);
    expect(build(next, JAN, cp, 0).contracts.cheesenftwax.total).toBe(110 * CHEESE_UNITS);
    // A gap an indexer later filled may shrink.
    expect(build(next, JAN, cp, -3).audit.unindexedUnits).toBe(2);
  });

  it('refuses to re-add history from before the previous checkpoint, so totals only grow', () => {
    const cp = build(base, DEC);
    expect(() => build([record('cheesenftwax', 1, NOV + 2 * DAY_MS)], JAN, cp)).toThrow(/before the previous checkpoint/);
    expect(() => build([], DEC, cp)).toThrow(/later than the previous/);
    const next = build([], JAN, cp);
    expect(next.contracts.cheesenftwax.total).toBe(cp.contracts.cheesenftwax.total);
    expect(next.months).toHaveLength(cp.months.length + 1);
  });

  it('refuses a first checkpoint with no history and a cutoff that is not a month start', () => {
    expect(() => build([], DEC)).toThrow(/No history/);
    expect(() => build(base, DEC + 1000)).toThrow(/start of a UTC month/);
  });

  it('reports what a full re-read found differently', () => {
    const cp = build(base, DEC);
    const fresh = bucketByMonth(execs([...base, record('cheesenftwax', 4, NOV + 3 * DAY_MS)]), 0, DEC);
    expect(diffMonths(cp.months, cp.months)).toEqual([]);
    expect(diffMonths(cp.months, fresh).join('\n')).toMatch(/2026-11 cheesenftwax: stored 100, re-read 104/);
  });
});
