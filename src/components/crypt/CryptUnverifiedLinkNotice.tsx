import { CryptDontShowAgain } from '@/components/crypt/CryptDontShowAgain';
import { useCryptGuidanceHidden } from '@/hooks/useCryptGuidance';
import { hideGuidance } from '@/lib/cryptGuidance';
import { hasUnverifiedChatLinks } from '@/lib/cryptLinks';

/** Local presentation only; no URL checking service sees decrypted text. */
export function CryptUnverifiedLinkNotice({ text }: { text: string }) {
  const hidden = useCryptGuidanceHidden('unverified-chat-link');
  if (hidden || !hasUnverifiedChatLinks(text)) return null;
  return <div role="note" aria-label="Unverified link caution" className="mt-2 space-y-2 border-t border-border pt-2 text-xs text-muted-foreground">
    <p><strong className="text-foreground">⚠️ Unverified link:</strong> this message contains a link outside the supported ecosystem, so it is not clickable here. It may be harmless, but it could also lead to scams, malware or illegal material. Only consider opening links from trusted friends, and check the address first — even a friend's account can be compromised. Supported links are not a guarantee of safety.</p>
    <CryptDontShowAgain checked={false} onChange={checked => { if (checked) hideGuidance('unverified-chat-link'); }} />
  </div>;
}