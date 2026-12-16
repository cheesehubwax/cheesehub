// Time-cursor reader for Hyperion `get_actions`, shared by the site and the
// monthly checkpoint builder (no app imports, so it runs under plain Bun).
//
// Why not `skip` paging alone: the indexers refuse `skip + limit` beyond
// 10,000 rows, and one of them (the only one holding full CHEESE history)
// caps `limit` at 100 and answers HTTP 500 to anything larger. This reader
// walks forward in time instead, shrinks its page size when a host asks, and
// reports per host whether the read was complete.

export interface CursorActionRecord {
  trx_id?: string;
  action_ordinal?: number;
  global_sequence?: number | string;
  '@timestamp'?: string;
  timestamp?: string;
  [key: string]: unknown;
}

export interface CursorResponse {
  ok: boolean;
  status: number;
  /** Parsed JSON body, or null when the body was not JSON. */
  body: unknown;
  /** Raw text of a failed response (may carry the host's page-size limit). */
  text?: string;
}

export type CursorFetch = (url: string, timeoutMs: number) => Promise<CursorResponse>;

export interface HostRead<T> {
  host: string;
  /** True only when every page arrived and the host's own row count was met. */
  complete: boolean;
  error?: string;
  /** True when the host ran out of its time budget (it may still be healthy). */
  timedOut: boolean;
  actions: T[];
  /** Newest block time the host says it has indexed, in ms, or null when not reported. */
  lastIndexedMs: number | null;
  /** Rows the host said match the query, when it gave an exact figure. */
  expectedTotal: number | null;
  requests: number;
}

export interface CursorReadOptions {
  hosts: readonly string[];
  /** Querystring for /v2/history/get_actions without sort, limit, skip, after or before. */
  query: string;
  /** Inclusive start, ms. 0 reads from the beginning. */
  fromMs: number;
  /** Exclusive end, ms. Omit to read up to the present. */
  toMs?: number;
  pageSize?: number;
  /** Time budget per host for the whole read. */
  timeoutMs?: number;
  /** Extra attempts per request after a failure (rate limits, hiccups). */
  retries?: number;
  retryDelayMs?: number;
  /** Hosts read at the same time. */
  concurrency?: number;
  fetchPage?: CursorFetch;
}

const DEFAULT_PAGE = 1000;
const SMALLEST_PAGE = 10;
const RESULT_WINDOW = 10_000;

function recordTimeMs(action: CursorActionRecord): number {
  const value = action['@timestamp'] || action.timestamp;
  if (!value) return 0;
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function recordId(action: CursorActionRecord, fallback: string): string {
  if (action.global_sequence !== undefined && action.global_sequence !== null) return `gs:${action.global_sequence}`;
  if (action.trx_id) return `tx:${action.trx_id}:${action.action_ordinal ?? 0}`;
  return fallback;
}

async function cursorFetch(url: string, timeoutMs: number, responseTimeoutMs?: number): Promise<CursorResponse> {
  if (timeoutMs <= 0) throw new DeadlineError();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  // A host that sends nothing at all is given up on early; one that has begun
  // answering keeps the whole budget, however long its body takes to arrive.
  const silence = responseTimeoutMs !== undefined && responseTimeoutMs < timeoutMs
    ? setTimeout(() => controller.abort(), responseTimeoutMs)
    : null;
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (silence) clearTimeout(silence);
    const text = await response.text();
    let body: unknown = null;
    try { body = JSON.parse(text); } catch { /* not JSON: an error page */ }
    return { ok: response.ok, status: response.status, body, text: response.ok ? undefined : text.slice(0, 300) };
  } catch (error) {
    if (controller.signal.aborted) throw new DeadlineError();
    throw error;
  } finally {
    clearTimeout(timer);
    if (silence) clearTimeout(silence);
  }
}

export const defaultCursorFetch: CursorFetch = (url, timeoutMs) => cursorFetch(url, timeoutMs);

/**
 * A fetch that also stops waiting on a host whose response has not started
 * within `responseTimeoutMs`. Without it one unresponsive host holds a read
 * open for the full time budget after every other host has finished.
 */
export function cursorFetchWithin(responseTimeoutMs: number): CursorFetch {
  return (url, timeoutMs) => cursorFetch(url, timeoutMs, responseTimeoutMs);
}

