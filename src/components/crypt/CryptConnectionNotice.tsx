import { Button } from '@/components/ui/button';
import { CryptDontShowAgain } from '@/components/crypt/CryptDontShowAgain';
import { useCryptGuidanceHidden } from '@/hooks/useCryptGuidance';
import { hideGuidance } from '@/lib/cryptGuidance';
import { networkExposure, type NetworkExposure } from '@/lib/cryptLinks';
import { loadCustomEndpoint, loadCustomOnly } from '@/lib/cryptNetworkPrivacy';

const TEXT: Record<Exclude<NetworkExposure, 'helper'>, string> = {
  direct: 'CHEESECrypt is talking to public WAX servers and media gateways directly, so they can see your internet address (IP). A VPN, or the free Tor helper in Privacy settings, hides it.',
  backup: 'Your own server is asked first, but public WAX servers and media gateways are still used as backup, so they can see your internet address (IP). Tick "Use only this server" in Privacy settings to stop that.',
  server: 'Only your chosen server is used for history, and it sees your internet address (IP). Pictures, sounds and sending still go to public servers directly. A VPN, or the free Tor helper in Privacy settings, hides it.',
};

/**
 * Reads only this device's saved settings; it never checks the network. Hidden when an exclusive
 * helper on this computer is saved (which still cannot prove Tor itself is connected).
 */
export function CryptConnectionNotice({ onOpenPrivacy }: { onOpenPrivacy: () => void }) {
  const hidden = useCryptGuidanceHidden('direct-connection');
  const exposure = networkExposure(loadCustomEndpoint(), loadCustomOnly());
  if (hidden || exposure === 'helper') return null;
  return <div role="status" className="mx-4 mt-2 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
    <span className="min-w-0 flex-1 basis-60"><span className="font-semibold text-foreground">⚠️ Direct connection:</span> {TEXT[exposure]}</span>
    <Button size="sm" variant="outline" className="h-7" onClick={onOpenPrivacy}>Privacy settings</Button>
    <CryptDontShowAgain checked={false} onChange={on => { if (on) hideGuidance('direct-connection'); }} />
  </div>;
}
