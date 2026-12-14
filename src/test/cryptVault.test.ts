import { describe, expect, it } from 'vitest';
import { keyView, plainKeyFile, secretB64 } from './cryptTestKeys';
import { shareableKeyFile } from '@/components/crypt/cryptDownload';
import { DirHandle, VaultFileExistsError, prepareVault, saveNewFriendKey, updatePrivateKeyProfile, writeFriendKey, writePrivateKey } from '@/lib/cryptVault';
import { generateKey, type MessagingKey } from '@/lib/cheeseCrypt';
import type { LockedKeyFile } from '@/lib/cryptKeyLock';

// In-memory folder handle mimicking the browser API.
function fakeDir(name: string): DirHandle & { dirs: Map<string, any>; files: Map<string, string> } {
  const dirs = new Map<string, any>(); const files = new Map<string, string>();
  return {
    name, dirs, files,
    async getDirectoryHandle(n, o) {
      if (!dirs.has(n)) { if (!o?.create) throw new DOMException('x', 'NotFoundError'); dirs.set(n, fakeDir(n)); }
      return dirs.get(n);
    },
    async getFileHandle(n, o) {
      if (!files.has(n) && !o?.create) throw new DOMException('x', 'NotFoundError');
      return { getFile: async () => ({ text: async () => files.get(n) ?? '' }), createWritable: async () => {
        let staged = '';
        return { write: async (d: string) => { staged = d; }, close: async () => { files.set(n, staged); }, abort: async () => {} };
      } };
    },
    async *values() { for (const n of dirs.keys()) yield { kind: 'directory', name: n }; for (const n of files.keys()) yield { kind: 'file', name: n }; },
  };
}
// A stand-in file with text fields only; real unlocked keys are refused by the writer (see below).
const key = { type: 'gpk-msg-key', version: 1, account: 'alice', publicKey: 'p', secretKey: 's', created: '' } as unknown as LockedKeyFile;
const plainBackup = async (root: DirHandle, k: MessagingKey) => writePrivateKey(root, plainKeyFile(k) as unknown as LockedKeyFile);

