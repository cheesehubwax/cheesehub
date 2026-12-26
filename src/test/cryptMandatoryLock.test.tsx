import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keyView, plainKeyFile, secretB64 } from './cryptTestKeys';
import type { Session } from '@wharfkit/session';
import { clearSessionKeys, generateKey, loadContacts, loadKey, saveContact } from '@/lib/cheeseCrypt';
import { loadLockedEnvelope, LOCK_TX_EXPIRATION, saveLockedEnvelope, sealKey, clearVerifiedKeys } from '@/lib/cryptKeyLock';
import { Messenger } from '@/pages/CheeseCrypt';
import { copyChatText, saveClipboardCleanup } from '@/lib/cryptClipboard';

const calls = vi.hoisted(() => ({ pay: vi.fn(), sign: vi.fn(), download: vi.fn(), fetch: vi.fn(), findPayment: vi.fn() }));
vi.mock('@/hooks/useWaxTransaction', () => ({ useWaxTransaction: () => ({ executeTransaction: calls.pay }) }));
vi.mock('@/lib/cryptKeySetupRecovery', async original => ({ ...await original<typeof import('@/lib/cryptKeySetupRecovery')>(), findRecentCreationPayment: calls.findPayment }));
vi.mock('@/lib/cheeseCrypt', async original => ({ ...await original<typeof import('@/lib/cheeseCrypt')>(), fetchMessages: calls.fetch, fetchContractStream: async (a: string, c: number) => ({ rows: await calls.fetch(a), cursor: c, complete: true }) }));
vi.mock('@/lib/cryptVault', async original => ({ ...await original<typeof import('@/lib/cryptVault')>(), recallVault: async () => null }));
vi.mock('@/components/crypt/cryptDownload', async original => ({ ...await original<typeof import('@/components/crypt/cryptDownload')>(), download: calls.download }));
const session = { actor: 'alice', permission: 'active', permissionLevel: { actor: 'alice', permission: 'active' }, walletPlugin: { id: 'anchor' }, transact: calls.sign } as unknown as Session;
const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const permissionsDescriptor = Object.getOwnPropertyDescriptor(navigator, 'permissions');
afterEach(() => {
  saveClipboardCleanup(false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const [key, descriptor] of [['clipboard', clipboardDescriptor], ['permissions', permissionsDescriptor]] as const) {
    if (descriptor) Object.defineProperty(navigator, key, descriptor);
    else Reflect.deleteProperty(navigator, key);
  }
});
async function copiedBeforeLock() {
  vi.stubGlobal('crypto', webcrypto);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const write = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: vi.fn().mockResolvedValue('copied snippet'), writeText: write } });
  Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: vi.fn().mockResolvedValue({ state: 'granted' }) } });
  saveClipboardCleanup(true);
  await copyChatText('copied snippet');
  return write;
}
const mount = (s = session) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Messenger account="alice" session={s} /></QueryClientProvider>);
beforeEach(() => {
  localStorage.clear(); vi.clearAllMocks(); calls.fetch.mockResolvedValue([]);
  calls.findPayment.mockResolvedValue(null);
  calls.pay.mockResolvedValue({ success: true, txId: 'paid' });
  calls.sign.mockResolvedValue({ resolved: { transaction: { expiration: LOCK_TX_EXPIRATION } }, signatures: ['SIG_K1_abc'] });
});

