// CHEESECrypt "Anchor through Tor": device-local, on by default (owner rule), changeable before
// wallet connection. Only an explicit confirmed "off" is stored as off; with no helper saved,
// wallet prompts are refused rather than sent directly.
// Scope (verified against the installed Anchor plugin): the only wallet-service traffic this
// browser makes for Anchor is to the relay at cb.anchor.link, a POST handing over each sealed
// request and a WebSocket waiting for the reply. While the option is on, both go only through
// the user's own loopback Tor helper (v1.9+) and never fall back to a direct connection.
// NOT covered: the Anchor app's own connections (its relay socket ignores proxy launch settings).
import { receive, send } from '@greymass/buoy';
import { cryptStorage } from '@/lib/cryptStorage';
import { cryptTorBroadcastEndpoint } from '@/lib/cryptNetworkPrivacy';
import { isCryptPath } from '@/context/waxContextState';

export const ANCHOR_RELAY_ORIGIN = 'https://cb.anchor.link';
export const ANCHOR_TOR_EVENT = 'cheesecrypt-anchor-tor-changed';
export const ANCHOR_RELAY_FEATURE = 'anchor-relay';
const KEY = 'cheesecrypt-anchor-tor';
const CHANNEL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HELPER_PATH = /^\/anchor-relay\/([0-9a-f-]{36})$/i;

/** The remembered choice only; it never means a connection was checked. */
export const loadAnchorTor = (): boolean => { try { return cryptStorage.getItem(KEY) !== '0'; } catch { return true; } };
export function saveAnchorTor(on: boolean) {
  try { cryptStorage.setItem(KEY, on ? '1' : '0'); } catch { /* storage blocked */ }
  try { window.dispatchEvent(new Event(ANCHOR_TOR_EVENT)); } catch { /* no window */ }
}

const currentPath = () => (typeof window !== 'undefined' ? window.location.pathname : '');
/** The option applies on CHEESECrypt only; other CHEESEHub tools keep their normal wallet route. */
export const anchorTorActive = (pathname = currentPath()): boolean => isCryptPath(pathname) && loadAnchorTor();

export const NO_HELPER_ERROR = 'Anchor through Tor is switched on, but no Tor helper is saved with “Use only this server”. Connect your helper in “Set up Anchor through Tor”, or switch the option off there. Nothing was sent directly.';
const UNKNOWN_RELAY_ERROR = 'Anchor through Tor is switched on, and this wallet link uses a relay the Tor helper does not carry. Nothing was sent directly. Sign out, then connect Anchor again.';

/** Pure: wss://cb.anchor.link/<id> → ws://<helper>/anchor-relay/<id>?v=2. Throws for anything else. */
export function relaySocketUrl(url: string, helper: string): string {
  const u = new URL(url);
  const channel = u.pathname.slice(1);
  if (u.protocol !== 'wss:' || u.host !== new URL(ANCHOR_RELAY_ORIGIN).host || !CHANNEL.test(channel)) throw new Error(UNKNOWN_RELAY_ERROR);
  return `${helper.replace(/^http/, 'ws')}/anchor-relay/${channel.toLowerCase()}?v=2`;
}

/** Pure: https://cb.anchor.link/<id> → <helper>/anchor-relay/<id> (the plugin splits it into origin + channel). */
export function relayChannelUrl(channelUrl: string, helper: string): string {
  const u = new URL(channelUrl);
  const channel = u.pathname.slice(1);
  if (u.origin !== ANCHOR_RELAY_ORIGIN || !CHANNEL.test(channel)) throw new Error(UNKNOWN_RELAY_ERROR);
  return `${helper}/anchor-relay/${channel.toLowerCase()}`;
}

/** Pure: undo relayChannelUrl, so a helper address can never stay saved in a wallet session. */
export function directChannelUrl(channelUrl: string): string {
  try {
    const u = new URL(channelUrl);
    const m = HELPER_PATH.exec(u.pathname);
    if (m && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) return `${ANCHOR_RELAY_ORIGIN}/${m[1]}`;
  } catch { /* leave unparseable values alone */ }
  return channelUrl;
}

/** Where a wallet-reply socket may connect right now. Throws rather than connect directly. */
export function routeAnchorSocket(url: string): string {
  if (!anchorTorActive()) return url;
  const helper = cryptTorBroadcastEndpoint();
  if (!helper) throw new Error(NO_HELPER_ERROR);
  return relaySocketUrl(url, helper);
}

