/**
 * Network transport for read-only chain access. Nothing here can sign or
 * broadcast: `post` only reaches `/v1/chain/get_*` read endpoints.
 */

import { applyHealthOrder } from '../shared/herdcheck';
import { ChainError, type ChainPost } from './chain';

const ENDPOINTS = [
  'https://api.waxsweden.org',
  'https://wax.eosusa.io',
  'https://wax.cryptolions.io',
  'https://wax.greymass.com',
  'https://wax.eosphere.io',
];
const TIMEOUT_MS = 12_000;

function postTo(endpoint: string): ChainPost {
  return async (path, body) => {
    if (!/^get_[a-z_]+$/.test(path)) throw new ChainError(`refusing a non-read request: ${path}`);
    const response = await fetch(`${endpoint}/v1/chain/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new ChainError(`${path} returned HTTP ${response.status}`);
    return await response.json() as unknown;
  };
}

/**
 * Runs `read` against one node at a time, healthiest first, until one gives a
 * complete answer. Safe only because every request is a read.
 */
export async function withReadNode<T>(read: (post: ChainPost, endpoint: string) => Promise<T>): Promise<T> {
  const endpoints = [...ENDPOINTS];
  await applyHealthOrder(endpoints, 'chain-api');
  const failures: string[] = [];
  for (const endpoint of endpoints) {
    try {
      return await read(postTo(endpoint), endpoint);
    } catch (error) {
      failures.push(`${new URL(endpoint).host}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new ChainError(`No WAX node gave a complete answer.\n  ${failures.join('\n  ')}`);
}
