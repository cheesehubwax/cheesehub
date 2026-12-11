import { saveKey } from './cryptLockedFixture';
import { act, fireEvent, render as renderUi, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { keyView, plainKeyFile, secretB64 } from './cryptTestKeys';
import type { Session } from '@wharfkit/session';
import { generateKey, loadKey, toPublicFile } from '@/lib/cheeseCrypt';
import { accountAvatar } from '@/lib/cryptAvatar';
import { loadLockedEnvelope, LOCK_TX_EXPIRATION, clearVerifiedKeys } from '@/lib/cryptKeyLock';
import { clearSessionKeys } from '@/lib/cheeseCrypt';
import { loadPendingSetup } from '@/lib/cryptKeySetupRecovery';
import { Messenger } from '@/pages/CheeseCrypt';

const calls = vi.hoisted(() => ({ update: vi.fn(), recall: vi.fn(), writable: vi.fn(), transact: vi.fn(), backup: vi.fn(), checkPayment: vi.fn(), findPayment: vi.fn() }));
vi.mock('@/lib/cryptKeySetupRecovery', async original => ({ ...await original<typeof import('@/lib/cryptKeySetupRecovery')>(), checkCreationPayment: calls.checkPayment, findRecentCreationPayment: calls.findPayment }));
vi.mock('@/hooks/useWaxTransaction', () => ({ useWaxTransaction: () => ({ executeTransaction: calls.transact }) }));
vi.mock('@/context/WaxContext', () => ({ useWax: vi.fn() }));
vi.mock('@/components/Layout', () => ({ Layout: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/lib/cheeseCrypt', async original => ({ ...await original<typeof import('@/lib/cheeseCrypt')>(), fetchMessages: async () => [], fetchContractStream: async (_a: string, c: number) => ({ rows: [], cursor: c, complete: true }) }));
vi.mock('@/lib/cryptVault', async original => ({ ...await original<typeof import('@/lib/cryptVault')>(), recallVault: calls.recall, vaultWritable: calls.writable, replaceWithLocked: calls.update, rememberVault: async () => {} }));
vi.mock('@/components/crypt/VaultPrompt', () => ({ VaultPrompt: ({ cryptKey, onSaved, onDownload }: { cryptKey: unknown; onSaved: (root: unknown) => void; onDownload: () => void }) => <div><button onClick={() => { calls.backup(cryptKey); onSaved({}); }}>Save backup</button><button onClick={() => { calls.backup(cryptKey); onDownload(); }}>Download backup</button></div> }));

const props = { account: 'alice', session: { actor: 'alice', walletPlugin: { id: 'anchor' }, transact: async () => ({ resolved: { transaction: { expiration: LOCK_TX_EXPIRATION } }, signatures: ['SIG_K1_abc'] }), permissionLevel: { actor: 'alice', permission: 'active' } } as unknown as Session };
const render = (ui: React.ReactElement) => renderUi(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  calls.recall.mockResolvedValue(null); calls.writable.mockResolvedValue(true); calls.update.mockResolvedValue(undefined);
  calls.transact.mockResolvedValue({ success: false });
  calls.checkPayment.mockResolvedValue(undefined);
  calls.findPayment.mockResolvedValue(null);
  Element.prototype.scrollIntoView = vi.fn();
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
async function payCreation() {
  expect(loadKey('alice')).toBeNull();
  const pay = await screen.findByRole('button', { name: 'Pay 500 CHEESE & create key' });
  
  calls.transact.mockResolvedValueOnce({ success: true, txId: 'confirmed-create-tx' });
  await act(async () => { fireEvent.click(pay); });
  await approveLocks();
  await screen.findByRole('button', { name: 'Save backup' });
}
async function approveLocks() {
  fireEvent.click(await screen.findByRole('button', { name: 'Approve lock signature 1 (Free)' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Approve lock signature 2 (Free)' }));
}
describe('profile-first key setup', () => {
  it('automatically recovers a recent payment with the chosen profile and no second charge', async () => {
    const txId = 'b'.repeat(64);
    calls.findPayment.mockResolvedValue(txId);
    render(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a new key' }));
    fireEvent.change(await screen.findByLabelText('CHEESECrypt name'), { target: { value: 'Recovered Alice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    await approveLocks();
    await screen.findByRole('button', { name: 'Save backup' });
    expect(calls.checkPayment).toHaveBeenCalledWith('alice', txId);
    expect(calls.transact).not.toHaveBeenCalled();
    expect(loadKey('alice')?.displayName).toBe('Recovered Alice');
  });
  it('rechecks immediately before payment and recovers a payment found by the final guard', async () => {
    const txId = 'c'.repeat(64);
    calls.findPayment.mockResolvedValueOnce(null).mockResolvedValueOnce(txId);
    render(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a new key' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use defaults' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pay 500 CHEESE & create key' }));
    await approveLocks();
    await screen.findByRole('button', { name: 'Save backup' });
    expect(calls.findPayment).toHaveBeenCalledTimes(2);
    expect(calls.transact).not.toHaveBeenCalled();
    expect(loadKey('alice')).not.toBeNull();
  });
  it('does not request Anchor payment when the final guard cannot verify recent history', async () => {
    calls.findPayment.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('History unavailable'));
    render(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a new key' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use defaults' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pay 500 CHEESE & create key' }));
    await waitFor(() => expect(calls.findPayment).toHaveBeenCalledTimes(2));
    expect(calls.transact).not.toHaveBeenCalled();
    expect(loadKey('alice')).toBeNull();
  });
  it('keeps payment disabled when the recent-payment check fails, then allows an explicit retry', async () => {
    calls.findPayment.mockRejectedValueOnce(new Error('History unavailable'));
    render(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a new key' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use defaults' }));
    expect(await screen.findByRole('button', { name: 'Payment paused' })).toBeDisabled();
    expect(calls.transact).not.toHaveBeenCalled();
    calls.findPayment.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole('button', { name: 'Retry payment check' }));
    expect(await screen.findByRole('button', { name: 'Pay 500 CHEESE & create key' })).toBeEnabled();
  });
  it('finishes a verified recent payment without broadcasting another fee', async () => {
    render(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Paid recently? Check transaction' }));
    const txId = 'a'.repeat(64);
    fireEvent.change(screen.getByLabelText('Key-creation transaction ID'), { target: { value: txId } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check payment & finish setup' })); });
    await approveLocks();
    await screen.findByRole('button', { name: 'Save backup' });
    expect(calls.checkPayment).toHaveBeenCalledWith('alice', txId);
    expect(calls.transact).not.toHaveBeenCalled();
    expect(loadKey('alice')?.publicKey).toBe(loadLockedEnvelope('alice')?.publicKey);
    expect(loadPendingSetup('alice')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save backup' }));
    expect(calls.backup).toHaveBeenCalledWith(loadLockedEnvelope('alice'));
  });
  it('does not generate or charge when recent payment cannot be verified', async () => {
    calls.checkPayment.mockRejectedValueOnce(new Error('No verified payment'));
    render(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Paid recently? Check transaction' }));
    fireEvent.change(screen.getByLabelText('Key-creation transaction ID'), { target: { value: 'a'.repeat(64) } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check payment & finish setup' })); });
    expect(loadKey('alice')).toBeNull();
    expect(calls.transact).not.toHaveBeenCalled();
    expect(loadPendingSetup('alice')).toBeNull();
  });
  it('reopens the sealed checkpoint after remount without replacing the paid key or paying again', async () => {
    let signatures = 0;
    const mobileProps = { ...props, session: { ...props.session, transact: async () => {
      if (++signatures === 2) throw new Error('Mobile app interrupted');
      return { resolved: { transaction: { expiration: LOCK_TX_EXPIRATION } }, signatures: ['SIG_K1_abc'] };
    } } as unknown as Session };
    const first = render(<Messenger {...mobileProps} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a new key' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use defaults' }));
    calls.transact.mockResolvedValueOnce({ success: true, txId: 'a'.repeat(64) });
    const paymentButton = await screen.findByRole('button', { name: 'Pay 500 CHEESE & create key' });
    await act(async () => { fireEvent.click(paymentButton); });
    await approveLocks();
    await screen.findByRole('button', { name: 'Retry this free signature' });
    const staged = loadPendingSetup('alice')?.file;
    expect(staged).not.toBeNull();
    expect(staged).not.toBeUndefined();
    expect(loadKey('alice')).toBeNull();
    first.unmount(); clearSessionKeys(); clearVerifiedKeys();
    render(<Messenger {...props} />);
    expect(screen.queryByRole('button', { name: 'Create a new key' })).not.toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Unlock saved key with Anchor' })); });
    expect(loadKey('alice')?.publicKey).toBe(staged?.publicKey);
    expect(loadLockedEnvelope('alice')?.publicKey).toBe(staged?.publicKey);
    expect(calls.transact).toHaveBeenCalledTimes(1);
    expect(loadPendingSetup('alice')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Save backup' }));
    expect(calls.backup).toHaveBeenCalledWith(loadLockedEnvelope('alice'));
  });
  it('menu publishing requires fresh consent, keeps rejected requests open and sends only the public key with the 80/20 fee', async () => {
    const key = generateKey('alice'); await saveKey(key);
    render(<Messenger {...props} />);
    const openPublish = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Publish my key on chain (0.0100 CHEESE)' }));
      return within(await screen.findByRole('dialog'));
    };
    let dialog = await openPublish();
    expect(calls.transact).not.toHaveBeenCalled();
    
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    dialog = await openPublish();
    await act(async () => { fireEvent.click(dialog.getByRole('button', { name: 'OK' })); });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Publish my key on chain' })); });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(calls.transact).toHaveBeenCalledTimes(1);
    expect(calls.transact.mock.calls[0][0].map((a: { data: unknown }) => a.data)).toEqual([
      { from: 'alice', to: 'eosio.null', quantity: '0.0080 CHEESE', memo: `CRYPTKEY1:${key.publicKey}` },
      { from: 'alice', to: 'xcheeseliqst', quantity: '0.0020 CHEESE', memo: `CRYPTKEY1:${key.publicKey}` },
    ]);
    expect(localStorage.getItem('cheesecrypt-public-inbox-alice')).not.toBe('true');
    calls.transact.mockResolvedValueOnce({ success: true, txId: 'confirmed-publish' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Publish my key on chain' })); });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
  it.each(['Save backup', 'Download backup'])('creates default-profile keys before %s, then offers sharing without repeating setup', async action => {
    const view = render(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a new key' }));
    expect(loadKey('alice')).toBeNull();
    expect(screen.queryByRole('button', { name: action })).not.toBeInTheDocument();
    await screen.findByLabelText('CHEESECrypt name');
    fireEvent.click(screen.getByRole('button', { name: 'Use defaults' }));
    await payCreation();
    const original = loadKey('alice');
    expect(original?.avatar).toEqual(accountAvatar('alice'));
    fireEvent.click(screen.getByRole('button', { name: action }));
    expect(calls.backup).toHaveBeenCalledWith(loadLockedEnvelope('alice'));
    expect(await screen.findByText('📣 Share your public key')).toBeInTheDocument();
    expect(loadKey('alice')?.displayName).toBeUndefined();
    if (!original) throw new Error('Key not created');
    expect(toPublicFile(original).avatar).toEqual(accountAvatar('alice'));
    view.unmount();
    render(<Messenger {...props} />);
    await waitFor(() => expect(screen.queryByLabelText('CHEESECrypt name')).not.toBeInTheDocument());
  });
  it('includes the chosen profile in the first private backup and public file', async () => {
    render(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a new key' }));
    expect(loadKey('alice')).toBeNull();
    fireEvent.change(await screen.findByLabelText('CHEESECrypt name'), { target: { value: 'Alice Cheese' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save profile' })); });
    await payCreation();
    const created = loadKey('alice');
    expect(created?.displayName).toBe('Alice Cheese');
    expect(created?.avatar).toEqual(accountAvatar('alice'));
    expect(screen.queryByText('📣 Share your public key')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save backup' }));
    expect(calls.backup).toHaveBeenCalledWith(loadLockedEnvelope('alice'));
    if (!created) throw new Error('Key not created');
    expect(toPublicFile(created)).toMatchObject({ avatar: created.avatar, displayName: 'Alice Cheese', publicKey: created.publicKey });
    expect(toPublicFile(created)).not.toHaveProperty('secretKey');
  });
  it.each([
    ['Save profile', 'Alice Cheese'],
    ['Use defaults', null],
  ])('opens the share-key prompt after profile setup via %s', async (action, name) => {
    render(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a new key' }));
    if (name) fireEvent.change(await screen.findByLabelText('CHEESECrypt name'), { target: { value: name } });
    else await screen.findByLabelText('CHEESECrypt name');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: action })); });
    await payCreation();
    fireEvent.click(screen.getByRole('button', { name: 'Save backup' }));
    expect(await screen.findByText('📣 Share your public key')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save public key file' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish my key on chain' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Maybe later' }));
    await waitFor(() => expect(screen.queryByText('📣 Share your public key')).not.toBeInTheDocument());
  });
  it.each([{ success: false, txId: null }, { success: true, txId: null }])('does not create a key after failed or unverified payment: %o', async result => {
    render(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a new key' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use defaults' }));
    calls.transact.mockResolvedValueOnce(result);
    const paymentButton = await screen.findByRole('button', { name: 'Pay 500 CHEESE & create key' });
    await act(async () => { fireEvent.click(paymentButton); });
    expect(loadKey('alice')).toBeNull();
    expect(calls.transact.mock.calls[0][0].map((a: { data: unknown }) => a.data)).toEqual([
      { from: 'alice', to: 'eosio.null', quantity: '400.0000 CHEESE', memo: 'CHEESECrypt key creation fee' },
      { from: 'alice', to: 'xcheeseliqst', quantity: '100.0000 CHEESE', memo: 'CHEESECrypt key creation fee' },
    ]);
  });
  it('loads an existing private key for free', async () => {
    const existing = generateKey('alice');
    const { container } = render(<Messenger {...props} />);
    const input = container.querySelector('input[type="file"]');
    if (!input) throw new Error('Missing import');
    const file = new File([], 'key.json');
    Object.defineProperty(file, 'text', { value: async () => JSON.stringify(plainKeyFile(existing)) });
    await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
    expect(loadKey('alice')).toBeNull();
    expect(screen.getByRole('button', { name: 'Lock key to continue' })).toBeEnabled();
    expect(calls.transact).not.toHaveBeenCalled();
  });
  it('preserves the selected profile after wallet rejection and permits retry without double payment', async () => {
    render(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a new key' }));
    fireEvent.change(await screen.findByLabelText('CHEESECrypt name'), { target: { value: 'Alice Cheese' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    calls.transact.mockRejectedValueOnce(new Error('Wallet rejected'));
    const paymentButton = await screen.findByRole('button', { name: 'Pay 500 CHEESE & create key' });
    await act(async () => { fireEvent.click(paymentButton); });
    expect(loadKey('alice')).toBeNull();
    let confirmPayment: ((value: { success: boolean; txId: string }) => void) | undefined;
    calls.transact.mockImplementationOnce(() => new Promise(resolve => { confirmPayment = resolve; }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pay 500 CHEESE & create key' }));
    expect(screen.getByRole('button', { name: 'Finishing setup…' })).toBeDisabled();
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(2));
    await act(async () => { confirmPayment?.({ success: true, txId: 'confirmed' }); });
    await approveLocks();
    await screen.findByRole('button', { name: 'Save backup' });
    expect(loadKey('alice')?.displayName).toBe('Alice Cheese');
    expect(calls.transact).toHaveBeenCalledTimes(2);
  });
  it('cancels creation without charging or generating a key', async () => {
    render(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a new key' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use defaults' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(loadKey('alice')).toBeNull();
    expect(calls.transact).not.toHaveBeenCalled();
  });
  it.each(['success', 'failure', 'denied', 'no folder'])('keeps the same encryption keys and refreshes or downloads a backup after edits: %s', async outcome => {
    const original = generateKey('alice'); await saveKey(original);
    const root = { name: 'cheesecrypt' };
    calls.recall.mockResolvedValue(outcome === 'no folder' ? null : root);
    if (outcome === 'failure') calls.update.mockRejectedValue(new Error('Mismatched backup'));
    if (outcome === 'denied') calls.writable.mockResolvedValue(false);
    render(<Messenger {...props} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }));
    fireEvent.change(await screen.findByLabelText('CHEESECrypt name'), { target: { value: 'Updated Alice' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save profile' })); });
    const updated = loadKey('alice');
    expect(updated).toMatchObject({ publicKey: original.publicKey, displayName: 'Updated Alice', avatar: accountAvatar('alice') });
    expect(updated?.secretKey).toBe(original.secretKey);
    expect(screen.queryByLabelText('CHEESECrypt name')).not.toBeInTheDocument();
    if (outcome === 'success' || outcome === 'failure') expect(calls.update).toHaveBeenCalledWith(root, loadLockedEnvelope('alice'), updated);
    else expect(calls.update).not.toHaveBeenCalled();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(outcome === 'success' ? 0 : 1);
  });
  it('requires terms and stays open after an unsuccessful publish', async () => {
    render(<Messenger {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create a new key' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use defaults' }));
    await payCreation();
    fireEvent.click(screen.getByRole('button', { name: 'Save backup' }));
    const publish = screen.getByRole('button', { name: 'Publish my key on chain' });
    
    fireEvent.click(publish);
    await waitFor(() => expect(calls.transact).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('📣 Share your public key')).toBeInTheDocument();
  });
});