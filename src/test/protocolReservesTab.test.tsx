import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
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

// BTC/ETH prices come from CHEESEFolio's saved file and a live source; neither is called for real here.
let fxFile: () => Promise<unknown> = async () => null;
let livePrice: () => Promise<number | null> = async () => null;
vi.mock('@/lib/folio/fx', () => ({ fetchFxHistory: () => fxFile(), fetchLiveCryptoUsd: () => livePrice() }));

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
    expect(screen.getByText('Without CHEESE, HOLE & xCHEESE').parentElement).toHaveTextContent('1,220 WAX');
    expect(screen.getByText(/Permanently out of circulation/).parentElement).toHaveTextContent('1,000 CHEESE, worth 2,000 WAX');
    expect(screen.queryByRole('status')).toBeNull();

    // The largest account's details are open below the list to start with.
    const detail = screen.getByTestId('reserve-detail');
    expect(screen.getByRole('button', { name: 'Show details for alpha' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(detail).getByText('50 CHEESE')).toBeInTheDocument();
    expect(within(detail).getByText(/Not counted \(no trusted price\): 7 JUNK/)).toBeInTheDocument();
    const row = screen.getByTestId('reserve-row-alpha');
    expect(within(row).getByText('710 WAX')).toBeInTheDocument();

    // Choosing another account swaps the panel.
    fireEvent.click(screen.getByRole('button', { name: 'Show details for beta' }));
    expect(screen.getByRole('button', { name: 'Show details for beta' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(screen.getByTestId('reserve-detail')).queryByText('50 CHEESE')).toBeNull();
    expect(screen.getByLabelText('Account')).toHaveValue('beta');
  });

  it('switches the main chart to the figure that is clicked', async () => {
    const snap = summarize([buildAccount(raw('alpha'), prices, 0.5, { taco: [], defibox: [] })], prices, 0.5, 0, 1);
    read = async () => snap;
    const point = (date: string, total: number, staked: number) => ({
      date, total, exOwn: total, liquid: 0, staked, pooled: 0, ram: 0, waxUsd: 0.01, accounts: {}, parts: {}, rebuilt: false, gaps: {}, omitted: [],
    });
    history = async () => ({ points: [point('2026-12-12', 1000, 100), point('2026-12-13', 1100, 125)], missing: 0 });
    show();
    expect(await screen.findByText('2 days recorded · +10.0% over the range shown')).toBeInTheDocument();
    const total = screen.getByRole('button', { name: /Total treasuries/ });
    const staked = screen.getByRole('button', { name: /Staked WAX/ });
    expect(total).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(staked);
    expect(staked).toHaveAttribute('aria-pressed', 'true');
    expect(total).toHaveAttribute('aria-pressed', 'false');
    expect(await screen.findByText('2 days recorded · +25.0% over the range shown')).toBeInTheDocument();
    history = async () => ({ points: [], missing: 0 });
  });

  it('uses RAM quantity changes in the main chart and keeps WAX values visible', async () => {
    const snap = summarize([buildAccount(raw('alpha'), prices, 0.5, { taco: [], defibox: [] })], prices, 0.5, 0, 1);
    read = async () => snap;
    const point = (date: string, ramBytes: number, ram: number) => ({
      date, total: ram, exOwn: ram, liquid: 0, staked: 0, pooled: 0, ram, ramBytes,
      accountRamBytes: { alpha: ramBytes }, waxUsd: 0.01, cheeseWax: 2,
      accounts: { alpha: ram }, parts: { alpha: { liquid: 0, staked: 0, pooled: 0, ram, total: ram } },
      rebuilt: false, gaps: {}, omitted: [], noLp: false,
    });
    history = async () => ({ points: [point('2026-12-12', 1024, 500), point('2026-12-13', 2048, 400)], missing: 0 });
    show();
    await screen.findByRole('group', { name: 'Figure shown on the chart' });
    const ram = within(screen.getByRole('group', { name: 'Figure shown on the chart' })).getByRole('button', { name: /RAM owned/ });
    fireEvent.click(ram);
    expect(await screen.findByText('2 days recorded · +100.0% over the range shown')).toBeInTheDocument();
    expect(screen.getByText('+1.0 KB vs previous day')).toBeInTheDocument();
    expect(ram).toHaveTextContent('500 WAX');
    expect(screen.getByRole('button', { name: 'Enlarge alpha · RAM owned (bytes)' })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('group', { name: 'Show values in' })).getByRole('button', { name: 'USD' }));
    expect(screen.getByText('+1.0 KB vs previous day')).toBeInTheDocument();
    expect(ram).toHaveTextContent('500 WAX');
    expect(ram).toHaveTextContent('$5.00');
    history = async () => ({ points: [], missing: 0 });
  });

  it('warns when a reading failed instead of showing it as nothing', async () => {
    const snap = summarize(
      [buildAccount(raw('alpha', { alcor: null }), prices, 0.5, { taco: [], defibox: [] })], prices, 0.5, null, 1,
    );
    read = async () => snap;
    show();
    expect(await screen.findByRole('status')).toHaveTextContent('totals below are incomplete');
    expect(screen.getByText(/eosio\.null/).parentElement).toHaveTextContent('could not be read');
    expect(screen.getByText(/Could not read: Alcor positions/)).toBeInTheDocument();
  });

  it('explains an empty history and summarises recorded days, per account in the panel', async () => {
    const snap = summarize([buildAccount(raw('alpha'), prices, 0.5, { taco: [], defibox: [] })], prices, 0.5, 0, 1);
    read = async () => snap;
    history = async () => ({ points: [], missing: 0 });
    const first = show();
    expect(await screen.findByText(/No history has been recorded yet/)).toBeInTheDocument();
    expect(screen.getByText(/No history is recorded for this account yet/)).toBeInTheDocument();
    first.unmount();

    const point = (date: string, total: number, alpha: number) => ({
      date, total, exOwn: total / 2, liquid: 0, staked: 0, pooled: 0, ram: 0, waxUsd: 0.01, accounts: { alpha },
      parts: { alpha: { liquid: alpha, staked: 0, pooled: 0, ram: 0, total: alpha } },
    });
    history = async () => ({ points: [point('2026-12-12', 1000, 100), point('2026-12-13', 1100, 150)], missing: 0 });
    show();
    expect(await screen.findByText('2 days recorded · +10.0% over the range shown')).toBeInTheDocument();
    expect(within(screen.getByTestId('reserve-detail')).getByText(/\+50\.0% over the range shown/)).toBeInTheDocument();
    history = async () => ({ points: [], missing: 0 });
  });

  it('marks rebuilt days and leaves a day with an unestablished part off the line', async () => {
    const snap = summarize([buildAccount(raw('alpha'), prices, 0.5, { taco: [], defibox: [] })], prices, 0.5, 0, 1);
    read = async () => snap;
    const point = (date: string, total: number, over: object = {}) => ({
      date, total, exOwn: total / 2, liquid: 0, staked: 0, pooled: 0, ram: 0, waxUsd: 0.01,
      accounts: { alpha: total / 10 }, rebuilt: true, gaps: {}, omitted: [], ...over,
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
    // The gap is in another account, so alpha's own charts keep that day.
    const detail = within(screen.getByTestId('reserve-detail'));
    expect(detail.getByText(/\+50\.0% over the range shown/)).toBeInTheDocument();
    expect(detail.queryByText(/could not be established/)).toBeNull();
    history = async () => ({ points: [], missing: 0 });
  });

  it('keeps days from before liquidity was recorded and tells the viewer it is left out', async () => {
    const snap = summarize([buildAccount(raw('alpha'), prices, 0.5, { taco: [], defibox: [] })], prices, 0.5, 0, 1);
    read = async () => snap;
    const point = (date: string, total: number, noLp: boolean) => ({
      date, total, exOwn: total / 2, liquid: 0, staked: 0, pooled: noLp ? 0 : 400, ram: 0, waxUsd: 0.01,
      accounts: { alpha: total }, parts: { alpha: { liquid: total, staked: 0, pooled: 0, ram: 0, total } },
      rebuilt: true, gaps: {}, omitted: [], noLp,
    });
    history = async () => ({ points: [point('2025-03-01', 500, true), point('2026-09-11', 600, true), point('2026-09-12', 1000, false)], missing: 0 });
    show();
    // The early days are on the line: the range starts from the first of them.
    expect(await screen.findByText('3 days recorded (3 rebuilt) · +100.0% over the range shown')).toBeInTheDocument();
    expect(screen.getByTestId('reserves-no-liquidity-note')).toHaveTextContent(/Liquidity positions were not recorded before 12 Sep 2026\./);
    expect(screen.getByTestId('reserve-detail-no-liquidity-note')).toHaveTextContent('earliest 2 days shown');
    // Pooled liquidity is unknown on those days, so its line starts at the first recorded day (no change yet), not at zero.
    fireEvent.click(screen.getByRole('button', { name: /Pooled liquidity/ }));
    expect(await screen.findByText('3 days recorded (3 rebuilt) · +0.0% over the range shown')).toBeInTheDocument();
    history = async () => ({ points: [], missing: 0 });
  });

  it('shows every figure in the currency that is picked', async () => {
    const snap = summarize([buildAccount(raw('alpha'), prices, 0.5, { taco: [], defibox: [] })], prices, 0.5, 1000, 1);
    read = async () => snap;
    livePrice = async () => 50_000; // USD per BTC
    show();
    // alpha: 10 liquid WAX + 100 CHEESE-worth + 100 staked + 500 RAM = 710 WAX; WAX is $0.01, CHEESE is 2 WAX.
    const totalCard = () => screen.getByRole('button', { name: /Total treasuries/ });
    await screen.findByTestId('reserve-row-alpha');
    expect(totalCard()).toHaveTextContent('710 WAX');
    const pick = within(screen.getByRole('group', { name: 'Show values in' }));

    fireEvent.click(pick.getByRole('button', { name: 'USD' }));
    expect(totalCard()).toHaveTextContent('$7.10');
    expect(totalCard()).toHaveTextContent('710 WAX');
    expect(within(screen.getByTestId('reserve-row-alpha')).getByText('$5.00')).toBeInTheDocument();

    fireEvent.click(pick.getByRole('button', { name: 'CHEESE' }));
    expect(totalCard()).toHaveTextContent('355 CHEESE');
    expect(screen.getByText(/Permanently out of circulation/).parentElement).toHaveTextContent('1,000 CHEESE, worth 1,000 CHEESE (2,000 WAX)');

    // 710 WAX × $0.01 ÷ $50,000 per BTC
    fireEvent.click(pick.getByRole('button', { name: 'BTC' }));
    await waitFor(() => expect(totalCard()).toHaveTextContent('0.000142 BTC'));
    expect(screen.queryByRole('alert')).toBeNull();
    livePrice = async () => null;
  });

  it('falls back to WAX and says so when a coin price cannot be loaded', async () => {
    const snap = summarize([buildAccount(raw('alpha'), prices, 0.5, { taco: [], defibox: [] })], prices, 0.5, 0, 1);
    read = async () => snap;
    show();
    await screen.findByTestId('reserve-row-alpha');
    fireEvent.click(within(screen.getByRole('group', { name: 'Show values in' })).getByRole('button', { name: 'ETH' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("The ETH price couldn't be loaded right now, so figures are shown in WAX.");
    expect(screen.getByRole('button', { name: /Total treasuries/ })).toHaveTextContent('710 WAX');
  });

  it('says so when nothing can be valued', async () => {
    read = async () => { throw new Error('no prices'); };
    show();
    // The read is retried once before the error shows.
    expect(await screen.findByText(/nothing can be valued right now/, {}, { timeout: 5000 })).toBeInTheDocument();
  });
});
