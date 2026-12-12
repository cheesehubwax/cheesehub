import { describe, it, expect, vi, afterEach } from 'vitest';
import { formatRawUnits, waxRoutes, hopPercent, isInFlight, widgetUrl, parseDepositAddress, fetchDepositAddress, DEPOSIT_NETWORKS, type BridgeRoute } from '@/lib/alcorBridge';

const r = (symbol: string, from: string, to: string): BridgeRoute => ({ symbol, precision: 6, from, to, via: null, open: true, min: '1', max: '2' });

describe('alcorBridge', () => {
  it('formats raw units exactly', () => {
    expect(formatRawUnits('5000000', 6)).toBe('5');
    expect(formatRawUnits('5050505050505050506', 18)).toBe('5.050505050505050506');
    expect(formatRawUnits('1000000000000000', 18)).toBe('0.001');
    expect(formatRawUnits('abc', 6)).toBeNull();
  });
  it('splits WAX routes into arriving and leaving', () => {
    const { into, outOf } = waxRoutes([r('USDC', 'bsc', 'wax'), r('USDC', 'wax', 'mainnet'), r('ETH', 'mainnet', 'telos')]);
    expect(into.map((x) => x.from)).toEqual(['bsc']);
    expect(outOf.map((x) => x.to)).toEqual(['mainnet']);
  });
  it('keeps unknown progress unknown', () => {
    expect(hopPercent({ key: 'a', status: 'arriving' })).toBeNull();
    expect(hopPercent({ key: 'a', status: 'delivered' })).toBe(100);
    expect(hopPercent({ key: 'a', status: 'sending', progress: { percent: 140 } })).toBe(100);
    expect(isInFlight({ key: 'a', status: 'sending' })).toBe(true);
    expect(isInFlight({ key: 'a', status: 'delivered' })).toBe(false);
  });
  it('widget URL never carries a partner tag and rejects bad recipients', () => {
    const u = new URL(widgetUrl({ recipient: 'm23qs.wam' }));
    expect(u.searchParams.get('recipient')).toBe('m23qs.wam');
    expect(u.searchParams.has('partner')).toBe(false);
    expect(new URL(widgetUrl({ recipient: 'BAD<x>' })).searchParams.has('recipient')).toBe(false);
  });
});

// Shapes copied from Alcor's live answers (2026-12-12).
const SOL = '6ZxTZMLJXAbi1XGNUhL3Ky3LaQpCmMRPqVxSCYMPHvEP';
const EVM = '0x5be65c8b8dcb47719ef4e98c407c9c144ab0c4de';
const answer = (id: string, address: string, to = 'cheesebannad') => ({
  id: EVM,
  destination: { chain: 'wax', to },
  deposit: {
    id, name: id === 'solana' ? 'Solana' : 'Base', chainId: 501, address,
    memo: '1181148696416462999:cheesebannad|x',
    tokens: [
      { symbol: 'SOL', token: 'So11111111111111111111111111111111111111112', decimals: 9, min: '10000000', max: '70000000000', least: '10101011' },
      { symbol: 'USDC', token: 'EPj', decimals: 6, min: '1800000', max: null, least: '2000000' },
    ],
  },
  feeCap: '1%',
});

describe('alcorBridge deposit addresses', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('offers Solana and never NEAR (captcha, Alcor site only)', () => {
    expect(DEPOSIT_NETWORKS).toContain('solana');
    expect(DEPOSIT_NETWORKS).not.toContain('near');
  });
  it('reads a Solana answer and keeps an unlimited maximum unknown', () => {
    const d = parseDepositAddress(answer('solana', SOL), 'cheesebannad', 'solana');
    expect(d).toMatchObject({ network: 'solana', name: 'Solana', address: SOL });
    expect(d.tokens[0]).toEqual({ symbol: 'SOL', decimals: 9, min: '10000000', least: '10101011', max: '70000000000' });
    expect(d.tokens[1].max).toBeNull();
  });
  it('refuses an answer for another account, another network or a wrong-shaped address', () => {
    expect(() => parseDepositAddress(answer('solana', SOL, 'someoneelse'), 'cheesebannad', 'solana')).toThrow();
    expect(() => parseDepositAddress(answer('base', EVM), 'cheesebannad', 'solana')).toThrow();
    expect(() => parseDepositAddress(answer('solana', EVM), 'cheesebannad', 'solana')).toThrow();
    expect(() => parseDepositAddress(answer('base', SOL), 'cheesebannad', 'base')).toThrow();
    expect(() => parseDepositAddress({ address: EVM, chains: [] }, 'cheesebannad', 'mainnet')).toThrow();
    const noTokens = answer('solana', SOL); noTokens.deposit.tokens = [];
    expect(() => parseDepositAddress(noTokens, 'cheesebannad', 'solana')).toThrow();
  });
  it('sends the chosen network as "on" (Alcor answers 400 without it)', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify(answer('solana', SOL)), { status: 200 }));
    vi.stubGlobal('fetch', f);
    const d = await fetchDepositAddress('cheesebannad', 'solana');
    expect(d.address).toBe(SOL);
    expect(JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ chain: 'wax', to: 'cheesebannad', on: 'solana' });
  });
  it("shows Alcor's own reason when a request is refused", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'no account zzzz on wax', code: 'INVALID_REQUEST' }), { status: 400 })));
    await expect(fetchDepositAddress('zzzz', 'solana')).rejects.toThrow('no account zzzz on wax');
  });
});