it('legacy keys cannot enter chat until sealed, and sealing preserves identity and friends without payment', async () => {
  const key = generateKey('alice'), friend = generateKey('bob');
  localStorage.setItem('cheesecrypt-key-alice', JSON.stringify(plainKeyFile(key))); saveContact('alice', 'bob', friend.publicKey);
  mount();
  expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
  expect(calls.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Lock key to continue' }));
  await screen.findByRole('button', { name: 'Menu' });
  expect(keyView(loadKey('alice'))).toEqual(keyView(key));
  expect(loadContacts('alice')).toEqual({ bob: friend.publicKey });
  expect(localStorage.getItem('cheesecrypt-key-alice')).toBeNull();
  expect(calls.pay).not.toHaveBeenCalled(); expect(calls.sign).toHaveBeenCalledTimes(2);
  expect(calls.download.mock.calls[0][1]).toMatchObject({ version: 2, publicKey: key.publicKey });
  expect(calls.download.mock.calls[0][1]).not.toHaveProperty('secretKey');
});

it('a cancelled lock after confirmed 500 CHEESE creation retries without charging or exporting plaintext', async () => {
  calls.sign.mockRejectedValueOnce(new Error('Cancelled'));
  mount(); fireEvent.click(screen.getByRole('button', { name: 'Create a new key' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Use defaults' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Pay 500 CHEESE & create key' }));
  const first = await screen.findByRole('button', { name: 'Approve lock signature 1 (Free)' });
  expect(calls.sign).not.toHaveBeenCalled();
  fireEvent.click(first);
  const retry = await screen.findByRole('button', { name: 'Retry this free signature' });
  await waitFor(() => expect(retry).toBeEnabled());
  expect(loadKey('alice')).toBeNull(); expect(loadLockedEnvelope('alice')).toBeNull();
  expect(calls.download).not.toHaveBeenCalled();
  fireEvent.click(retry);
  fireEvent.click(await screen.findByRole('button', { name: 'Approve lock signature 2 (Free)' }));
  await screen.findByRole('button', { name: 'Download the file instead' });
  expect(calls.pay).toHaveBeenCalledTimes(1);
  expect(calls.pay.mock.calls[0][0].map((a: { data: { quantity: string } }) => a.data.quantity)).toEqual(['400.0000 CHEESE', '100.0000 CHEESE']);
  expect(loadLockedEnvelope('alice')?.version).toBe(2);
  expect(localStorage.getItem('cheesecrypt-key-alice')).toBeNull();
});

it('stored envelopes require a fresh explicit unlock after a browser restart, never an automatic wallet prompt', async () => {
  const key = generateKey('alice'); saveLockedEnvelope(await sealKey(async () => 'SIG_K1_abc', key, 'alice'));
  clearSessionKeys(); clearVerifiedKeys();
  mount(); expect(calls.sign).not.toHaveBeenCalled(); expect(calls.fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Unlock saved key with Anchor' }));
  await screen.findByRole('button', { name: 'Menu' });
  expect(calls.sign).toHaveBeenCalledTimes(1); expect(keyView(loadKey('alice'))).toEqual(keyView(key));
});

it('non-Anchor wallets cannot create keys or pay the creation fee', () => {
  mount({ ...session, walletPlugin: { id: 'cloudwallet' } } as unknown as Session);
  expect(screen.getByRole('button', { name: 'Create a new key' })).toBeDisabled();
  expect(calls.pay).not.toHaveBeenCalled();
});

it('importing a plain key stays gated even when its matching envelope is already stored', async () => {
  const key = generateKey('alice'); saveLockedEnvelope(await sealKey(async () => 'SIG_K1_abc', key, 'alice'));
  clearVerifiedKeys();
  const view = mount();
  const input = view.container.querySelector('input[type=file]');
  if (!input) throw new Error('Missing key import');
  const file = new File([], 'legacy.json');
  Object.defineProperty(file, 'text', { value: async () => JSON.stringify(plainKeyFile(key)) });
  await act(async () => { fireEvent.change(input, { target: { files: [file] } }); });
  expect(screen.getByRole('button', { name: 'Lock key to continue' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
  expect(loadKey('alice')).toBeNull(); expect(calls.fetch).not.toHaveBeenCalled();
  expect(calls.sign).not.toHaveBeenCalled(); expect(calls.pay).not.toHaveBeenCalled();
});

it('a signing result arriving after leaving the account cannot persist or export its key', async () => {
  const key = generateKey('alice'); localStorage.setItem('cheesecrypt-key-alice', JSON.stringify(plainKeyFile(key)));
  let finish: ((result: unknown) => void) | undefined;
  calls.sign.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = mount(); fireEvent.click(screen.getByRole('button', { name: 'Lock key to continue' }));
  view.unmount();
  await act(async () => { finish?.({ resolved: { transaction: { expiration: LOCK_TX_EXPIRATION } }, signatures: ['SIG_K1_abc'] }); });
  expect(loadLockedEnvelope('alice')).toBeNull(); expect(calls.download).not.toHaveBeenCalled();
});
it.each([false, true])('locking overwrites the unlocked key at once and stops drawing the chat (cold lock %s)', async cold => {
  const { saveHardening } = await import('@/lib/cryptPanicLock');
  const { saveKey } = await import('@/lib/cheeseCrypt');
  const key = generateKey('alice'); saveLockedEnvelope(await sealKey(async () => 'SIG_K1_abc', key, 'alice')); saveKey(key);
  saveHardening({ cold });
  const onLocked = vi.fn();
  const view = render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Messenger account="alice" session={session} onLocked={onLocked} /></QueryClientProvider>);
  await screen.findByRole('button', { name: 'Menu' });
  expect(key.secretKey.wiped).toBe(false);
  const clipboardWrite = await copiedBeforeLock();
  // Same lock as the Lock now button and Esc Esc; the button itself only shows inside an open chat.
  await act(async () => { fireEvent.keyDown(window, { key: 'L', ctrlKey: true, shiftKey: true }); });
  expect(key.secretKey.wiped).toBe(true);
  expect(loadKey('alice')).toBeNull();
  // Nothing of the chat, and no unlock or setup prompt, is drawn while the lock completes.
  expect(view.container.querySelector('button')).toBeNull();
  await waitFor(() => expect(onLocked).toHaveBeenCalledTimes(1), { timeout: 3000 });
  await waitFor(() => expect(clipboardWrite).toHaveBeenCalledWith(''));
  expect(loadLockedEnvelope('alice') === null).toBe(cold);
  expect(calls.sign).not.toHaveBeenCalled();
});
it.each([false, true])('idle auto-lock overwrites the key and locks only CHEESECrypt, never signing the wallet out (cold lock %s)', async cold => {
  const { saveHardening } = await import('@/lib/cryptPanicLock');
  const { saveKey } = await import('@/lib/cheeseCrypt');
  const key = generateKey('alice'); saveLockedEnvelope(await sealKey(async () => 'SIG_K1_abc', key, 'alice')); saveKey(key);
  saveHardening({ cold });
  const onLocked = vi.fn(), onIdleLocked = vi.fn();
  const view = render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Messenger account="alice" session={session} onLocked={onLocked} onIdleLocked={onIdleLocked} /></QueryClientProvider>);
  await screen.findByRole('button', { name: 'Menu' });
  const clipboardWrite = await copiedBeforeLock();
  // Default idle limit is 30 minutes: one second short does nothing, the full time locks.
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now');
  try {
    clock.mockReturnValue(start + 30 * 60_000 - 60_000);
    await act(async () => { fireEvent.focus(window); });
    expect(key.secretKey.wiped).toBe(false);
    clock.mockReturnValue(start + 31 * 60_000);
    await act(async () => { fireEvent.focus(window); });
  } finally { clock.mockRestore(); }
  expect(key.secretKey.wiped).toBe(true);
  expect(loadKey('alice')).toBeNull();
  expect(view.container.querySelector('button')).toBeNull();
  await waitFor(() => expect(onIdleLocked).toHaveBeenCalledTimes(1), { timeout: 3000 });
  // The site-wide sign-out belongs to the panic lock only, and a later panic key press cannot fire a second lock.
  await act(async () => { fireEvent.keyDown(window, { key: 'L', ctrlKey: true, shiftKey: true }); });
  expect(onLocked).not.toHaveBeenCalled();
  expect(onIdleLocked).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(clipboardWrite).toHaveBeenCalledWith(''));
  expect(loadLockedEnvelope('alice') === null).toBe(cold);
  // The page remounts the messenger with the same connected wallet: it lands on the unlock prompt, not in chat.
  view.unmount(); mount();
  expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
  if (!cold) expect(screen.getByRole('button', { name: 'Unlock saved key with Anchor' })).toBeTruthy();
});
