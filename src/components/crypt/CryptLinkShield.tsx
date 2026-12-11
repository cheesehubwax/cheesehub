import { useEffect, useState } from 'react';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { CryptDontShowAgain } from '@/components/crypt/CryptDontShowAgain';
import { hideGuidance, isGuidanceHidden } from '@/lib/cryptGuidance';
import { externalTarget, type ExternalTarget } from '@/lib/cryptLinks';

/**
 * While CHEESECrypt is open, a click on any link to another website pauses on a warning first.
 * Only ordinary page links are checked: the wallet's own windows, downloads from this site and
 * email links are left alone. Nothing is contacted until the reader presses Open link.
 */
export function CryptLinkShield() {
  const [target, setTarget] = useState<ExternalTarget | null>(null);
  const [never, setNever] = useState(false);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button > 1) return;
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(anchor instanceof HTMLAnchorElement) || anchor.hasAttribute('download')) return;
      const external = externalTarget(anchor.getAttribute('href'), window.location.origin);
      if (!external || isGuidanceHidden('external-link')) return;
      event.preventDefault();
      setNever(false);
      setTarget(external);
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('auxclick', onClick, true);
    return () => { document.removeEventListener('click', onClick, true); document.removeEventListener('auxclick', onClick, true); };
  }, []);

  const open = () => {
    if (!target) return;
    if (never) hideGuidance('external-link');
    window.open(target.url, '_blank', 'noopener,noreferrer');
    setTarget(null);
  };

  return <AlertDialog open={!!target} onOpenChange={next => { if (!next) setTarget(null); }}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>↗️ You are leaving CHEESECrypt</AlertDialogTitle>
        <AlertDialogDescription>
          This opens <strong className="break-all text-foreground">{target?.host}</strong> in a new tab. That website will see your internet address (IP) and browser details. CHEESECrypt's privacy settings and Tor helper do not cover it.
        </AlertDialogDescription>
      </AlertDialogHeader>
      {target && <p className="max-h-24 overflow-y-auto break-all rounded bg-muted p-2 font-mono text-xs text-foreground">{target.url}</p>}
      {target?.insecure && <p className="text-xs text-destructive">⚠️ This address is not encrypted (http). Others on your network can see what you open.</p>}
      {target?.lookalike && <p className="text-xs text-destructive">⚠️ This website name uses special characters that can imitate another site. Check it carefully.</p>}
      <p className="text-xs text-muted-foreground">Only open links from people you trust. Never type your wallet keys or a CHEESECrypt backup into a website.</p>
      <CryptDontShowAgain checked={never} onChange={setNever} label="Don't warn me again before opening links" />
      <AlertDialogFooter>
        <AlertDialogCancel>Stay here</AlertDialogCancel>
        <Button onClick={open}>Open link</Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
