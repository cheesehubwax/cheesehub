// One-time prompt after creating a key: save it into Desktop/cheesecrypt/my private key/.
import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import type { LockedKeyFile } from '@/lib/cryptKeyLock';
import { DirHandle, FRIENDS_DIR, PRIVATE_DIR, VAULT_DIR, VaultFileExistsError, pickVault, privateKeyName, vaultSupported, writePrivateKey } from '@/lib/cryptVault';
import { shareableKeyFile } from './cryptDownload';
import { useIsMobile } from '@/hooks/use-mobile';

export function VaultPrompt({ cryptKey, onSaved, onDownload, onConfirmed, guided = false }: {
  cryptKey: LockedKeyFile;
  onSaved: (root: DirHandle) => void;
  onDownload: () => void;
  guided?: boolean;
  onConfirmed?: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mobile = useIsMobile();
  const supported = vaultSupported() && !mobile;
  const file = shareableKeyFile(privateKeyName(cryptKey.account), cryptKey);
  const shareSupported = typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
  const [notice, setNotice] = useState<string | null>(null);
  const share = async () => {
    setBusy(true); setError(null);
    try {
      await navigator.share({ files: [file], title: 'CHEESECrypt locked backup' });
      setNotice('Check that the file was saved in Files or your chosen destination before closing.');
    } catch (e) {
      if ((e as DOMException)?.name !== 'AbortError') setError('Sharing was unavailable. Download the file instead.');
    } finally { setBusy(false); }
  };

  const save = async () => {
    setBusy(true); setError(null);
    try {
      const root = await pickVault();
      await writePrivateKey(root, cryptKey);
      onSaved(root);
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') setError(null);
      else if (e instanceof VaultFileExistsError) setError(`${e.path} already exists, so nothing was saved. Move or rename the old file, then try again — or download instead.`);
      else if (['SecurityError', 'NotAllowedError'].includes((e as DOMException)?.name)) setError(`Chrome may block access to the Desktop itself, or folder permission was denied. Try again: on your Desktop, create or select the ${VAULT_DIR} folder, then allow access to that folder — not the Desktop itself. You can also download instead.`);
      else setError(`Could not save there. Try again and create or select a ${VAULT_DIR} folder on your Desktop, allow access to it, or download instead.`);
    } finally { setBusy(false); }
  };

  return (
    // Closing without saving still downloads the backup, so a new key is never left unsaved.
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onDownload(); }}>
      <DialogContent className="max-w-md max-h-[90dvh] overflow-y-auto" onEscapeKeyDown={event => { if (busy) event.preventDefault(); }} onPointerDownOutside={event => event.preventDefault()}>
        <DialogHeader>
          {guided && <p className="text-xs font-medium text-cheese">Step 4 of 4 · Backup · Free</p>}
          <DialogTitle>🔐 Keep your private key safe</DialogTitle>
          <DialogDescription>
            Your key is locked to your WAX account. Save this backup and keep access to your Anchor wallet — both are needed on a new browser or device.
          </DialogDescription>
        </DialogHeader>
        {supported && <pre className="rounded-md border border-border bg-muted/40 p-3 text-xs leading-relaxed overflow-x-auto">{`📁 Desktop/
└── 📁 ${VAULT_DIR}/
    ├── 📁 ${PRIVATE_DIR}/   ← secret, never share
    │   └── ${privateKeyName(cryptKey.account)}
    └── 📁 ${FRIENDS_DIR}/          ← your friends' public keys`}</pre>}
        {supported ? (
          <p className="text-xs text-muted-foreground">
            In the folder window, go to your Desktop. Click <span className="font-semibold text-foreground">New folder</span> and
            name it <span className="font-mono text-foreground">{VAULT_DIR}</span>, or open that folder if it already exists.
            Select the <span className="font-mono text-foreground">{VAULT_DIR}</span> folder and allow access — not the Desktop itself.
            The {PRIVATE_DIR} and {FRIENDS_DIR} subfolders are created for you. An existing key file is never overwritten.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            {mobile ? 'On iPhone or iPad, choose Save to Files in the share sheet. On Android, save to a private location on your phone, or use Downloads.' : 'Save the locked backup to Downloads or a private folder on your computer.'} Keep it private; Anchor and this backup are both needed to restore your messages. Avoid sending it to contacts or shared folders.
          </p>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}
        {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
        <div className="flex flex-col gap-2">
          {notice && onConfirmed && <Button disabled={busy} onClick={onConfirmed}>I saved my backup</Button>}
          {shareSupported && <Button disabled={busy} onClick={() => void share()}>Save or share locked backup</Button>}
          {!supported && typeof navigator.clipboard?.writeText === 'function' && <Button variant="outline" disabled={busy} onClick={() => {
            void navigator.clipboard.writeText(JSON.stringify(cryptKey, null, 2)).then(() => setNotice('Locked backup copied. Save it in a private password manager; keep it off public chats.')).catch(() => setError('Clipboard unavailable. Download the file instead.'));
          }}>Copy locked backup</Button>}
          {supported && (
            <Button disabled={busy} onClick={save} className="bg-cheese text-primary-foreground hover:bg-cheese/90">
              {busy ? 'Saving…' : `Choose Desktop/${VAULT_DIR} folder`}
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={onDownload}>Download the file instead</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
