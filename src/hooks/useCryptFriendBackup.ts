import { useCallback, useEffect, useRef, useState } from 'react';
import type { PublicKeyFile } from '@/lib/cheeseCrypt';
import { loadBlocked } from '@/lib/cryptBlocklist';
import { loadContacts } from '@/lib/cheeseCrypt';
import { DirHandle, forgetVault, isMissingFolderError, pickVault, rememberVault, saveNewFriendKey, vaultWritable, VaultFileExistsError } from '@/lib/cryptVault';

/** Only explicit friendship confirmations enqueue public files; history/folder reads do not. */
export function useCryptFriendBackup(account: string, vault: DirHandle | null, setVault: (root: DirHandle | null) => void,
  onSaved: (name: string) => void) {
  const [queue, setQueue] = useState<PublicKeyFile[]>([]);
  const [prompt, setPrompt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seen = useRef(new Set<string>());
  const current = queue[0];
  const valid = useCallback((file: PublicKeyFile) => loadContacts(account)[file.account] === file.publicKey
    && !loadBlocked(account).includes(file.account), [account]);
  const skip = useCallback(() => { setQueue(q => q.slice(1)); setPrompt(false); setError(null); }, []);
  const enqueue = useCallback((file: PublicKeyFile) => {
    const id = `${file.account}:${file.publicKey}`;
    if (seen.current.has(id) || !valid(file)) return;
    seen.current.add(id);
    setQueue(q => [...q, file]);
  }, [valid]);
  const forget = useCallback((name: string) => {
    for (const id of seen.current) if (id.startsWith(`${name}:`)) seen.current.delete(id);
    setQueue(q => q.filter(file => file.account !== name));
    setPrompt(false); setError(null);
  }, []);

  useEffect(() => {
    if (!current || prompt) return;
    let alive = true;
    void (async () => {
      if (!valid(current)) { if (alive) skip(); return; }
      try {
        if (!vault || !(await vaultWritable(vault, false))) { if (alive) setPrompt(true); return; }
        if (!alive || !valid(current)) return;
        await saveNewFriendKey(vault, current); // Never replace an existing file automatically.
        if (alive) { onSaved(current.account); skip(); }
      } catch (e) {
        if (!alive) return;
        if (e instanceof VaultFileExistsError) {
          setError('A file for this friend already exists. Automatic saving left it untouched. Use Save to friends in the chat menu to replace it, or download this key.');
        } else {
          if (vault && isMissingFolderError(e)) { void forgetVault(vault); setVault(null); }
          setError('The key was not saved to disk. Choose a folder and try again, or download it. Your friend is still added.');
        }
        setPrompt(true);
      }
    })();
    return () => { alive = false; };
  }, [current, prompt, vault, valid, skip, onSaved, setVault]);

  const save = async () => {
    if (!current || busy) return;
    setBusy(true); setError(null);
    try {
      // Called from the button: the picker or permission request retains user activation.
      let root = vault;
      if (!root) root = await pickVault();
      else if (!(await vaultWritable(root, true))) {
        setError('Folder access was not granted. Try again, download the key, or skip.'); return;
      }
      if (!valid(current)) { skip(); return; }
      await saveNewFriendKey(root, current);
      onSaved(current.account); skip(); setVault(root);
      void rememberVault(account, root).catch(() => {});
    } catch (e) {
      if (vault && isMissingFolderError(e)) { void forgetVault(vault); setVault(null); }
      if ((e as DOMException)?.name !== 'AbortError') setError(e instanceof VaultFileExistsError
        ? 'An existing file was left untouched. Use Save to friends in the chat menu to replace it, or download this key.'
        : 'Could not save the key. Try again, download it, or skip. Your friend is still added.');
    } finally { setBusy(false); }
  };
  return { enqueue, forget, file: prompt ? current : undefined, busy, error, save, skip };
}