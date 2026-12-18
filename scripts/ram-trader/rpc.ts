/**
 * Network transport.
 *
 * Reads: `post` only reaches `/v1/chain/get_*` endpoints, and history lookups
 * are plain GETs, so they can be repeated and spread over nodes freely.
 *
 * Writes: `broadcastOnce` is the single place a signed transaction leaves this
 * computer. It makes one attempt at one node and never retries; whatever it
 * reports, the caller proves the outcome on chain before doing anything else.
 */

import { applyHealthOrder } from '../shared/herdcheck';
import { ChainError, parseInfo, type ChainPost } from './chain';
import type { SignedTx } from './signer';

// api.waxsweden.org is deliberately absent: it drops connections from the
// owner's network while HerdCheck still ranks it healthy, so every cycle would
// stall on it before rotating to a node that answers.
const ENDPOINTS = [
  'https://wax.eosusa.io',
  'https://wax.cryptolions.io',
  'https://wax.greymass.com',
  'https://wax.eosphere.io',
];
const HISTORY_ENDPOINTS = [
  'https://wax.eosusa.io',
  'https://wax.eosphere.io',
  'https://wax.cryptolions.io',
];
const TIMEOUT_MS = 12_000;
const BROADCAST_TIMEOUT_MS = 30_000;

export type BroadcastResult =
  | { status: 'accepted' }
  /** The node answered with an error. Still treated as unproven by the caller. */
  | { status: 'rejected'; message: string }
  | { status: 'unknown'; message: string };

export function postTo(endpoint: string): ChainPost {
  return async (path, body) => {
    if (!/^get_[a-z_]+$/.test(path)) throw new ChainError(`refusing a non-read request: ${path}`);
    const url = `${endpoint}/v1/chain/${path}`;
    const request = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    };
    let response: Response;
    try {
      response = await fetch(url, request);
    } catch {
      // Do not echo a raw exception: it can contain request data. Reads may
      // be retried, but transaction broadcasts must never use this path.
      throw new ChainError(`${new URL(endpoint).host}: ${path} connection failed or timed out`);
    }
    if (!response.ok) throw new ChainError(`${path} returned HTTP ${response.status}`);
    try {
      return await response.json() as unknown;
    } catch {
      throw new ChainError(`${new URL(endpoint).host}: ${path} response was interrupted or was not valid JSON`);
    }
  };
}

async function ordered(list: readonly string[], feature: 'chain-api' | 'hyperion-v2'): Promise<string[]> {
  const endpoints = [...list];
  await applyHealthOrder(endpoints, feature);
  return endpoints;
}

/**
 * Runs `read` against one node at a time, healthiest first, until one gives a
 * complete answer. Safe only because every request is a read.
 */
export async function withReadNode<T>(read: (post: ChainPost, endpoint: string) => Promise<T>, after?: string): Promise<T> {
  const failures: string[] = [];
  const endpoints = await ordered(ENDPOINTS, 'chain-api');
  const failedIndex = after === undefined ? -1 : endpoints.indexOf(after);
  const candidates = failedIndex < 0 ? endpoints : [...endpoints.slice(failedIndex + 1), ...endpoints.slice(0, failedIndex + 1)];
  for (const endpoint of candidates) {
    try {
      return await read(postTo(endpoint), endpoint);
    } catch (error) {
      failures.push(`${new URL(endpoint).host}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new ChainError(`No WAX node gave a complete answer.\n  ${failures.join('\n  ')}`);
}

/** The healthiest node that is on WAX mainnet and up to date. One cycle reads, signs and sends through it. */
export async function pickNode(now: () => number = Date.now, after?: string): Promise<string> {
  return withReadNode(async (post, endpoint) => {
    parseInfo(await post('get_info', {}), now());
    return endpoint;
  }, after);
}

/**
 * A read that tries `first` and then the other nodes. Used to confirm
 * outcomes: irreversible blocks are the same on every node, and a single node
 * may have pruned or briefly lack a block.
 */
export function fallbackPost(first: string): ChainPost {
  return async (path, body) => {
    let last: unknown;
    for (const endpoint of [first, ...ENDPOINTS.filter((item) => item !== first)]) {
      try {
        return await postTo(endpoint)(path, body);
      } catch (error) {
        last = error;
      }
    }
    throw last instanceof Error ? last : new ChainError(`${path} failed on every node`);
  };
}

/** History answers for one transaction from every history node that responds. */
export async function historyAnswers(txId: string): Promise<unknown[]> {
  if (!/^[0-9a-f]{64}$/.test(txId)) throw new ChainError('transaction ID is malformed');
  const answers: unknown[] = [];
  for (const endpoint of await ordered(HISTORY_ENDPOINTS, 'hyperion-v2')) {
    try {
      const response = await fetch(`${endpoint}/v2/history/get_transaction?id=${txId}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (response.ok) answers.push(await response.json() as unknown);
    } catch {
      // A history node that does not answer is simply not consulted.
    }
  }
  return answers;
}

function nodeMessage(json: unknown): string {
  const error = typeof json === 'object' && json !== null ? (json as { error?: unknown }).error : undefined;
  const details = typeof error === 'object' && error !== null ? (error as { details?: unknown }).details : undefined;
  const first = Array.isArray(details) ? details[0] : undefined;
  const message = typeof first === 'object' && first !== null ? (first as { message?: unknown }).message : undefined;
  const what = typeof error === 'object' && error !== null ? (error as { what?: unknown }).what : undefined;
  const text = typeof message === 'string' ? message : typeof what === 'string' ? what : 'no reason given';
  return text.replace(/[^\x20-\x7e]/g, ' ').slice(0, 240);
}

/** One attempt, one node, never retried. Never throws: every outcome is reported. */
export async function broadcastOnce(endpoint: string, tx: SignedTx): Promise<BroadcastResult> {
  let response: Response;
  let json: unknown;
  try {
    response = await fetch(`${endpoint}/v1/chain/send_transaction`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: tx.body,
      signal: AbortSignal.timeout(BROADCAST_TIMEOUT_MS),
    });
    json = await response.json();
  } catch {
    return { status: 'unknown', message: 'the node did not give a readable answer' };
  }
  const answer = json as { transaction_id?: unknown; processed?: { receipt?: { status?: unknown } }; error?: unknown };
  if (response.ok && answer.transaction_id === tx.txId && answer.processed?.receipt?.status === 'executed') {
    return { status: 'accepted' };
  }
  if (!response.ok && answer.error !== undefined) return { status: 'rejected', message: nodeMessage(json) };
  return { status: 'unknown', message: `the node answered HTTP ${response.status} without a clear result` };
}
