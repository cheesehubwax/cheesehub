import { BENCH_MS, STATIC_ENDPOINTS, benchEndpoint, clearBench, resolveEndpoints } from './endpointHealth';
import { cryptTorBroadcastEndpoint } from './cryptNetworkPrivacy';
import { resolvePrepRoute, type MediaRoute } from './cryptMediaProxy';
import { isCryptPath } from '@/context/waxContextState';

export const WALLET_RPC_READ_TIMEOUT_MS = 3_500;
export const WALLET_RPC_WRITE_TIMEOUT_MS = 15_000;
/** Tor adds latency, and the helper already tries several servers per read. */
export const WALLET_RPC_HELPER_READ_TIMEOUT_MS = 30_000;
const MAX_READ_ATTEMPTS = 4;
export class TorWalletReadError extends Error {
  constructor(reason: 'unreachable' | 'tor-off' | 'unavailable') {
    const detail = reason === 'tor-off'
      ? 'Your helper answered, but Tor is not running. Open and connect Tor Browser, keep your helper window open, then try again.'
      : reason === 'unreachable'
        ? 'Cannot reach your Tor helper. Open and connect Tor Browser, start your helper and leave its window open, then try again. Allow local-network access if your browser asks.'
        : 'Your helper could not complete this lookup through Tor. Check that Tor Browser is connected and your helper is running, then try again.';
    super(`${detail} CHEESECrypt did not use a public server to prepare this transaction, protecting your IP address.`);
    this.name = 'TorWalletReadError';
  }
}
const READ_PATHS = new Set([
  'get_info', 'get_block', 'get_block_info', 'get_block_header_state',
  'get_account', 'get_abi', 'get_raw_abi', 'get_raw_code_and_abi',
  'get_required_keys', 'get_table_rows', 'get_table_by_scope',
  'get_currency_balance', 'get_currency_stats', 'get_producers',
].map((name) => `/v1/chain/${name}`));

/** Transport-only fallback: never restart transact, re-sign, or retry a broadcast. */
export interface WalletRpcPrivacy {
  /** True while CHEESECrypt is open. */
  onCrypt: () => boolean;
  /** Where wallet transaction-prep reads may go (v1.6+ Tor helper, public, or blocked). */
  prepRoute: () => Promise<MediaRoute>;
}
const DEFAULT_PRIVACY: WalletRpcPrivacy = {
  onCrypt: () => typeof window !== 'undefined' && isCryptPath(window.location.pathname),
  prepRoute: () => resolvePrepRoute(),
};

