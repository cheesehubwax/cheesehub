import { useEffect } from 'react';

/** Attribute names on <html>; the matching rules live in src/index.css. */
export const COVER_ATTR = 'data-crypt-cover';
export const PRINT_ATTR = 'data-crypt-print-hidden';

const setCover = (on: boolean) => {
  const root = document.documentElement;
  if (on) root.setAttribute(COVER_ATTR, ''); else root.removeAttribute(COVER_ATTR);
};

/**
 * Solid cover while the document is hidden. The attribute is set inside the event handler, before React
 * redraws, so the cover has the best chance of painting before the browser or OS takes a preview (never
 * guaranteed). Only document visibility and page hide/show count: window blur is ignored because wallet
 * prompts and embedded players take focus without the user leaving. Nothing is unmounted, so drafts, the
 * open chat and lock timers are untouched.
 */
export function useCryptDisplayCover(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const sync = () => setCover(document.hidden);
    const hide = () => setCover(true);
    sync();
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', sync);
    window.addEventListener('focus', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', sync);
      window.removeEventListener('focus', sync);
      setCover(false);
    };
  }, [enabled]);
}

/** Always on while the page is mounted: normal browser printing and Save as PDF leave the whole page out. */
export function useCryptPrintHiding() {
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute(PRINT_ATTR, '');
    return () => root.removeAttribute(PRINT_ATTR);
  }, []);
}