describe('cheesecrypt key folder', () => {
  it('creates cheesecrypt with "my private key" and "friends" inside the chosen folder', async () => {
    const desktop = fakeDir('Desktop');
    const root = await prepareVault(desktop);
    expect(root.name).toBe('cheesecrypt');
    expect([...(desktop.dirs.get('cheesecrypt').dirs.keys())].sort()).toEqual(['friends', 'my private key']);
  });

  it('reuses a picked folder already named cheesecrypt', async () => {
    const picked = fakeDir('cheesecrypt');
    expect(await prepareVault(picked)).toBe(picked);
  });

  it('refuses to overwrite an existing private key file', async () => {
    const root = await prepareVault(fakeDir('Desktop'));
    await writePrivateKey(root, key);
    const folder = (await root.getDirectoryHandle('my private key')) as ReturnType<typeof fakeDir>;
    const first = folder.files.get('alice-cheesecrypt-key-PRIVATE.json');
    await expect(writePrivateKey(root, { ...key, secretKey: 'other' } as unknown as LockedKeyFile)).rejects.toBeInstanceOf(VaultFileExistsError);
    expect(folder.files.get('alice-cheesecrypt-key-PRIVATE.json')).toBe(first);
  });

  it('saves friends public keys into friends/', async () => {
    const root = await prepareVault(fakeDir('Desktop'));
    await writeFriendKey(root, { type: 'gpk-msg-pubkey', version: 1, account: 'bob', publicKey: 'q' });
    const friends = (await root.getDirectoryHandle('friends')) as ReturnType<typeof fakeDir>;
    expect(JSON.parse(friends.files.get('bob-cheesecrypt-public.json') ?? 'null').publicKey).toBe('q');
  });
  it('automatic saving treats a matching public file as saved without replacing its contents', async () => {
    const root = await prepareVault(fakeDir('Desktop'));
    const file = { type: 'gpk-msg-pubkey' as const, version: 1 as const, account: 'bob', publicKey: generateKey('bob').publicKey };
    await saveNewFriendKey(root, file);
    const friends = await root.getDirectoryHandle('friends') as ReturnType<typeof fakeDir>;
    const before = friends.files.get('bob-cheesecrypt-public.json');
    await saveNewFriendKey(root, { ...file, displayName: 'New display name' });
    expect(friends.files.get('bob-cheesecrypt-public.json')).toBe(before);
  });
  it.each(['other key', 'private file', 'unreadable'])('automatic friend saving never replaces an existing %s', async kind => {
    const root = await prepareVault(fakeDir('Desktop'));
    const file = { type: 'gpk-msg-pubkey' as const, version: 1 as const, account: 'bob', publicKey: generateKey('bob').publicKey };
    const friends = await root.getDirectoryHandle('friends') as ReturnType<typeof fakeDir>;
    const before = kind === 'unreadable' ? '{invalid' : JSON.stringify(kind === 'other key'
      ? { ...file, publicKey: generateKey('bob').publicKey } : plainKeyFile(generateKey('bob')));
    friends.files.set('bob-cheesecrypt-public.json', before);
    await expect(saveNewFriendKey(root, file)).rejects.toBeInstanceOf(VaultFileExistsError);
    expect(friends.files.get('bob-cheesecrypt-public.json')).toBe(before);
  });
  it('updates only profile fields in a matching backup, preserving keys and creation metadata', async () => {
    const root = await prepareVault(fakeDir('Desktop'));
    const original = generateKey('alice');
    await plainBackup(root, original);
    const updated = { ...original, created: 'not a replacement creation date', displayName: 'Alice Cheese', avatar: { version: 1 as const, pixels: '3'.repeat(64) } };
    await updatePrivateKeyProfile(root, updated);
    const dir = await root.getDirectoryHandle('my private key') as ReturnType<typeof fakeDir>;
    expect(JSON.parse(dir.files.get('alice-cheesecrypt-key-PRIVATE.json') ?? 'null')).toEqual({ ...plainKeyFile(original), displayName: updated.displayName, avatar: updated.avatar });
    await updatePrivateKeyProfile(root, { ...original, avatar: undefined, displayName: undefined });
    expect(JSON.parse(dir.files.get('alice-cheesecrypt-key-PRIVATE.json') ?? 'null')).toEqual(plainKeyFile(original));
  });
  it('refuses to write an unlocked key to a file or a download', async () => {
    const root = await prepareVault(fakeDir('Desktop'));
    const unlocked = generateKey('alice');
    await expect(writePrivateKey(root, unlocked as unknown as LockedKeyFile)).rejects.toThrow('unlocked key cannot be saved');
    const dir = await root.getDirectoryHandle('my private key') as ReturnType<typeof fakeDir>;
    expect(dir.files.has('alice-cheesecrypt-key-PRIVATE.json')).toBe(false);
    expect(() => shareableKeyFile('x.json', unlocked)).toThrow('unlocked key cannot be saved');
    expect(JSON.stringify(unlocked)).not.toContain(secretB64(unlocked.secretKey));
  });
  it.each(['different pair', 'wrong account', 'malformed', 'missing', 'different public', 'different secret'])('never overwrites a %s backup', async kind => {
    const root = await prepareVault(fakeDir('Desktop'));
    const current = generateKey('alice');
    const dir = await root.getDirectoryHandle('my private key') as ReturnType<typeof fakeDir>;
    const other = generateKey('alice');
    const raw = kind === 'malformed' ? '{broken' : JSON.stringify(kind === 'different pair' ? plainKeyFile(other) : kind === 'wrong account' ? { ...plainKeyFile(current), account: 'bob' } : kind === 'different public' ? { ...plainKeyFile(current), publicKey: other.publicKey } : kind === 'different secret' ? { ...plainKeyFile(current), secretKey: secretB64(other.secretKey) } : plainKeyFile(current));
    if (kind !== 'missing') dir.files.set('alice-cheesecrypt-key-PRIVATE.json', raw);
    const before = dir.files.get('alice-cheesecrypt-key-PRIVATE.json');
    await expect(updatePrivateKeyProfile(root, { ...current, displayName: 'Updated' })).rejects.toThrow();
    expect(dir.files.get('alice-cheesecrypt-key-PRIVATE.json')).toBe(before);
  });
  it('aborts a failed staged write and leaves the original backup intact', async () => {
    const root = await prepareVault(fakeDir('Desktop'));
    const current = generateKey('alice'); await plainBackup(root, current);
    const dir = await root.getDirectoryHandle('my private key') as ReturnType<typeof fakeDir>;
    const before = dir.files.get('alice-cheesecrypt-key-PRIVATE.json');
    const originalGet = dir.getFileHandle.bind(dir);
    let aborted = false;
    dir.getFileHandle = async (name, options) => ({ ...await originalGet(name, options), createWritable: async () => ({ write: async () => { throw new Error('Disk full'); }, close: async () => { throw new Error('Must not commit'); }, abort: async () => { aborted = true; } }) });
    await expect(updatePrivateKeyProfile(root, { ...current, displayName: 'Updated' })).rejects.toThrow('Disk full');
    expect(aborted).toBe(true);
    expect(dir.files.get('alice-cheesecrypt-key-PRIVATE.json')).toBe(before);
  });
});

