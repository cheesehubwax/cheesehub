import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { ChainError } from './chain';
import { broadcastOnce, fallbackPost, historyAnswers, postTo, withReadNode } from './rpc';

afterEach(() => { fetchSpy?.mockRestore(); fetchSpy = undefined; });
let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, 'fetch'>> | undefined;
const FIRST = 'https://wax.eosusa.io';
const SECOND = 'https://wax.cryptolions.io';

function mockFetch(handler: (url: string) => Promise<Response>) {
  fetchSpy = spyOn(globalThis, 'fetch').mockImplementation((input) => handler(String(input)));
}

describe('read transport recovery', () => {
  test('ECONNRESET becomes a safe ChainError, without echoing the exception', async () => {
    mockFetch(async () => { throw new TypeError('ECONNRESET private-request-data'); });
    await expect(postTo(FIRST)('get_account', {})).rejects.toBeInstanceOf(ChainError);
    await expect(postTo(FIRST)('get_account', {})).rejects.toThrow('get_account connection failed or timed out');
    try { await postTo(FIRST)('get_account', {}); } catch (error) {
      expect(String(error)).not.toContain('private-request-data');
    }
  });

  test('timeouts, unreadable JSON and interrupted bodies become ChainErrors', async () => {
    mockFetch(async () => { throw new DOMException('timeout', 'TimeoutError'); });
    await expect(postTo(FIRST)('get_info', {})).rejects.toBeInstanceOf(ChainError);
    mockFetch(async () => new Response('not JSON'));
    await expect(postTo(FIRST)('get_info', {})).rejects.toThrow('not valid JSON');
    mockFetch(async () => new Response(new ReadableStream({ start(controller) { controller.error(new TypeError('socket closed')); } })));
    await expect(postTo(FIRST)('get_info', {})).rejects.toBeInstanceOf(ChainError);
  });

  test('HTTP failures stop the read and non-read requests never reach fetch', async () => {
    mockFetch(async () => new Response('', { status: 429 }));
    await expect(postTo(FIRST)('get_account', {})).rejects.toThrow('HTTP 429');
    const calls = fetchSpy?.mock.calls.length;
    await expect(postTo(FIRST)('send_transaction', {})).rejects.toThrow('non-read request');
    expect(fetchSpy?.mock.calls.length).toBe(calls);
  });

  test('a partial snapshot restarts on the next node rather than mixing answers', async () => {
    const calls: string[] = [];
    mockFetch(async (url) => {
      if (!url.includes('/v1/chain/')) return new Response('', { status: 503 });
      calls.push(url);
      if (url === `${FIRST}/v1/chain/get_currency_balance`) throw new TypeError('ECONNRESET');
      return Response.json({ node: new URL(url).origin });
    });
    const result = await withReadNode(async (post) => [await post('get_account', {}), await post('get_currency_balance', {})]);
    expect(result).toEqual([{ node: SECOND }, { node: SECOND }]);
    expect(calls).toEqual([
      `${FIRST}/v1/chain/get_account`, `${FIRST}/v1/chain/get_currency_balance`,
      `${SECOND}/v1/chain/get_account`, `${SECOND}/v1/chain/get_currency_balance`,
    ]);
  });

  test('the next cycle starts after the failed node in health order', async () => {
    mockFetch(async () => new Response('', { status: 503 }));
    expect(await withReadNode(async (_post, node) => node, FIRST)).toBe(SECOND);
  });

  test('all-node outages and confirmation fallback remain classified chain errors', async () => {
    mockFetch(async () => { throw new TypeError('ECONNRESET private-request-data'); });
    await expect(withReadNode((post) => post('get_info', {}))).rejects.toThrow('No WAX node gave a complete answer');
    await expect(fallbackPost(FIRST)('get_block', {})).rejects.toBeInstanceOf(ChainError);
  });

  test('removed nodes are never contacted for reads, confirmations or history', async () => {
    const urls: string[] = [];
    mockFetch(async (url) => { urls.push(url); throw new TypeError('ECONNRESET'); });
    await expect(withReadNode((post) => post('get_info', {}))).rejects.toThrow('No WAX node gave a complete answer');
    await expect(fallbackPost(FIRST)('get_block', {})).rejects.toBeInstanceOf(ChainError);
    await historyAnswers('a'.repeat(64));
    expect(urls.some((url) => url.includes('waxsweden'))).toBe(false);
    expect(urls.filter((url) => url.includes('/v1/chain/get_info')).length).toBeGreaterThan(0);
    expect(urls.filter((url) => url.includes('/v2/history/get_transaction')).length).toBeGreaterThan(0);
  });
});

test('a disconnected broadcast makes exactly one attempt and stays unknown', async () => {
  mockFetch(async () => { throw new TypeError('ECONNRESET'); });
  const result = await broadcastOnce(FIRST, { txId: 'a'.repeat(64), body: '{}', createdAtMs: 1, expiresAtMs: 60_001 });
  expect(result.status).toBe('unknown');
  expect(fetchSpy?.mock.calls.length).toBe(1);
  expect(String(fetchSpy?.mock.calls[0]?.[0])).toBe(`${FIRST}/v1/chain/send_transaction`);
});