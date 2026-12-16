import { describe, it, expect, vi, afterEach } from 'vitest';
import { readActionsSince, demandedPageSize, cursorFetchWithin, DeadlineError, type CursorFetch } from '../lib/hyperionCursor';

const T0 = Date.UTC(2026, 10, 1);
const stamp = (ms: number) => new Date(ms).toISOString().replace('Z', '');
const rows = (count: number, stepMs = 500, start = T0) =>
  Array.from({ length: count }, (_, i) => ({ global_sequence: i + 1, '@timestamp': stamp(start + i * stepMs) }));

/** A fake indexer over `all`, honouring after/before/limit/skip and an optional page cap. */
function host(all: { global_sequence: number; '@timestamp': string }[], opts: { maxLimit?: number; exclusive?: boolean; lie?: number } = {}) {
  const urls: string[] = [];
  const fetchPage: CursorFetch = async (url) => {
    urls.push(url);
    const q = new URL(url).searchParams;
    const limit = Number(q.get('limit'));
    if (opts.maxLimit && limit > opts.maxLimit) {
      return { ok: false, status: 500, body: { message: `limit too big, maximum: ${opts.maxLimit}` }, text: '' };
    }
    const after = q.get('after') ? Date.parse(q.get('after')!) : -Infinity;
    const before = q.get('before') ? Date.parse(q.get('before')!) : Infinity;
    const time = (r: { '@timestamp': string }) => Date.parse(`${r['@timestamp']}Z`);
    const match = all.filter((r) => (opts.exclusive ? time(r) > after && time(r) < before : time(r) >= after && time(r) <= before));
    const skip = Number(q.get('skip') ?? 0);
    return {
      ok: true, status: 200,
      body: {
        actions: match.slice(skip, skip + limit),
        total: { value: match.length + (opts.lie ?? 0), relation: 'eq' },
        last_indexed_block_time: stamp(T0 + 86_400_000),
      },
    };
  };
  return { fetchPage, urls };
}

