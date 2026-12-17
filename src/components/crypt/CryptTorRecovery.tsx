import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { saveCustomEndpoint, savePrivacyGateChoice } from '@/lib/cryptNetworkPrivacy';
import { CryptConfirmDialog } from './CryptConfirmDialog';

/** Available before wallet unlock; public routing requires a fresh, explicit warning confirmation. */
export function CryptTorRecovery({ onPublic, disabled = false }: { onPublic?: () => void; disabled?: boolean }) {
  const [confirm, setConfirm] = useState(false);
  return <section aria-label="Tor helper recovery" className="space-y-3 rounded-md border border-cheese/30 p-3 text-left text-xs text-muted-foreground">
    <p className="font-semibold text-foreground">🧅 Start your Tor helper</p>
    <p>Install Node.js 18 or newer. On Windows, save the helper and launcher in the same folder. On Mac, download and extract the ZIP (both files included). Open Tor Browser yourself, connect it, then double-click your launcher and leave its window open. Neither launcher starts or installs Tor.</p>
    <div className="flex flex-wrap gap-x-4 gap-y-2">
      <a className="text-cheese underline" href={`${import.meta.env.BASE_URL}downloads/cheesecrypt-tor-proxy-v1.8.mjs`} download="cheesecrypt-tor-proxy-v1.8.mjs">Download the helper</a>
      <a className="text-cheese underline" href={`${import.meta.env.BASE_URL}downloads/start-tor-helper.bat`} download="start-tor-helper.bat">Download the Windows launcher (.bat)</a>
      <a className="text-cheese underline" href={`${import.meta.env.BASE_URL}downloads/cheesecrypt-tor-helper-mac.zip`} download="cheesecrypt-tor-helper-mac.zip">Download the Mac bundle (.zip)</a>
      <a className="text-cheese underline" href={`${import.meta.env.BASE_URL}downloads/start-tor-helper.command`} download="start-tor-helper.command">Download the Mac launcher (.command)</a>
    </div>
    <p>Mac: double-click start-tor-helper.command inside the extracted folder. The ZIP preserves its executable permission. A separately downloaded launcher may need <code>chmod +x </code> followed by its quoted file path in Terminal. If macOS blocks opening, review the script first and use its Open Anyway option in System Settings → Privacy &amp; Security only if you trust it; never disable system security.</p>
    <p>On other systems, run <code>node cheesecrypt-tor-proxy-v1.8.mjs</code> with Tor connected. A running helper alone does not prove Tor is connected.</p>
    <Button size="sm" variant="outline" disabled={disabled} onClick={() => setConfirm(true)}>Open anyway</Button>
    <p>Open anyway switches this device to public servers until you reconnect Tor in Privacy settings. Your wallet key must still be unlocked normally.</p>
    <CryptConfirmDialog onClose={() => setConfirm(false)} confirm={confirm ? {
      title: 'Open without Tor?',
      body: 'This removes your saved custom server and turns off “Use only this server” on this device. CHEESECrypt will connect directly to public servers, which can see your internet address (IP) and requested accounts. Message encryption stays on, but Tor network privacy does not. Reconnect your helper in Privacy settings to restore it.',
      okLabel: 'Use public servers & continue',
      run: () => {
        saveCustomEndpoint(null, false);
        savePrivacyGateChoice('public');
        if (onPublic) onPublic();
        else window.location.reload();
      },
    } : null} />
  </section>;
}