const SocketBase: typeof WebSocket = typeof WebSocket !== 'undefined' ? WebSocket : (class {} as unknown as typeof WebSocket);
/** Handed to the Anchor plugin: identical to WebSocket unless the option is on. */
export class AnchorRelaySocket extends SocketBase {
  constructor(url: string | URL, protocols?: string | string[]) { super(routeAnchorSocket(String(url)), protocols); }
}

export type AnchorTorRoute = { ok: true; helper: string } | { ok: false; error: string };

/** Quick local check before any wallet prompt: a saved exclusive helper that answers and carries the wallet link. */
export async function anchorTorRoute(fetcher: typeof fetch = fetch): Promise<AnchorTorRoute> {
  const helper = cryptTorBroadcastEndpoint();
  if (!helper) return { ok: false, error: NO_HELPER_ERROR };
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 5000);
  try {
    const r = await fetcher(`${helper}/v2/helper`, { signal: ctl.signal, cache: 'no-store' });
    const j = r.ok ? await r.json().catch(() => null) : null;
    if (Array.isArray(j?.features) && j.features.includes(ANCHOR_RELAY_FEATURE)) return { ok: true, helper };
    return { ok: false, error: 'Anchor through Tor is switched on, but your Tor helper is older than v1.9 and cannot carry the wallet link. Replace it with the current download. Nothing was sent directly.' };
  } catch {
    return { ok: false, error: 'Anchor through Tor is switched on, but your Tor helper is not reachable. Open and connect Tor, start the helper, then try again. Nothing was sent directly.' };
  } finally { clearTimeout(t); }
}

export const RELAY_CHECK_TIMEOUT_MS = 30_000;
/**
 * Real round trip: a random throwaway channel, one short random message sent and received back
 * through the helper. Shows this browser's wallet link works through the helper at this moment;
 * it says nothing about the Anchor app.
 */
export async function checkRelayRoundTrip(helper: string, io: { send: typeof send; receive: typeof receive } = { send, receive }): Promise<{ ok: boolean; error?: string }> {
  const channel = `anchor-relay/${crypto.randomUUID()}`;
  const token = `check-${crypto.randomUUID()}`;
  const ctx: { cancel?: () => void } = {};
  const reply = io.receive({ service: helper, channel, timeout: RELAY_CHECK_TIMEOUT_MS }, ctx);
  reply.catch(() => {});
  try {
    await io.send(token, { service: helper, channel });
    return (await reply) === token ? { ok: true } : { ok: false, error: 'The relay answered with something unexpected.' };
  } catch {
    ctx.cancel?.();
    return { ok: false, error: 'No reply came back through the helper. Check that Tor is connected and the helper window is open.' };
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Anchor: check the helper before every prompt and hand the sealed request to it instead of the relay. */
export function patchAnchorForTor(plugin: any, route: () => Promise<AnchorTorRoute> = () => anchorTorRoute()) {
  if (plugin.__anchorTorPatched) return plugin;
  const login = plugin.login.bind(plugin), sign = plugin.sign.bind(plugin);
  plugin.login = async (...args: any[]) => {
    if (anchorTorActive()) { const r = await route(); if (r.ok === false) throw new Error(r.error); }
    return login(...args);
  };
  plugin.sign = async (...args: any[]) => {
    if (!anchorTorActive()) return sign(...args);
    const r = await route();
    if (r.ok === false) throw new Error(r.error);
    const direct = typeof plugin.data?.channelUrl === 'string' ? directChannelUrl(plugin.data.channelUrl) : undefined;
    if (direct) plugin.data.channelUrl = relayChannelUrl(direct, r.helper);
    try { return await sign(...args); } finally { if (direct) plugin.data.channelUrl = direct; }
  };
  plugin.__anchorTorPatched = true;
  return plugin;
}

/** Wallets whose service traffic the helper cannot carry are refused while the option is on. */
export function refuseWalletUnderAnchorTor(plugin: any, name: string) {
  if (plugin.__anchorTorPatched) return plugin;
  const refuse = () => new Error(`Anchor through Tor is switched on for CHEESECrypt on this device, and ${name} cannot use it. Use Anchor here, or switch the option off in “Set up Anchor through Tor”. Nothing was sent.`);
  for (const method of ['login', 'sign'] as const) {
    const original = plugin[method].bind(plugin);
    plugin[method] = async (...args: any[]) => { if (anchorTorActive()) throw refuse(); return original(...args); };
  }
  plugin.__anchorTorPatched = true;
  return plugin;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
