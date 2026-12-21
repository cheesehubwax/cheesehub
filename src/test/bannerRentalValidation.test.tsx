import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { bannerRentalError } from '@/components/bannerads/rentalValidation';
import { RentSlotDialog } from '@/components/bannerads/RentSlotDialog';
import { BulkRentDialog } from '@/components/bannerads/BulkRentDialog';

const { transact } = vi.hoisted(() => ({ transact: vi.fn() }));
vi.mock('@/context/WaxContext', () => ({ useWax: () => ({ session: {
  actor: 'tester', permissionLevel: { actor: 'tester', permission: 'active' }, transact,
} }) }));
vi.mock('@/lib/wharfKit', () => ({ closeWharfkitModals: vi.fn(), getTransactPlugins: () => [] }));
vi.mock('@/components/bannerads/SlotCalendar', () => ({ formatSlotDateUTC: () => 'Tomorrow' }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

const hash = 'bafkreiboplxjqffji562begutm4zxcsybcsdinoh5ohgbgsz7hxbcyq334';
describe('banner rental completeness', () => {
  beforeEach(() => { cleanup(); transact.mockReset().mockResolvedValue({ resolved: { transaction: { id: 'test' } } }); });
  it.each(['', '   ', 'not-a-hash', 'https://gateway.example/ipfs/' + hash])('rejects missing or invalid hash %s', value => {
    expect(bannerRentalError(value, 'https://example.com')).not.toBeNull();
  });
  it.each(['', '   ', 'example.com', 'javascript:alert(1)', 'https://walletconnect-dapp.org', 'https://user:pass@example.com'])('rejects missing, unsafe or blocked website %s', value => {
    expect(bannerRentalError(hash, value)).not.toBeNull();
  });
  it('accepts complete trimmed details and IPFS image paths', () => {
    expect(bannerRentalError(' ' + hash + '/banner.png ', ' https://example.com ')).toBeNull();
  });
  for (const mode of ['single', 'shared', 'bulk'] as const) {
    it(`${mode} does not offer payment until both fields and acknowledgement are complete`, async () => {
      const common = { open: true, onOpenChange: vi.fn(), onSuccess: vi.fn(), waxPricePerDay: 100 };
      if (mode === 'bulk') render(<BulkRentDialog {...common} selections={[{time: 1900000000, position: 1, isJoining: true, rentalMode: 'shared'}]} onRemoveSlot={vi.fn()} onUpdateSlotMode={vi.fn()} />);
      else render(<RentSlotDialog {...common} startTime={1900000000} position={1} isJoining={mode === 'shared'} />);
      const pay = screen.getByRole('button', { name: mode === 'bulk' ? /^Rent 1 Slot$/ : /^Rent Slot$/ });
      fireEvent.click(screen.getByRole('checkbox'));
      expect(pay).toBeDisabled();
      fireEvent.click(pay);
      expect(transact).not.toHaveBeenCalled();
      fireEvent.change(screen.getByLabelText('IPFS Hash', { exact: false }), { target: { value: hash } });
      expect(pay).toBeDisabled();
      fireEvent.change(screen.getByLabelText('Website URL', { exact: false }), { target: { value: 'https://walletconnect-dapp.org' } });
      expect(pay).toBeDisabled();
      fireEvent.change(screen.getByLabelText('Website URL', { exact: false }), { target: { value: ' https://example.com ' } });
      expect(pay).toBeEnabled();
      fireEvent.click(pay);
      await waitFor(() => expect(transact).toHaveBeenCalledOnce());
      const actions = transact.mock.calls[0][0].actions;
      expect(actions.map((a: {name: string}) => a.name)).toEqual(['transfer', mode === 'single' ? 'editadbanner' : 'editsharedad']);
      expect(actions[1].data).toMatchObject({ ipfs_hash: hash, website_url: 'https://example.com' });
    });
  }
});