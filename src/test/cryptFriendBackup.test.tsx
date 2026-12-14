import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { generateKey, loadContacts, removeContact, saveContact, toPublicFile } from '@/lib/cheeseCrypt';
import { useCryptFriendBackup } from '@/hooks/useCryptFriendBackup';
import { CryptFriendBackupDialog } from '@/components/crypt/CryptFriendBackupDialog';
import { VaultFileExistsError, type DirHandle } from '@/lib/cryptVault';
import { saveBlocked } from '@/lib/cryptBlocklist';

const calls = vi.hoisted(() => ({ writable: vi.fn(), write: vi.fn(), pick: vi.fn(), remember: vi.fn(), forget: vi.fn(), download: vi.fn(), supported: true }));
vi.mock('@/lib/cryptVault', async original => ({ ...await original<typeof import('@/lib/cryptVault')>(),
  vaultWritable: calls.writable, saveNewFriendKey: calls.write, pickVault: calls.pick,
  rememberVault: calls.remember, forgetVault: calls.forget, vaultSupported: () => calls.supported,
}));
vi.mock('@/components/crypt/cryptDownload', () => ({ download: calls.download }));
const bob = toPublicFile(generateKey('bob'));
const carol = toPublicFile(generateKey('carol'));
const root = { name: 'cheesecrypt' } as DirHandle;
const setup = (vault: DirHandle | null = root) => {
  const setVault = vi.fn(), saved = vi.fn();
  const hook = renderHook(() => useCryptFriendBackup('alice', vault, setVault, saved));
  return { ...hook, setVault, saved };
};
beforeEach(() => {
  localStorage.clear(); vi.clearAllMocks(); calls.supported = true;
  saveContact('alice', 'bob', bob.publicKey); saveContact('alice', 'carol', carol.publicKey);
  calls.writable.mockResolvedValue(true); calls.write.mockResolvedValue(undefined);
  calls.pick.mockResolvedValue(root); calls.remember.mockResolvedValue(undefined); calls.forget.mockResolvedValue(undefined);
});
describe('automatic confirmed friend backups', () => {
  it('saves public keys silently when the folder is active without asking permission', async () => {
    const { result, saved } = setup();
    act(() => result.current.enqueue(bob));
    await waitFor(() => expect(saved).toHaveBeenCalledWith('bob'));
    expect(calls.write).toHaveBeenCalledWith(root, bob);
    expect(calls.writable).toHaveBeenCalledWith(root, false);
    expect(calls.pick).not.toHaveBeenCalled(); expect(result.current.file).toBeUndefined();
  });
  it('prompts without opening a picker when no folder is connected, and Skip keeps the friend', async () => {
    const { result } = setup(null);
    act(() => result.current.enqueue(bob));
    await waitFor(() => expect(result.current.file).toEqual(bob));
    expect(calls.pick).not.toHaveBeenCalled(); expect(calls.write).not.toHaveBeenCalled();
    act(() => result.current.skip());
    expect(result.current.file).toBeUndefined(); expect(loadContacts('alice').bob).toBe(bob.publicKey);
  });
  it('saves and remembers the picked folder only after the user clicks', async () => {
    const { result, setVault, saved } = setup(null);
    act(() => result.current.enqueue(bob));
    await waitFor(() => expect(result.current.file).toEqual(bob));
    await act(() => result.current.save());
    expect(calls.pick).toHaveBeenCalledTimes(1); expect(calls.write).toHaveBeenCalledWith(root, bob);
    expect(setVault).toHaveBeenCalledWith(root); expect(calls.remember).toHaveBeenCalledWith('alice', root);
    expect(saved).toHaveBeenCalledWith('bob'); expect(result.current.file).toBeUndefined();
  });
  it('requests a revoked folder permission only on the save click and allows retry', async () => {
    calls.writable.mockResolvedValue(false);
    const { result, saved } = setup(); act(() => result.current.enqueue(bob));
    await waitFor(() => expect(result.current.file).toEqual(bob));
    expect(calls.writable.mock.calls.every(([, ask]) => ask === false)).toBe(true);
    await act(() => result.current.save());
    expect(calls.write).not.toHaveBeenCalled(); expect(result.current.error).toMatch(/not granted/);
    calls.writable.mockResolvedValue(true); await act(() => result.current.save());
    expect(saved).toHaveBeenCalledWith('bob'); expect(calls.pick).not.toHaveBeenCalled();
  });
  it('serializes multiple friendships and ignores duplicate confirmation replays', async () => {
    const { result } = setup(null);
    act(() => { result.current.enqueue(bob); result.current.enqueue(bob); result.current.enqueue(carol); });
    await waitFor(() => expect(result.current.file).toEqual(bob));
    act(() => result.current.skip());
    await waitFor(() => expect(result.current.file).toEqual(carol));
    act(() => result.current.skip()); expect(result.current.file).toBeUndefined();
  });
  it('offers saving again when a friend is removed and explicitly re-added in the same session', async () => {
    const { result } = setup(null);
    act(() => result.current.enqueue(bob));
    await waitFor(() => expect(result.current.file).toEqual(bob));
    act(() => result.current.skip());
    removeContact('alice', 'bob'); act(() => result.current.forget('bob'));
    saveContact('alice', 'bob', bob.publicKey); act(() => result.current.enqueue(bob));
    await waitFor(() => expect(result.current.file).toEqual(bob));
  });
  it('does not save keys for unaccepted group members, removed friends or blocked accounts', async () => {
    const { result } = setup(); removeContact('alice', 'bob'); saveBlocked('alice', ['carol']);
    act(() => { result.current.enqueue(bob); result.current.enqueue(carol); });
    expect(calls.write).not.toHaveBeenCalled(); expect(result.current.file).toBeUndefined();
  });
  it('keeps a failed save pending without undoing friendship or reporting success', async () => {
    calls.write.mockRejectedValue(new Error('Disk full'));
    const { result, saved } = setup(); act(() => result.current.enqueue(bob));
    await waitFor(() => expect(result.current.file).toEqual(bob));
    expect(result.current.error).toMatch(/not saved to disk/); expect(saved).not.toHaveBeenCalled();
    expect(loadContacts('alice').bob).toBe(bob.publicKey);
  });
  it('leaves conflicting existing files untouched and offers manual recovery', async () => {
    calls.write.mockRejectedValue(new VaultFileExistsError('friends/bob.json'));
    const { result, saved } = setup(); act(() => result.current.enqueue(bob));
    await waitFor(() => expect(result.current.error).toMatch(/left it untouched/));
    expect(result.current.file).toEqual(bob); expect(saved).not.toHaveBeenCalled();
  });
  it('forgets a moved or deleted folder and keeps a recovery prompt', async () => {
    calls.write.mockRejectedValue(new DOMException('gone', 'NotFoundError'));
    const { result, setVault } = setup(); act(() => result.current.enqueue(bob));
    await waitFor(() => expect(result.current.file).toEqual(bob));
    expect(setVault).toHaveBeenCalledWith(null); expect(calls.forget).toHaveBeenCalledWith(root);
  });
  it('keeps cancellation retryable and never falsely confirms a save', async () => {
    calls.pick.mockRejectedValue(new DOMException('cancel', 'AbortError'));
    const { result, saved } = setup(null); act(() => result.current.enqueue(bob));
    await waitFor(() => expect(result.current.file).toEqual(bob));
    await act(() => result.current.save());
    expect(result.current.file).toEqual(bob); expect(saved).not.toHaveBeenCalled(); expect(calls.write).not.toHaveBeenCalled();
  });
});
describe('friend backup fallback dialog', () => {
  it('offers folder picking and Skip without auto-downloading', () => {
    const save = vi.fn(), skip = vi.fn();
    render(<CryptFriendBackupDialog file={bob} busy={false} error={null} onSave={save} onSkip={skip} />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose folder & save' })); expect(save).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' })); expect(skip).toHaveBeenCalledOnce(); expect(calls.download).not.toHaveBeenCalled();
  });
  it('offers public-file download on unsupported browsers', () => {
    calls.supported = false; const skip = vi.fn();
    render(<CryptFriendBackupDialog file={bob} busy={false} error={null} onSave={vi.fn()} onSkip={skip} />);
    expect(screen.queryByRole('button', { name: 'Choose folder & save' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Download public key' }));
    expect(calls.download).toHaveBeenCalledWith('bob-cheesecrypt-public.json', bob); expect(skip).toHaveBeenCalledOnce();
    expect(bob).not.toHaveProperty('secretKey');
  });
});
