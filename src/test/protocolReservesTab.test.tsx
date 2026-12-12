import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { buildAccount, summarize, pricesFromAlcor, type RawAccount } from '@/lib/protocolReserves';

// A plain holder, not vi.fn: a spy turns a rejected read into a failed test.
let read: () => Promise<unknown> = async () => { throw new Error('unset'); };
vi.mock('@/lib/protocolReserves', async (orig) => ({
  ...(await orig<typeof import('@/lib/protocolReserves')>()),
  fetchProtocolReserves: () => read(),
}));

let history: () => Promise<unknown> = async () => ({ points: [], missing: 0 });
vi.mock('@/lib/protocolReservesHistory', () => ({ fetchReservesHistory: () => history() }));

import { MemoryRouter } from 'react-router-dom';
import { ProtocolReservesTab } from '@/components/admin/reserves/ProtocolReservesTab';

const prices = pricesFromAlcor([
  { symbol: 'CHEESE', contract: 'cheeseburger', safe_system_price: 2 },
  { symbol: 'WAXUSDC', contract: 'eth.token', safe_system_price: 100 },
]);
const raw = (account: string, over: Partial<RawAccount> = {}): RawAccount => ({
  account,
  info: { core_liquid_balance: '10.00000000 WAX', ram_quota: 1000, ram_usage: 400 },
  delband: [{ from: account, to: account, cpu_weight: '100.00000000 WAX', net_weight: '0.00000000 WAX' }],
  cheese: 50,
  tokens: { list: [{ contract: 'junktoken', symbol: 'JUNK', amount: 7 }], stale: false },
  alcor: [],
  ...over,
});

// recharts measures its container; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MemoryRouter><QueryClientProvider client={client}><ProtocolReservesTab autoRefresh={false} /></QueryClientProvider></MemoryRouter>);
}

describe('admin Reserves tab', () => {
  it('shows the totals, keeps nulled CHEESE separate and opens an account', async () => {
    const pools = { taco: [], defibox: [] };
    const snap = summarize(
      [buildAccount(raw('alpha'), prices, 0.5, pools), buildAccount(raw('beta', { cheese: 0 }), prices, 0.5, pools)],
      prices, 0.5, 1000, Date.UTC(2026, 11, 12),
    );
    read = async () => snap;
    show();
    // alpha 10 + 100 + 100 + 500 = 710, beta 610
    expect(await screen.findByText('1,320 WAX')).toBeInTheDocument();
    expect(screen.getByText('$13.20')).toBeInTheDocument();
    expect(screen.getByText('Without CHEESE and HOLE').parentElement).toHaveTextContent('1,220 WAX');
    expect(screen.getByText(/Permanently out of circulation/).parentElement).toHaveTextContent('1,000 CHEESE, worth 2,000 WAX');
    expect(screen.queryByRole('status')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Show details for alpha' }));
    expect(screen.getByText('50 CHEESE')).toBeInTheDocument();
    expect(screen.getByText(/Not counted \(no trusted price\): 7 JUNK/)).toBeInTheDocument();
    const row = screen.getByTestId('reserve-row-alpha');
    expect(within(row).getByText('710 WAX')).toBeInTheDocument();
  });

  it('warns when a reading failed instead of showing it as nothing', async () => {
    const snap = summarize(
      [buildAccount(raw('alpha', { alcor: null }), prices, 0.5, { taco: [], defibox: [] })], prices, 0.5, null, 1,
    );
    read = async () => snap;
    show();
    expect(await screen.findByRole('status')).toHaveTextContent('totals below are incomplete');
    expect(screen.getByText(/eosio\.null/).parentElement).toHaveTextContent('could not be read');
    fireEvent.click(screen.getByRole('button', { name: 'Show details for alpha' }));
    expect(screen.getByText(/Could not read: Alcor positions/)).toBeInTheDocument();
  });

  it('explains an empty history and summarises recorded days, per account on request', async () => {
    const snap = summarize([buildAccount(raw('alpha'), prices, 0.5, { taco: [], defibox: [] })], prices, 0.5, 0, 1);
    read = async () => snap;
    history = async () => ({ points: [], missing: 0 });
    const first = show();
    expect(await screen.findByText(/No history has been recorded yet/)).toBeInTheDocument();
    first.unmount();

    const point = (date: string, total: number, liquidcheese: number) => ({
      date, total, exOwn: total / 2, liquid: 0, staked: 0, pooled: 0, ram: 0, waxUsd: 0.01, accounts: { liquidcheese },
    });
    history = async () => ({ points: [point('2026-12-12', 1000, 100), point('2026-12-13', 1100, 150)], missing: 0 });
    show();
    expect(await screen.findByText('2 days recorded · +10.0% over the range shown')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Account'), { target: { value: 'liquidcheese' } });
    expect(await screen.findByText('2 days recorded · +50.0% over the range shown')).toBeInTheDocument();
    history = async () => ({ points: [], missing: 0 });
  });

  it('marks rebuilt days and leaves a day with an unestablished part off the line', async () => {
    const snap = summarize([buildAccount(raw('alpha'), prices, 0.5, { taco: [], defibox: [] })], prices, 0.5, 0, 1);
    read = async () => snap;
    const point = (date: string, total: number, over: object = {}) => ({
      date, total, exOwn: total / 2, liquid: 0, staked: 0, pooled: 0, ram: 0, waxUsd: 0.01,
      accounts: { liquidcheese: total / 10 }, rebuilt: true, gaps: {}, omitted: [], ...over,
    });
    history = async () => ({
      points: [
        point('2026-09-12', 1000),
        // Understated: must not count as the end of the range.
        point('2026-09-13', 10, { gaps: { 'ram.chz': ['tokens'] } }),
        point('2026-09-14', 1200),
        point('2026-12-12', 1500, { rebuilt: false }),
      ],
      missing: 0,
    });
    show();
    expect(await screen.findByText('4 days recorded (3 rebuilt) · +50.0% over the range shown')).toBeInTheDocument();
    expect(screen.getByTestId('reserves-rebuilt-note')).toHaveTextContent('rebuilt from chain history');
    expect(screen.getByText(/1 day in this range has a part that could not be established/)).toBeInTheDocument();
    // The gap is in another account, so liquidcheese's own line keeps that day.
    fireEvent.change(screen.getByLabelText('Account'), { target: { value: 'liquidcheese' } });
    expect(await screen.findByText('4 days recorded (3 rebuilt) · +50.0% over the range shown')).toBeInTheDocument();
    expect(screen.queryByText(/could not be established/)).toBeNull();
    history = async () => ({ points: [], missing: 0 });
  });

  it('says so when nothing can be valued', async () => {
    read = async () => { throw new Error('no prices'); };
    show();
    // The read is retried once before the error shows.
    expect(await screen.findByText(/nothing can be valued right now/, {}, { timeout: 5000 })).toBeInTheDocument();
  });
});