describe('readActionsSince', () => {
  it('reads every row across pages without using deep skip', async () => {
    const h = host(rows(2500));
    const [read] = await readActionsSince({ hosts: ['https://h'], query: 'a=b', fromMs: T0, pageSize: 1000, fetchPage: h.fetchPage });
    expect(read.complete).toBe(true);
    expect(read.actions).toHaveLength(2500);
    expect(read.expectedTotal).toBe(2500);
    expect(h.urls.every((u) => !u.includes('skip='))).toBe(true);
    expect(read.lastIndexedMs).toBe(T0 + 86_400_000);
  });

  it('gets the same rows whether the host treats the time bounds as inclusive or exclusive', async () => {
    for (const exclusive of [false, true]) {
      const h = host(rows(350), { exclusive });
      const [read] = await readActionsSince({ hosts: ['https://h'], query: 'a=b', fromMs: T0, pageSize: 100, fetchPage: h.fetchPage });
      expect(read.complete).toBe(true);
      expect(read.actions).toHaveLength(350);
    }
  });

  it('shrinks its page when a host caps the limit, instead of failing', async () => {
    const h = host(rows(450), { maxLimit: 100 });
    const [read] = await readActionsSince({ hosts: ['https://h'], query: 'a=b', fromMs: T0, pageSize: 1000, fetchPage: h.fetchPage });
    expect(read.complete).toBe(true);
    expect(read.actions).toHaveLength(450);
    expect(demandedPageSize({ ok: false, status: 500, body: null, text: '{"message":"limit too big, maximum: 100"}' })).toBe(100);
  });

  it('pages inside a single block that holds more rows than one page', async () => {
    const h = host(rows(250, 0)); // all in the same block
    const [read] = await readActionsSince({ hosts: ['https://h'], query: 'a=b', fromMs: T0, pageSize: 100, fetchPage: h.fetchPage });
    expect(read.complete).toBe(true);
    expect(read.actions).toHaveLength(250);
  });

  it('marks a host incomplete when it returns fewer rows than it says exist', async () => {
    const h = host(rows(40), { lie: 5 });
    const [read] = await readActionsSince({ hosts: ['https://h'], query: 'a=b', fromMs: T0, fetchPage: h.fetchPage });
    expect(read.complete).toBe(false);
    expect(read.actions).toHaveLength(40);
  });

  it('keeps rows already read when a later page fails, and reports the host incomplete', async () => {
    const good = host(rows(300));
    let calls = 0;
    const flaky: CursorFetch = async (url, t) => {
      calls += 1;
      if (calls > 2) return { ok: false, status: 429, body: null, text: 'Too Many Requests' };
      return good.fetchPage(url, t);
    };
    const [read] = await readActionsSince({ hosts: ['https://h'], query: 'a=b', fromMs: T0, pageSize: 100, fetchPage: flaky });
    expect(read.complete).toBe(false);
    expect(read.timedOut).toBe(false);
    expect(read.error).toBe('HTTP 429');
    expect(read.actions.length).toBeGreaterThanOrEqual(100);
  });

  it('retries a failed request when asked to, and flags a host that ran out of time', async () => {
    const good = host(rows(50));
    let failures = 1;
    const once: CursorFetch = async (url, t) => {
      if (failures-- > 0) return { ok: false, status: 502, body: null, text: '' };
      return good.fetchPage(url, t);
    };
    const [retried] = await readActionsSince({ hosts: ['https://h'], query: 'a=b', fromMs: T0, retries: 1, retryDelayMs: 1, fetchPage: once });
    expect(retried.complete).toBe(true);

    const slow: CursorFetch = async () => { throw new DeadlineError(); };
    const [late] = await readActionsSince({ hosts: ['https://h'], query: 'a=b', fromMs: T0, fetchPage: slow });
    expect(late.complete).toBe(false);
    expect(late.timedOut).toBe(true);
  });

  it('bounds the read with an end time and reports each host separately', async () => {
    const all = rows(100, 60_000);
    const a = host(all);
    const reads = await readActionsSince({
      hosts: ['https://a', 'https://b'], query: 'a=b', fromMs: T0 + 10 * 60_000, toMs: T0 + 20 * 60_000,
      fetchPage: async (url, t) => (url.startsWith('https://b') ? { ok: false, status: 403, body: null, text: '' } : a.fetchPage(url, t)),
    });
    expect(reads.map((r) => r.complete)).toEqual([true, false]);
    expect(reads[0].actions).toHaveLength(11); // minutes 10..20; callers drop the row on the end bound
  });
});

describe('cursorFetchWithin', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** A fetch that only ever ends when its request is aborted. */
  const untilAborted = (signal: AbortSignal) =>
    new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));

  it('gives up on a host that never starts answering, long before the read budget ends', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', (_url: string, init: { signal: AbortSignal }) => untilAborted(init.signal));
    const [[read]] = await Promise.all([
      readActionsSince({ hosts: ['https://silent'], query: 'a=b', fromMs: T0, timeoutMs: 20_000, fetchPage: cursorFetchWithin(6_000) }),
      vi.advanceTimersByTimeAsync(6_000),
    ]);
    expect(read.timedOut).toBe(true);
    expect(read.complete).toBe(false);
  });

  it('keeps waiting for a host that has started answering', async () => {
    vi.useFakeTimers();
    const body = JSON.stringify({ actions: rows(3), total: { value: 3, relation: 'eq' } });
    vi.stubGlobal('fetch', async () => ({
      ok: true, status: 200,
      text: () => new Promise<string>((resolve) => setTimeout(() => resolve(body), 10_000)),
    }));
    const [[read]] = await Promise.all([
      readActionsSince({ hosts: ['https://slow'], query: 'a=b', fromMs: T0, timeoutMs: 20_000, fetchPage: cursorFetchWithin(6_000) }),
      vi.advanceTimersByTimeAsync(10_000),
    ]);
    expect(read.complete).toBe(true);
    expect(read.actions).toHaveLength(3);
  });
});