export class DeadlineError extends Error {
  constructor() { super('Hyperion host ran out of time'); }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The page size a host demands in its "limit too big, maximum: N" refusal, or null. */
export function demandedPageSize(response: CursorResponse): number | null {
  const haystack = `${response.text ?? ''} ${
    response.body && typeof response.body === 'object' ? String((response.body as { message?: unknown }).message ?? '') : ''
  }`;
  const match = /limit too big[^0-9]*(\d+)/i.exec(haystack);
  if (!match) return null;
  const size = Number(match[1]);
  return Number.isInteger(size) && size >= 1 ? size : null;
}

async function readHost<T extends CursorActionRecord>(
  host: string,
  options: Required<Pick<CursorReadOptions, 'query' | 'fromMs' | 'pageSize' | 'timeoutMs' | 'retries' | 'retryDelayMs' | 'fetchPage'>> & { toMs?: number },
): Promise<HostRead<T>> {
  const found = new Map<string, T>();
  const result: HostRead<T> = {
    host, complete: false, timedOut: false, actions: [], lastIndexedMs: null, expectedTotal: null, requests: 0,
  };
  const deadline = Date.now() + options.timeoutMs;
  const separator = options.query.startsWith('?') ? '' : '?';
  const base = `${host.replace(/\/+$/, '')}/v2/history/get_actions${separator}${options.query}&sort=asc`;
  // Block times are multiples of 500 ms, so a 1 ms margin makes both bounds
  // behave the same whether a host treats them as inclusive or exclusive.
  const before = options.toMs !== undefined ? `&before=${new Date(options.toMs).toISOString()}` : '';
  let size = options.pageSize;
  let cursor = options.fromMs;
  let skip = 0;
  let anonymous = 0;

  try {
    for (;;) {
      const after = cursor > 0 ? `&after=${new Date(cursor - 1).toISOString()}` : '';
      const url = `${base}&limit=${size}${skip ? `&skip=${skip}` : ''}${after}${before}`;
      let response: CursorResponse | null = null;
      let failure: unknown = null;
      for (let attempt = 0; attempt <= options.retries; attempt++) {
        try {
          result.requests += 1;
          response = await options.fetchPage(url, deadline - Date.now());
          if (response.ok || demandedPageSize(response) !== null) break;
          failure = new Error(`HTTP ${response.status}`);
        } catch (error) {
          if (error instanceof DeadlineError) throw error;
          failure = error;
        }
        response = null;
        if (attempt < options.retries) await sleep(options.retryDelayMs * (attempt + 1));
      }
      if (!response) throw failure ?? new Error('No response');

      if (!response.ok) {
        const demanded = demandedPageSize(response);
        if (demanded === null || demanded >= size || demanded < SMALLEST_PAGE) throw new Error(`HTTP ${response.status}`);
        // Start this cursor position again with the smaller page.
        size = demanded;
        skip = 0;
        continue;
      }

      const body = response.body as {
        actions?: T[];
        total?: { value?: number; relation?: string };
        last_indexed_block_time?: string;
      } | null;
      if (!body || !Array.isArray(body.actions)) throw new Error('Unexpected answer');
      const indexed = body.last_indexed_block_time
        ? recordTimeMs({ timestamp: body.last_indexed_block_time })
        : 0;
      // Hosts sit behind several backends; the freshest answer speaks for the host.
      if (indexed > 0 && (result.lastIndexedMs === null || indexed > result.lastIndexedMs)) result.lastIndexedMs = indexed;
      if (result.expectedTotal === null && cursor === options.fromMs && skip === 0
        && body.total?.relation === 'eq' && Number.isInteger(body.total.value)) {
        result.expectedTotal = body.total.value as number;
      }

      const page = body.actions;
      let newest = 0;
      for (const action of page) {
        const id = recordId(action, `anon:${anonymous++}`);
        if (!found.has(id)) found.set(id, action);
        const time = recordTimeMs(action);
        if (time > newest) newest = time;
      }
      if (page.length < size) break;

      if (newest > cursor) {
        // Re-read from the newest block seen: rows of that block which fell
        // past the page edge come back at the start of the next page.
        cursor = newest;
        skip = 0;
      } else {
        // A whole page inside one block: page within it.
        skip += size;
        if (skip + size > RESULT_WINDOW) throw new Error('Too many rows in a single block');
      }
    }
    result.complete = result.expectedTotal === null || found.size >= result.expectedTotal;
    if (!result.complete) result.error = `Host returned ${found.size} of ${result.expectedTotal} rows`;
  } catch (error) {
    result.timedOut = error instanceof DeadlineError;
    result.error = error instanceof Error ? error.message : String(error);
  }
  result.actions = [...found.values()];
  return result;
}

/**
 * Reads the actions matching `query` from `fromMs` onward on every host.
 * Never throws: each host reports its own outcome, and rows from a host that
 * failed part-way are still returned (a thin host can only add rows to a
 * union keyed by on-chain identity, never remove them).
 */
export async function readActionsSince<T extends CursorActionRecord = CursorActionRecord>(
  options: CursorReadOptions,
): Promise<HostRead<T>[]> {
  const settings = {
    query: options.query,
    fromMs: Math.max(0, options.fromMs),
    toMs: options.toMs,
    pageSize: options.pageSize ?? DEFAULT_PAGE,
    timeoutMs: options.timeoutMs ?? 20_000,
    retries: options.retries ?? 0,
    retryDelayMs: options.retryDelayMs ?? 1_500,
    fetchPage: options.fetchPage ?? defaultCursorFetch,
  };
  const hosts = [...options.hosts];
  const results: HostRead<T>[] = new Array(hosts.length);
  let next = 0;
  const worker = async () => {
    while (next < hosts.length) {
      const i = next++;
      results[i] = await readHost<T>(hosts[i], settings);
    }
  };
  const lanes = Math.max(1, Math.min(options.concurrency ?? hosts.length, hosts.length));
  await Promise.all(Array.from({ length: lanes }, worker));
  return results;
}
