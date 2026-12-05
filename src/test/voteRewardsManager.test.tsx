import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoteRewardsManager } from '@/components/wallet/VoteRewardsManager';

const io = vi.hoisted(() => ({ fetch: vi.fn(), endpoints: vi.fn() }));
vi.mock('@/context/WaxContext', () => ({ useWax: () => ({ accountName: 'test.cheese', session: null }) }));
vi.mock('@/lib/fetchWithFallback', () => ({ fetchWithFallback: io.fetch }));
vi.mock('@/lib/endpointHealth', () => ({ resolveEndpoints: io.endpoints }));
vi.mock('@/lib/wharfKit', () => ({ closeWharfkitModals: vi.fn(), getTransactPlugins: vi.fn() }));

let bucket: number | undefined;

beforeEach(() => {
  bucket = 100 * 100_000_000;
  vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
  io.endpoints.mockResolvedValue(['https://health-first.test']);
  io.fetch.mockImplementation(async (_endpoints, _path, options) => {
    const { table } = JSON.parse(options.body);
    const row = table === 'voters' ? {
      owner: 'test.cheese', staked: 1_000 * 100_000_000,
      proxy: 'bigmikeproxy', producers: [], unpaid_voteshare: '1000',
      unpaid_voteshare_change_rate: '1',
      unpaid_voteshare_last_updated: '2027-01-15T08:00:00.000',
    } : {
      voters_bucket: bucket, total_unpaid_voteshare: '86400000',
      total_voteshare_change_rate: '100',
      total_unpaid_voteshare_last_updated: '2027-01-15T08:00:00.000',
    };
    return { json: async () => ({ rows: [row] }) };
  });
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.clearAllMocks(); });

describe('Vote Rewards APR display', () => {
  it('reads health-ordered chain data and displays the annualised rate for a proxy voter', async () => {
    render(<VoteRewardsManager />);
    expect(await screen.findByText('3.65%')).toBeInTheDocument();
    expect(screen.getByText('0.10000000', { exact: false })).toBeInTheDocument();
    expect(io.endpoints).toHaveBeenCalledWith('chain-api');
    expect(io.fetch.mock.calls.every(call => call[0][0] === 'https://health-first.test')).toBe(true);
  });

  it('refreshes APR from the new pool snapshot', async () => {
    render(<VoteRewardsManager />);
    await screen.findByText('3.65%');
    bucket = 200 * 100_000_000;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh Rewards' }));
    expect(await screen.findByText('7.30%')).toBeInTheDocument();
    expect(screen.getByText('0.20000000', { exact: false })).toBeInTheDocument();
  });

  it('does not keep a stale APR when the refreshed reward bucket is unavailable', async () => {
    render(<VoteRewardsManager />);
    await screen.findByText('3.65%');
    bucket = undefined;
    fireEvent.click(screen.getByRole('button', { name: 'Refresh Rewards' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Refresh Rewards' })).toBeEnabled());
    expect(screen.queryByText('3.65%')).not.toBeInTheDocument();
    expect(screen.queryByText('0.00%')).not.toBeInTheDocument();
  });
});