describe('shared friends folder', () => {
  it('explicit save refreshes an existing friend file; automatic save never overwrites', async () => {
    const { readFriendKeys } = await import('@/lib/cryptVault');
    const root = await prepareVault(fakeDir('cheesecrypt'));
    const pub = 'A'.repeat(43) + '=';
    await writeFriendKey(root, { type: 'gpk-msg-pubkey', version: 1, account: 'bob', publicKey: pub });
    await expect(writeFriendKey(root, { type: 'gpk-msg-pubkey', version: 1, account: 'bob', publicKey: pub, displayName: 'Bobby' })).rejects.toBeInstanceOf(VaultFileExistsError);
    await writeFriendKey(root, { type: 'gpk-msg-pubkey', version: 1, account: 'bob', publicKey: pub, displayName: 'Bobby' }, true);
    const files = await readFriendKeys(root);
    expect(files.map(f => [f.account, f.displayName])).toEqual([['bob', 'Bobby']]);
  });
});

describe('own public key', () => {
  it('saves into "my private key" beside the private key, refreshes it, and never touches friends/', async () => {
    const { writeOwnPublicKey } = await import('@/lib/cryptVault');
    const root = await prepareVault(fakeDir('cheesecrypt'));
    await writePrivateKey(root, key);
    await writeOwnPublicKey(root, { type: 'gpk-msg-pubkey', version: 1, account: 'alice', publicKey: 'p' });
    await writeOwnPublicKey(root, { type: 'gpk-msg-pubkey', version: 1, account: 'alice', publicKey: 'p', displayName: 'Al' });
    const priv = (await root.getDirectoryHandle('my private key')) as ReturnType<typeof fakeDir>;
    const friends = (await root.getDirectoryHandle('friends')) as ReturnType<typeof fakeDir>;
    expect([...priv.files.keys()].sort()).toEqual(['alice-cheesecrypt-key-PRIVATE.json', 'alice-cheesecrypt-public.json']);
    expect(JSON.parse(priv.files.get('alice-cheesecrypt-public.json')!)).not.toHaveProperty('secretKey');
    expect(JSON.parse(priv.files.get('alice-cheesecrypt-public.json')!).displayName).toBe('Al');
    expect(friends.files.size).toBe(0);
  });
  it('refuses to write a private key as the public file', async () => {
    const { writeOwnPublicKey } = await import('@/lib/cryptVault');
    const root = await prepareVault(fakeDir('cheesecrypt'));
    await expect(writeOwnPublicKey(root, key as never)).rejects.toThrow();
  });
});

describe('vault root detection', () => {
  it.each(['my private key', 'My Private Key', 'friends', 'FRIENDS'])('uses a picked "%s" folder as the vault root instead of nesting inside it', async name => {
    const picked = fakeDir(name);
    expect(await prepareVault(picked)).toBe(picked);
    expect(picked.dirs.has('cheesecrypt')).toBe(false);
  });

  it('uses a cheesecrypt folder inside the picked folder, whatever its casing', async () => {
    const desktop = fakeDir('Desktop');
    const inner = fakeDir('CheeseCrypt');
    desktop.dirs.set('CheeseCrypt', inner);
    expect(await prepareVault(desktop)).toBe(inner);
    expect(desktop.dirs.has('cheesecrypt')).toBe(false);
  });

  it('uses a picked folder that already holds a key file', async () => {
    const picked = fakeDir('random folder');
    picked.files.set('backup.txt', JSON.stringify(plainKeyFile(generateKey('alice'))));
    expect(await prepareVault(picked)).toBe(picked);
    expect(picked.dirs.has('cheesecrypt')).toBe(false);
  });

  it('creates cheesecrypt inside an unrelated empty folder', async () => {
    const desktop = fakeDir('Desktop');
    expect((await prepareVault(desktop)).name).toBe('cheesecrypt');
  });
});

describe('remembered folder health', () => {
  it('reports ready, needs-permission and missing', async () => {
    const { vaultStatus } = await import('@/lib/cryptVault');
    const ready = Object.assign(fakeDir('cheesecrypt'), { queryPermission: async () => 'granted' as PermissionState });
    expect(await vaultStatus(ready)).toBe('ready');
    const prompt = Object.assign(fakeDir('cheesecrypt'), { queryPermission: async () => 'prompt' as PermissionState });
    expect(await vaultStatus(prompt)).toBe('needs-permission');
    const gone = Object.assign(fakeDir('cheesecrypt'), {
      queryPermission: async () => 'granted' as PermissionState,
      values: async function* (): AsyncIterable<{ kind: string; name: string }> { throw new DOMException('x', 'NotFoundError'); },
    });
    expect(await vaultStatus(gone)).toBe('missing');
  });
});
