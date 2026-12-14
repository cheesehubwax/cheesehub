import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { PublicKeyFile } from '@/lib/cheeseCrypt';
import { friendKeyName, vaultSupported } from '@/lib/cryptVault';
import { download } from './cryptDownload';

export function CryptFriendBackupDialog({ file, busy, error, onSave, onSkip }: {
  file: PublicKeyFile; busy: boolean; error: string | null; onSave: () => void; onSkip: () => void;
}) {
  return <Dialog open onOpenChange={open => { if (!open && !busy) onSkip(); }}>
    <DialogContent className="max-w-md" onEscapeKeyDown={event => { if (busy) event.preventDefault(); }} onPointerDownOutside={event => event.preventDefault()}>
      <DialogHeader>
        <DialogTitle>💾 Save {file.account}'s public key</DialogTitle>
        <DialogDescription>Your friend is added. Save their public key in cheesecrypt/friends so you can restore them after clearing browser data or moving devices. Existing files are never replaced automatically.</DialogDescription>
      </DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!vaultSupported() && <p className="text-sm text-muted-foreground">This browser cannot connect a folder here. Download the public key and keep it in your friends folder instead.</p>}
      <div className="flex flex-col gap-2">
        {vaultSupported() && <Button disabled={busy} onClick={onSave}>{busy ? 'Saving…' : 'Choose folder & save'}</Button>}
        <Button variant="outline" disabled={busy} onClick={() => { download(friendKeyName(file.account), file); onSkip(); }}>Download public key</Button>
        <Button variant="ghost" disabled={busy} onClick={onSkip}>Skip</Button>
      </div>
    </DialogContent>
  </Dialog>;
}