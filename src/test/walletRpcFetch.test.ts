import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChainDefinition, Session, SessionKit } from '@wharfkit/session';
import { createWalletRpcFetch } from '@/lib/walletRpcFetch';
import { isBenched, resetEndpointHealthCache } from '@/lib/endpointHealth';
import { saveCustomEndpoint } from '@/lib/cryptNetworkPrivacy';

const first = 'https://wax.greymass.com';
const second = 'https://api.waxsweden.org';
const chainId = '1064487b3cd1a897ce03ae5b6a865651747e2e152090f99c1d19d44e01aea5a4';
const oldUrl = 'https://wax.eosusa.io';

beforeEach(() => {
  resetEndpointHealthCache();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('health offline'); }));
});
afterEach(() => {
  vi.useRealTimers(); vi.unstubAllGlobals(); resetEndpointHealthCache();
  localStorage.clear(); window.history.pushState({}, '', '/');
});

describe('wallet RPC resilience', () => {
  it.each([
    ['old helper', '{"error":"Tor is not running. Open Tor Browser."}'],
    ['updated helper', '{"error":{"what":"Tor is not running. Open Tor Browser."}}'],
  ])('shows a startup explanation through WharfKit for %s instead of an ABI error', async (_name, body) => {
    const native = vi.fn().mockResolvedValue(new Response(body, { status: 503 }));
    const transport = createWalletRpcFetch(native, { onCrypt: () => true, prepRoute: async () => ({ kind: 'tor', base: 'http://127.0.0.1:8088' }) });
    const session = new Session({ chain: ChainDefinition.from({ id: chainId, url: oldUrl }), actor: 'alice', permission: 'active', walletPlugin: { id: 'anchor' } as any }, { fetch: transport });
    await expect(session.client.v1.chain.get_raw_abi('cheeseburger')).rejects.toThrow('Tor is not running. Open and connect Tor Browser');
    expect(native).toHaveBeenCalledTimes(1);
    expect(native.mock.calls[0][0]).toBe('http://127.0.0.1:8088/v1/chain/get_raw_abi');
  });

  it('explains a lost helper connection without exposing raw errors or trying public nodes', async () => {
    const native = vi.fn().mockRejectedValue(new TypeError('private transport detail'));
    const transport = createWalletRpcFetch(native, { onCrypt: () => true, prepRoute: async () => ({ kind: 'tor', base: 'http://127.0.0.1:8088' }) });
    await expect(transport(`${oldUrl}/v1/chain/get_raw_abi`)).rejects.toThrow('Cannot reach your Tor helper. Open and connect Tor Browser');
    expect(native).toHaveBeenCalledTimes(1);
  });

  it('does not claim Tor is off when a running helper reports an upstream failure', async () => {
    const native = vi.fn().mockResolvedValue(new Response('{"error":"Every WAX server failed through Tor"}', { status: 502 }));
    const transport = createWalletRpcFetch(native, { onCrypt: () => true, prepRoute: async () => ({ kind: 'tor', base: 'http://127.0.0.1:8088' }) });
    await expect(transport(`${oldUrl}/v1/chain/get_raw_abi`)).rejects.toThrow('could not complete this lookup through Tor');
    expect(native).toHaveBeenCalledTimes(1);
  });

  it('preserves deterministic chain errors through the helper', async () => {
    const body = '{"error":{"what":"unknown account","details":[{"message":"unknown account"}]}}';
    const native = vi.fn().mockResolvedValue(new Response(body, { status: 500 }));
    const transport = createWalletRpcFetch(native, { onCrypt: () => true, prepRoute: async () => ({ kind: 'tor', base: 'http://127.0.0.1:8088' }) });
    expect(await (await transport(`${oldUrl}/v1/chain/get_raw_abi`)).text()).toBe(body);
    expect(native).toHaveBeenCalledTimes(1);
  });

  it('honours cancellation of a Tor read without rewriting it as a startup failure', async () => {
    const controller = new AbortController();
    const reason = new DOMException('Cancelled', 'AbortError');
    const native = vi.fn(async () => { controller.abort(reason); throw reason; });
    const transport = createWalletRpcFetch(native, { onCrypt: () => true, prepRoute: async () => ({ kind: 'tor', base: 'http://127.0.0.1:8088' }) });
    await expect(transport(`${oldUrl}/v1/chain/get_raw_abi`, { signal: controller.signal })).rejects.toBe(reason);
    expect(native).toHaveBeenCalledTimes(1);
  });

  it('does not start an already-cancelled Tor lookup', async () => {
    const controller = new AbortController(); controller.abort();
    const native = vi.fn(); const prepRoute = vi.fn();
    const transport = createWalletRpcFetch(native, { onCrypt: () => true, prepRoute });
    await expect(transport(`${oldUrl}/v1/chain/get_raw_abi`, { signal: controller.signal })).rejects.toBe(controller.signal.reason);
    expect(native).not.toHaveBeenCalled(); expect(prepRoute).not.toHaveBeenCalled();
  });

  it('explains a stalled Tor response body without retrying it directly', async () => {
    vi.useFakeTimers();
    const native = vi.fn(async (_url, init) => ({ status: 200, text: () => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('timeout')))) } as Response));
    const transport = createWalletRpcFetch(native, { onCrypt: () => true, prepRoute: async () => ({ kind: 'tor', base: 'http://127.0.0.1:8088' }) });
    const pending = expect(transport(`${oldUrl}/v1/chain/get_raw_abi`)).rejects.toThrow('Cannot reach your Tor helper');
    await vi.advanceTimersByTimeAsync(30_000);
    await pending;
    expect(native).toHaveBeenCalledTimes(1);
  });

  it('moves a restored dead-node read to the health-ordered nodes and benches network failures', async () => {
    const native = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).startsWith(first)) throw new TypeError('Failed to fetch');
      return new Response('{"ok":true}');
    });
    const transport = createWalletRpcFetch(native);
    const session = new Session({ chain: ChainDefinition.from({ id: chainId, url: oldUrl }), actor: 'alice', permission: 'active', walletPlugin: { id: 'anchor' } as any }, { fetch: transport });
    const response = await session.fetch(`${session.chain.url}/v1/chain/get_raw_abi`, { method: 'POST', body: '{"account_name":"eosio"}' });
    expect(await response.json()).toEqual({ ok: true });
    expect(native.mock.calls.map(([url]) => String(url))).toEqual([`${first}/v1/chain/get_raw_abi`, `${second}/v1/chain/get_raw_abi`]);
    expect(isBenched(first)).toBe(true);
  });

  it('passes the same transport into SessionKit login and restoration options', () => {
    const transport = createWalletRpcFetch(vi.fn());
    const kit = new SessionKit({ appName: 'test', chains: [{ id: chainId, url: oldUrl }], walletPlugins: [], ui: {} as any }, { fetch: transport });
    expect(kit.getSessionOptions().fetch).toBe(transport);
  });

  it('retries 522 read failures but not deterministic chain errors', async () => {
    const native = vi.fn().mockResolvedValueOnce(new Response('down', { status: 522 })).mockResolvedValueOnce(new Response('{"rows":[]}'));
    expect(await (await createWalletRpcFetch(native)(`${oldUrl}/v1/chain/get_table_rows`)).json()).toEqual({ rows: [] });
    expect(native).toHaveBeenCalledTimes(2);
    native.mockClear().mockResolvedValue(new Response('{"error":"bad account"}', { status: 400 }));
    expect((await createWalletRpcFetch(native)(`${oldUrl}/v1/chain/get_account`)).status).toBe(400);
    expect(native).toHaveBeenCalledTimes(1);
  });

  it.each(['send_transaction', 'push_transaction', 'push_transactions', 'send_transaction2'])('never retries %s on a lost reply', async (method) => {
    const native = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    await expect(createWalletRpcFetch(native)(`${oldUrl}/v1/chain/${method}`, { method: 'POST', body: 'signed bytes' })).rejects.toThrow('Failed to fetch');
    expect(native).toHaveBeenCalledTimes(1);
  });

  it('preserves signed broadcast bytes and returns HTTP failures without claiming success', async () => {
    const native = vi.fn().mockResolvedValue(new Response('{"error":"unavailable"}', { status: 503 }));
    const body = '{"signatures":["sig"],"packed_trx":"deadbeef"}';
    const response = await createWalletRpcFetch(native)(`${oldUrl}/v1/chain/send_transaction`, { method: 'POST', body });
    expect(response.status).toBe(503);
    expect(native).toHaveBeenCalledTimes(1);
    expect(native.mock.calls[0][1].body).toBe(body);
    expect(native.mock.calls[0][1].headers.get('Content-Type')).toBe('text/plain;charset=UTF-8');
  });

  it('uses the exclusive loopback helper once for exact CHEESECrypt broadcast bytes', async () => {
    window.history.pushState({}, '', '/crypt');
    saveCustomEndpoint('http://localhost:8088', true);
    const native = vi.fn().mockResolvedValue(new Response('{"transaction_id":"abc"}', { status: 202 }));
    const body = '{"signatures":["sig"],"packed_trx":"deadbeef"}';
    const response = await createWalletRpcFetch(native)(`${oldUrl}/v1/chain/send_transaction`, { method: 'POST', body });
    expect(response.status).toBe(202);
    expect(native).toHaveBeenCalledTimes(1);
    expect(native.mock.calls[0][0]).toBe('http://localhost:8088/v1/chain/send_transaction');
    expect(native.mock.calls[0][1].body).toBe(body);
  });

  it('never falls back directly when the exclusive Tor broadcast fails', async () => {
    window.history.pushState({}, '', '/crypt');
    saveCustomEndpoint('http://127.0.0.1:8088', true);
    const native = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(createWalletRpcFetch(native)(`${oldUrl}/v1/chain/send_transaction`, { method: 'POST', body: 'signed bytes' })).rejects.toThrow('Failed to fetch');
    expect(native).toHaveBeenCalledTimes(1);
    expect(native.mock.calls[0][0]).toBe('http://127.0.0.1:8088/v1/chain/send_transaction');
  });

  it('leaves Fuel and wallet callback requests untouched', async () => {
    const native = vi.fn().mockResolvedValue(new Response('{}'));
    const options = { method: 'POST', body: 'fuel payload' };
    await createWalletRpcFetch(native)(`${first}/v1/resource_provider/request_transaction`, options);
    expect(native).toHaveBeenCalledExactlyOnceWith(`${first}/v1/resource_provider/request_transaction`, options);
  });

  it('bounds stalled response bodies to 3500ms before switching nodes', async () => {
    vi.useFakeTimers();
    const native = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (native.mock.calls.length === 1) return { ok: true, status: 200, text: () => new Promise<string>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('timeout')))) } as Response;
      return new Response('{"ok":true}');
    });
    const pending = createWalletRpcFetch(native)(`${oldUrl}/v1/chain/get_info`);
    await vi.advanceTimersByTimeAsync(3499);
    expect(native).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await (await pending).json()).toEqual({ ok: true });
    expect(native).toHaveBeenCalledTimes(2);
  });

  it('honours caller cancellation without retrying', async () => {
    const controller = new AbortController();
    controller.abort();
    const native = vi.fn();
    await expect(createWalletRpcFetch(native)(`${oldUrl}/v1/chain/get_info`, { signal: controller.signal })).rejects.toBeDefined();
    expect(native).not.toHaveBeenCalled();
  });

  it('does not retry a nodeos contract error returned with HTTP 500', async () => {
    const native = vi.fn().mockResolvedValue(new Response('{"error":{"details":[{"message":"invalid account"}]}}', { status: 500 }));
    expect((await createWalletRpcFetch(native)(`${oldUrl}/v1/chain/get_account`)).status).toBe(500);
    expect(native).toHaveBeenCalledTimes(1);
  });

  it('fails over malformed successful read responses', async () => {
    const native = vi.fn().mockResolvedValueOnce(new Response('<html>gateway</html>')).mockResolvedValueOnce(new Response('{"ok":true}'));
    expect(await (await createWalletRpcFetch(native)(`${oldUrl}/v1/chain/get_info`)).json()).toEqual({ ok: true });
    expect(native).toHaveBeenCalledTimes(2);
  });
});