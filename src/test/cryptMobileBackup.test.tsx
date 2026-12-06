import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VaultPrompt } from '@/components/crypt/VaultPrompt';
import { generateKey } from '@/lib/cheeseCrypt';
import { lockSecret, toLockedFile } from '@/lib/cryptKeyLock';

const shared = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
  Object.defineProperty(navigator, 'share', { configurable: true, value: shared });
});
describe('mobile locked backups', () => {
  it('passes only the encrypted account backup to native sharing', async () => {
    const key = generateKey('alice');
    const locked = toLockedFile(key, await lockSecret(key.secretKey, 'SIG_K1_abc'));
    shared.mockResolvedValue(undefined);
    const download = vi.fn();
    render(<VaultPrompt cryptKey={locked} onSaved={vi.fn()} onDownload={download} />);
    expect(shared).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save or share locked backup' })); });
    const file = shared.mock.calls[0][0].files[0] as File;
    expect(file.name).toBe('alice-cheesecrypt-key-PRIVATE.json');
    const text = await new Promise<string>(resolve => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(file); });
    expect(JSON.parse(text)).toEqual(locked);
    expect(text).not.toContain(key.secretKey);
    expect(download).not.toHaveBeenCalled();
  });
  it('does not dismiss or download when native sharing is cancelled', async () => {
    const key = generateKey('alice');
    shared.mockRejectedValueOnce(new DOMException('cancel', 'AbortError'));
    const download = vi.fn();
    render(<VaultPrompt cryptKey={toLockedFile(key, await lockSecret(key.secretKey, 'SIG_K1_abc'))} onSaved={vi.fn()} onDownload={download} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save or share locked backup' })); });
    expect(download).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Download the file instead' }));
    expect(download).toHaveBeenCalledTimes(1);
  });
  it('requires explicit confirmation after sharing before finishing setup', async () => {
    const key = generateKey('alice');
    shared.mockResolvedValueOnce(undefined);
    const confirmed = vi.fn();
    render(<VaultPrompt cryptKey={toLockedFile(key, await lockSecret(key.secretKey, 'SIG_K1_abc'))} onSaved={vi.fn()} onDownload={vi.fn()} onConfirmed={confirmed} guided />);
    expect(screen.queryByRole('button', { name: 'I saved my backup' })).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save or share locked backup' })); });
    expect(confirmed).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'I saved my backup' }));
    expect(confirmed).toHaveBeenCalledTimes(1);
  });
});