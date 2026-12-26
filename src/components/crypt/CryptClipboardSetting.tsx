import { useEffect, useState } from 'react';
import { toast } from '@/hooks/use-toast';
import { loadClipboardCleanup, saveClipboardCleanup, type ClipboardCleanup } from '@/lib/cryptClipboard';

let toldUnavailable = false;
/** Neutral wording: a panic lock leaves for the home page, so the notice must not hint at CHEESECrypt.
 * Newer clipboard content that was kept needs no notice. A failed timed cleanup is reported once per
 * tab (the setting explains why); a failed cleanup on lock is always reported. */
export function announceClipboardCleanup(result: ClipboardCleanup, onLock: boolean) {
  if (result === 'cleared') toast({ title: 'Copied text cleared', description: 'Removed from the clipboard. Clipboard history, sync or other apps may still hold a copy.' });
  if (result !== 'unavailable' || (!onLock && toldUnavailable)) return;
  toldUnavailable = true;
  toast({ title: 'Copied text not cleared', description: "Your browser didn't allow the clipboard to be checked, so the text you copied may still be there. Copy something else to replace it." });
}

/** Device-local switch for the best-effort clipboard cleanup, with this browser's actual ability to run it. */
export function CryptClipboardSetting() {
  const [on, setOn] = useState(loadClipboardCleanup);
  const [access, setAccess] = useState<'granted' | 'ask' | 'denied' | 'unsupported' | null>(null);
  useEffect(() => {
    let live = true;
    navigator.permissions?.query({ name: 'clipboard-read' as PermissionName })
      .then(p => { if (live) setAccess(p.state === 'granted' ? 'granted' : p.state === 'denied' ? 'denied' : 'ask'); })
      .catch(() => { if (live) setAccess('unsupported'); });
    if (!navigator.permissions) setAccess('unsupported');
    return () => { live = false; };
  }, []);
  return <label className="flex items-start gap-2">
    <input type="checkbox" className="mt-1" checked={on} onChange={e => { saveClipboardCleanup(e.target.checked); setOn(e.target.checked); }} />
    <span>Clear copied chat text from the clipboard after 60 seconds, and when CHEESECrypt locks
      <span className="block text-xs">Best effort, for text copied with the chat's Copy menu only (not Ctrl/Cmd+C). It is cleared only if it is still what's on the clipboard, so anything you copied since is kept. This tab must be open and in front. It cannot remove copies kept by clipboard history, cloud sync or other apps.</span>
      {on && access === 'ask' && <span className="block text-xs text-foreground">Not active in this browser yet: it hasn't allowed CHEESECrypt to read the clipboard. Use Paste in the send box once and choose Allow.</span>}
      {on && access === 'denied' && <span className="block text-xs text-foreground">Not active in this browser: clipboard reading is blocked for this site, so copied text can't be checked or cleared.</span>}
      {on && access === 'unsupported' && <span className="block text-xs text-foreground">Not available in this browser: it doesn't let a page check the clipboard on its own, so copied text stays until you copy something else.</span>}
    </span>
  </label>;
}
