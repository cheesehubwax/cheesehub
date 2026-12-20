import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AnchorRelaySocket, anchorTorActive, anchorTorRoute, checkRelayRoundTrip, directChannelUrl, loadAnchorTor, patchAnchorForTor,
  refuseWalletUnderAnchorTor, relayChannelUrl, relaySocketUrl, routeAnchorSocket, saveAnchorTor,
} from '@/lib/cryptAnchorTor';
import { saveCustomEndpoint } from '@/lib/cryptNetworkPrivacy';

const ID = '3f2b8c1e-9d4a-4f6b-8a1c-5e7d9b2a4c6f';
const HELPER = 'http://localhost:8088';
const DIRECT = `https://cb.anchor.link/${ID}`;
const go = (path: string) => window.history.pushState({}, '', path);

beforeEach(() => { localStorage.clear(); go('/crypt'); });
afterEach(() => { localStorage.clear(); go('/'); vi.unstubAllGlobals(); });

describe('Anchor through Tor setting', () => {
  it('is off by default, applies on CHEESECrypt only and keeps explicit saved choices', () => {
    expect(loadAnchorTor()).toBe(false);
    expect(anchorTorActive()).toBe(false);
    saveAnchorTor(true);
    expect(anchorTorActive()).toBe(true);
    expect(anchorTorActive('/cheesehub/crypt')).toBe(true);
    expect(anchorTorActive('/farm')).toBe(false);
    saveAnchorTor(false);
    expect(loadAnchorTor()).toBe(false);
    expect(anchorTorActive()).toBe(false);
    expect(localStorage.getItem('cheesecrypt-anchor-tor')).toBe('0');
  });

  it('keeps the normal wallet link by default and refuses it without a helper only when enabled', () => {
    const url = `wss://cb.anchor.link/${ID}?v=2`;
    expect(routeAnchorSocket(url)).toBe(url);
    saveAnchorTor(true);
    expect(() => routeAnchorSocket(`wss://cb.anchor.link/${ID}?v=2`)).toThrow(/no Tor helper is saved/);
  });

  it('rewrites only the Anchor relay and refuses every other address', () => {
    expect(relaySocketUrl(`wss://cb.anchor.link/${ID}?v=2`, HELPER)).toBe(`ws://localhost:8088/anchor-relay/${ID}?v=2`);
    expect(relayChannelUrl(DIRECT, HELPER)).toBe(`${HELPER}/anchor-relay/${ID}`);
    expect(directChannelUrl(`${HELPER}/anchor-relay/${ID}`)).toBe(DIRECT);
    expect(directChannelUrl(DIRECT)).toBe(DIRECT);
    for (const bad of [`wss://evil.example/${ID}`, `ws://cb.anchor.link/${ID}`, 'wss://cb.anchor.link/not-a-channel', `wss://cb.anchor.link/${ID}/more`]) expect(() => relaySocketUrl(bad, HELPER)).toThrow(/Nothing was sent directly/);
    expect(() => relayChannelUrl(`https://evil.example/${ID}`, HELPER)).toThrow(/Nothing was sent directly/);
  });

  it('leaves the socket alone when off, and never connects directly when on without a helper', () => {
    const url = `wss://cb.anchor.link/${ID}?v=2`;
    saveAnchorTor(false);
    expect(routeAnchorSocket(url)).toBe(url);
    saveAnchorTor(true);
    expect(() => routeAnchorSocket(url)).toThrow(/no Tor helper is saved/);
    expect(() => new AnchorRelaySocket(url)).toThrow(/no Tor helper is saved/);
    saveCustomEndpoint(HELPER, false); // public backup allowed is not exclusive
    expect(() => routeAnchorSocket(url)).toThrow(/no Tor helper is saved/);
    saveCustomEndpoint(HELPER, true);
    expect(routeAnchorSocket(url)).toBe(`ws://localhost:8088/anchor-relay/${ID}?v=2`);
    go('/farm');
    expect(routeAnchorSocket(url)).toBe(url);
  });

  it('accepts only a reachable helper that carries the wallet link', async () => {
    expect((await anchorTorRoute(vi.fn())).ok).toBe(false);
    saveCustomEndpoint(HELPER, true);
    const answer = (features: string[]) => vi.fn(async () => new Response(JSON.stringify({ features }))) as unknown as typeof fetch;
    expect(await anchorTorRoute(answer(['history', 'anchor-relay']))).toEqual({ ok: true, helper: HELPER });
    const old = await anchorTorRoute(answer(['history', 'prep']));
    expect(old.ok === false && old.error).toMatch(/older than v1\.9/);
    const down = await anchorTorRoute(vi.fn(async () => { throw new TypeError('refused'); }) as unknown as typeof fetch);
    expect(down.ok === false && down.error).toMatch(/not reachable.*Nothing was sent directly/);
  });

  it('reports the round trip only when the same message comes back', async () => {
    let sent = '';
    const io = { send: vi.fn(async (m: string, _options?: unknown) => { sent = m; return 'buffered'; }), receive: vi.fn(() => new Promise<string>(r => setTimeout(() => r(sent), 0))) };
    expect(await checkRelayRoundTrip(HELPER, io as never)).toEqual({ ok: true });
    expect(io.send.mock.calls[0][1]).toMatchObject({ service: HELPER, channel: expect.stringMatching(/^anchor-relay\/[0-9a-f-]{36}$/) });
    const failing = { send: vi.fn(async () => { throw new Error('down'); }), receive: vi.fn((_o: unknown, ctx: { cancel?: () => void }) => new Promise<string>((_r, reject) => { ctx.cancel = () => reject(new Error('Cancelled')); })) };
    expect((await checkRelayRoundTrip(HELPER, failing as never)).ok).toBe(false);
  });
});

