import { useEffect, useRef, useState } from 'react';
import { createDoubleEscDetector, idleExpired } from '@/lib/cryptPanicLock';

/**
 * Two separate locks: double-Esc or Ctrl/Cmd+Shift+L is the panic lock (`onPanic`), inactivity is the quieter
 * auto-lock (`onIdle`). Whichever fires first wins; nothing fires twice. Reports whether the tab is hidden
 * (for the shield). Window blur is ignored: embedded players take focus without the user leaving.
 */
export function useCryptAutoLock(enabled: boolean, idleMinutes: number, onPanic: () => void, onIdle: () => void) {
  const panicRef = useRef(onPanic);
  panicRef.current = onPanic;
  const idleRef = useRef(onIdle);
  idleRef.current = onIdle;
  const [away, setAway] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let last = Date.now();
    let locked = false;
    const fire = (run: () => void) => { if (!locked) { locked = true; run(); } };
    const lock = () => fire(() => panicRef.current());
    const check = () => { if (idleExpired(last, idleMinutes, Date.now())) fire(() => idleRef.current()); };
    const active = () => { check(); last = Date.now(); };
    const esc = createDoubleEscDetector();
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') { e.preventDefault(); lock(); return; }
      if (e.key === 'Escape' && esc(Date.now())) { lock(); return; }
      active();
    };
    const onVis = () => { setAway(document.hidden); if (!document.hidden) check(); };
    const onFocus = () => check();
    const events = ['pointerdown', 'touchstart', 'wheel'] as const;
    events.forEach(n => window.addEventListener(n, active, { passive: true }));
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onFocus);
    const t = setInterval(check, 30_000);
    return () => {
      events.forEach(n => window.removeEventListener(n, active));
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onFocus);
      clearInterval(t);
    };
  }, [enabled, idleMinutes]);

  return away;
}