export function createWalletRpcFetch(nativeFetch: typeof fetch = (input, init) => globalThis.fetch(input, init), privacy: WalletRpcPrivacy = DEFAULT_PRIVACY): typeof fetch {
  const origins = new Set(STATIC_ENDPOINTS['chain-api'].map((host) => new URL(host).origin));
  return async (input, init) => {
    // WharfKit FetchProvider uses URL strings. Other services (including Fuel)
    // and Request objects keep their own transport and semantics.
    if (typeof input !== 'string' && !(input instanceof URL)) return nativeFetch(input, init);
    const url = new URL(String(input));
    if (!origins.has(url.origin) || !url.pathname.startsWith('/v1/chain/')) return nativeFetch(input, init);

    const readOnly = READ_PATHS.has(url.pathname);
    // CHEESECrypt: transaction-prep reads go only through a saved v1.6+ Tor helper (which rotates its
    // own servers) and fail closed while that helper is unreachable. Older helpers keep the public path.
    if (readOnly && privacy.onCrypt()) {
      if (init?.signal?.aborted) throw init.signal.reason ?? new DOMException('Aborted', 'AbortError');
      const route = await privacy.prepRoute();
      if (route.kind === 'blocked') throw new TorWalletReadError('unreachable');
      if (route.kind === 'tor') {
        const controller = new AbortController();
        const abort = () => controller.abort(init?.signal?.reason);
        init?.signal?.addEventListener('abort', abort, { once: true });
        const timer = setTimeout(() => controller.abort(), WALLET_RPC_HELPER_READ_TIMEOUT_MS);
        try {
          const headers = new Headers(init?.headers);
          if (init?.body != null) headers.set('Content-Type', 'text/plain;charset=UTF-8');
          const response = await nativeFetch(`${route.base}${url.pathname}`, { ...init, method: 'POST', body: init?.body ?? '{}', headers, signal: controller.signal });
          const text = await response.text();
          let json: any;
          try { json = JSON.parse(text); } catch { throw new TorWalletReadError('unavailable'); }
          if (!response.ok) {
            const error = json?.error;
            const message = typeof error === 'string' ? error : error?.what;
            // Preserve genuine nodeos errors; translate helper/transport failures, including old helpers.
            if (!Array.isArray(error?.details) || error.details.length === 0) {
              throw new TorWalletReadError(typeof message === 'string' && /Tor is not running/i.test(message) ? 'tor-off' : 'unavailable');
            }
          }
          return new Response(response.status === 204 ? null : text, { status: response.status, statusText: response.statusText, headers: response.headers });
        } catch (error) {
          if (init?.signal?.aborted || error instanceof TorWalletReadError) throw error;
          throw new TorWalletReadError('unreachable');
        } finally {
          clearTimeout(timer);
          init?.signal?.removeEventListener('abort', abort);
        }
      }
    }
    const torBroadcast = !readOnly ? cryptTorBroadcastEndpoint() : null;
    // Do not even perform direct endpoint-health discovery for an exclusive Tor
    // broadcast. Unknown write paths also go here, where the helper rejects them.
    const hosts = torBroadcast ? [torBroadcast] : await resolveEndpoints('chain-api');
    const attempts = hosts.slice(0, readOnly ? MAX_READ_ATTEMPTS : 1);
    let lastError: unknown = new Error('No WAX RPC endpoints available');
    for (const host of attempts) {
      if (init?.signal?.aborted) throw init.signal.reason ?? new DOMException('Aborted', 'AbortError');
      const controller = new AbortController();
      const abort = () => controller.abort(init?.signal?.reason);
      init?.signal?.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(() => controller.abort(), readOnly ? WALLET_RPC_READ_TIMEOUT_MS : WALLET_RPC_WRITE_TIMEOUT_MS);
      try {
        const headers = new Headers(init?.headers);
        if (init?.body != null) headers.set('Content-Type', 'text/plain;charset=UTF-8');
        const response = await nativeFetch(`${host}${url.pathname}${url.search}`, { ...init, headers, signal: controller.signal });
        // Buffer under the same timeout: receiving headers isn't a complete read.
        const text = await response.text();
        const buffered = new Response(response.status === 204 ? null : text, {
          status: response.status, statusText: response.statusText, headers: response.headers,
        });
        if (response.ok) {
          if (readOnly) JSON.parse(text); // Broken/truncated read responses can fail over.
          clearBench(host);
          return buffered;
        }
        // nodeos returns 500 for deterministic contract/parameter errors too.
        let chainError = false;
        try { chainError = Boolean(JSON.parse(text)?.error?.details); } catch { /* gateway HTML */ }
        const transient = !chainError && (response.status === 408 || response.status === 420 || response.status === 429 || response.status >= 500);
        if (!transient) return buffered;
        benchEndpoint(host, response.status === 420 || response.status === 429 ? BENCH_MS.rateLimited : BENCH_MS.error);
        // Even HTTP failures may follow an accepted broadcast. Return the original
        // response to WharfKit; it must not be resent here or reported successful.
        if (!readOnly) return buffered;
        lastError = new Error(`WAX RPC returned ${response.status}`);
      } catch (error) {
        if (init?.signal?.aborted) throw error;
        benchEndpoint(host, BENCH_MS.network);
        if (!readOnly) throw error;
        lastError = error;
      } finally {
        clearTimeout(timer);
        init?.signal?.removeEventListener('abort', abort);
      }
    }
    throw lastError;
  };
}

export const walletRpcFetch = createWalletRpcFetch();