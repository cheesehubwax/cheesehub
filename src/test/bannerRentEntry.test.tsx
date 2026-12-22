import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { SlotCalendar } from '@/components/bannerads/SlotCalendar';
vi.mock('@/lib/wharfKit', () => ({ closeWharfkitModals: vi.fn(), getTransactPlugins: () => [] }));
vi.mock('@/context/WaxContext', () => ({ useWax: () => ({ accountName: null, session: null }) }));
vi.mock('@/hooks/useAdminAccess', () => ({ useAdminAccess: () => ({ isWhitelisted: false }) }));
vi.mock('@/hooks/useBannerSlots', () => ({ useBannerSlots: () => ({
  slotGroups: [{ time: 1900000000, slots: [1, 2].map(position => ({ time: 1900000000, position, user: 'cheesebannad', ipfsHash: '', websiteUrl: '', rentalType: 'exclusive', isAvailable: true, isOnChain: true, suspended: false })) }],
  pricing: { waxPerDay: 100 }, isLoading: false, refetch: vi.fn(),
}) }));
afterEach(cleanup);
describe('matching banner rental entry points', () => {
  it('opens the same rental controls through Rent and Rent All', () => {
    render(<SlotCalendar />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Rent' })[0]);
    let dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Rent 1 Banner Slot' })).toBeVisible();
    expect(within(dialog).getByText('Selected Slots')).toBeVisible();
    fireEvent.click(within(within(dialog).getByText('Set all to:').parentElement!).getByRole('button', { name: 'Shared' }));
    expect(within(dialog).getByText('70.00 WAX total')).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getAllByRole('checkbox')[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Rent All' }));
    dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Rent 1 Banner Slot' })).toBeVisible();
    expect(within(dialog).getByText('Selected Slots')).toBeVisible();
    expect(within(dialog).getByLabelText(/IPFS Hash/)).toBeVisible();
    expect(within(dialog).getByLabelText(/Website URL/)).toBeVisible();
  });
  it('keeps a bulk selection separate from a directly rented slot', () => {
    render(<SlotCalendar />);
    fireEvent.click(screen.getAllByRole('checkbox')[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Rent' }));
    expect(within(screen.getByRole('dialog')).getByText('Pos 2')).toBeVisible();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rent All' }));
    expect(within(screen.getByRole('dialog')).getByText('Pos 1')).toBeVisible();
  });
});
