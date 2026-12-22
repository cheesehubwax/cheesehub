import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { PreviewBannerDialog } from '@/components/bannerads/SlotCalendar';
import type { BannerSlot } from '@/hooks/useBannerSlots';

vi.mock('@/lib/wharfKit', () => ({ closeWharfkitModals: vi.fn(), getTransactPlugins: () => [] }));
vi.mock('@/lib/ipfsGateways', () => ({
  extractIpfsHash: (value: string) => value.replace(/^https:\/\/gateway.example\/ipfs\//, ''),
  raceIpfsImage: (hash: string) => Promise.resolve(hash === 'unavailable' ? null : { url: `https://gateway.example/ipfs/${hash}`, index: 0 }),
  IPFS_GATEWAYS: ['https://gateway.example/ipfs/'],
}));
afterEach(cleanup);
const slot: BannerSlot = { time: 1900000000, position: 1, user: 'alice', ipfsHash: 'first', websiteUrl: 'https://alice.example', rentalType: 'shared', sharedUser: 'bob', sharedIpfsHash: 'second', sharedWebsiteUrl: 'https://bob.example', isAvailable: false, isOnChain: true, suspended: false };
const open = (changes: Partial<BannerSlot> = {}) => render(<PreviewBannerDialog open onOpenChange={() => {}} slot={{ ...slot, ...changes }} />);
describe('admin preview of all rented banners', () => {
  it('shows both shared banners and each corresponding website', async () => {
    open();
    expect(await screen.findByRole('img', { name: 'Banner by alice' })).toHaveAttribute('src', 'https://gateway.example/ipfs/first');
    expect(await screen.findByRole('img', { name: 'Banner by bob' })).toHaveAttribute('src', 'https://gateway.example/ipfs/second');
    expect(within(screen.getByRole('region', { name: 'Shared renter' })).getByRole('link')).toHaveAttribute('href', 'https://bob.example');
  });
  it('does not omit a shared renter with missing artwork', async () => {
    open({ sharedIpfsHash: '', sharedWebsiteUrl: '' });
    expect(screen.getByText('⚠️ No banner uploaded yet by bob.')).toBeVisible();
    expect(await screen.findByRole('img', { name: 'Banner by alice' })).toBeVisible();
  });
  it('keeps two separate previews even when both halves have the same renter', async () => {
    open({ sharedUser: 'alice' });
    expect(await within(screen.getByRole('region', { name: 'Primary renter' })).findByRole('img')).toHaveAttribute('src', 'https://gateway.example/ipfs/first');
    expect(await within(screen.getByRole('region', { name: 'Shared renter' })).findByRole('img')).toHaveAttribute('src', 'https://gateway.example/ipfs/second');
  });
  it('shows an explicit failure instead of silently losing an image', async () => {
    open({ sharedIpfsHash: 'unavailable' });
    expect(await screen.findByText('Banner could not be loaded. It has not been reviewed.')).toBeVisible();
    expect(await screen.findByRole('img', { name: 'Banner by alice' })).toBeVisible();
  });
  it('shows only the renter for an exclusive slot', async () => {
    open({ rentalType: 'exclusive' });
    expect(await screen.findByRole('img', { name: 'Banner by alice' })).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Shared renter' })).toBeNull();
  });
  it('identifies the standby half for an open shared slot', async () => {
    open({ sharedUser: undefined });
    expect(screen.getByText(/Shared half is open/)).toBeVisible();
    expect(await screen.findByRole('img', { name: 'Banner by alice' })).toBeVisible();
  });
});