describe('wallet plugins under Anchor through Tor', () => {
  const plugin = () => {
    const seen: string[] = [];
    const p = {
      data: { channelUrl: DIRECT } as { channelUrl?: string },
      login: vi.fn(async () => 'logged-in'),
      sign: vi.fn(async () => { seen.push(String(p.data.channelUrl)); return 'signed'; }),
    };
    return { p, seen };
  };
  const ok = async () => ({ ok: true as const, helper: HELPER });
  const down = async () => ({ ok: false as const, error: 'helper is not reachable' });

  it('changes nothing while the option is off or on another page', async () => {
    const { p, seen } = plugin(); const route = vi.fn(ok);
    patchAnchorForTor(p, route); saveAnchorTor(false);
    expect(await p.login()).toBe('logged-in');
    expect(await p.sign()).toBe('signed');
    saveAnchorTor(true); go('/farm');
    await p.sign();
    expect(seen).toEqual([DIRECT, DIRECT]);
    expect(route).not.toHaveBeenCalled();
  });

  it('blocks connecting and signing before any wallet prompt when the helper is missing', async () => {
    const { p } = plugin(); const login = p.login, sign = p.sign;
    patchAnchorForTor(p, down); saveAnchorTor(true);
    await expect(p.login()).rejects.toThrow('helper is not reachable');
    await expect(p.sign()).rejects.toThrow('helper is not reachable');
    expect(login).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
    expect(p.data.channelUrl).toBe(DIRECT);
  });

  it('hands the request to the helper during signing and restores the saved link afterwards', async () => {
    const { p, seen } = plugin();
    patchAnchorForTor(p, ok); saveAnchorTor(true);
    expect(await p.sign()).toBe('signed');
    expect(seen).toEqual([`${HELPER}/anchor-relay/${ID}`]);
    expect(p.data.channelUrl).toBe(DIRECT);
    p.sign = vi.fn(); // patched wrapper already captured the original
  });

  it('restores the saved link when signing fails and refuses an unknown relay', async () => {
    const failing = { data: { channelUrl: DIRECT }, login: vi.fn(), sign: vi.fn(async () => { throw new Error('cancelled'); }) };
    patchAnchorForTor(failing, ok); saveAnchorTor(true);
    await expect(failing.sign()).rejects.toThrow('cancelled');
    expect(failing.data.channelUrl).toBe(DIRECT);
    const other = { data: { channelUrl: `https://relay.example/${ID}` }, login: vi.fn(), sign: vi.fn() };
    const sign = other.sign;
    patchAnchorForTor(other, ok);
    await expect(other.sign()).rejects.toThrow(/Nothing was sent directly/);
    expect(sign).not.toHaveBeenCalled();
  });

  it('refuses a wallet the helper cannot carry only while the option is on', async () => {
    const cloud = { login: vi.fn(async () => 'in'), sign: vi.fn(async () => 'sig') };
    const login = cloud.login;
    refuseWalletUnderAnchorTor(cloud, 'WAX Cloud Wallet'); saveAnchorTor(false);
    expect(await cloud.login()).toBe('in');
    saveAnchorTor(true);
    await expect(cloud.login()).rejects.toThrow(/WAX Cloud Wallet cannot use it/);
    await expect(cloud.sign()).rejects.toThrow(/Nothing was sent/);
    expect(login).toHaveBeenCalledOnce();
    go('/farm');
    expect(await cloud.sign()).toBe('sig');
  });
});
