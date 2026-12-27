import { cryptStorage } from '@/lib/cryptStorage';
/** Screen Shield & Panic Lock: device-local settings and pure helpers. */
export const IDLE_OPTIONS = [0, 15, 30, 60, 240] as const; // minutes; 0 = off
export type IdleMinutes = typeof IDLE_OPTIONS[number];
export const DEFAULT_IDLE_MINUTES: IdleMinutes = 30; // short default limits how long unlocked keys stay in memory; users may choose longer
export const DOUBLE_ESC_MS = 600;

const IDLE_STORE = 'cheesecrypt-autolock-minutes';
const SHIELD_STORE = 'cheesecrypt-screen-shield';

export function loadIdleMinutes(): IdleMinutes {
  try {
    const raw = cryptStorage.getItem(IDLE_STORE);
    if (raw === null) return DEFAULT_IDLE_MINUTES;
    const n = Number(raw);
    return (IDLE_OPTIONS as readonly number[]).includes(n) ? n as IdleMinutes : DEFAULT_IDLE_MINUTES;
  } catch { return DEFAULT_IDLE_MINUTES; }
}
export const saveIdleMinutes = (m: IdleMinutes) => { try { cryptStorage.setItem(IDLE_STORE, String(m)); } catch { /* ignore */ } };
/** Tab cover: on unless this device saved an explicit off (owner rule, 2026-12-27); an earlier saved choice is kept. */
export const loadShield = () => { try { return cryptStorage.getItem(SHIELD_STORE) !== '0'; } catch { return true; } };
export const saveShield = (on: boolean) => { try { cryptStorage.setItem(SHIELD_STORE, on ? '1' : '0'); } catch { /* ignore */ } };

/** True once `minutes` of inactivity have fully passed. 0 never expires. */
export function idleExpired(lastActive: number, minutes: number, now: number): boolean {
  return minutes > 0 && now - lastActive >= minutes * 60_000;
}

/** Returns a function fed with Esc press times; true when two land within DOUBLE_ESC_MS. */
export function createDoubleEscDetector() {
  let last = -Infinity;
  return (now: number) => {
    if (now - last <= DOUBLE_ESC_MS) { last = -Infinity; return true; }
    last = now;
    return false;
  };
}

/** Optional hardening applied on every lock. Stealth redirect and wallet disconnect are always on; only cold lock is a choice (default off). */
export type LockHardening = { cold: boolean };
const HARDEN_STORE = 'cheesecrypt-lock-hardening';
export const DEFAULT_HARDENING: LockHardening = { cold: false };
export function loadHardening(): LockHardening {
  try {
    const v = JSON.parse(cryptStorage.getItem(HARDEN_STORE) || 'null');
    if (!v || typeof v !== 'object') return { ...DEFAULT_HARDENING };
    return { cold: v.cold === true };
  } catch { return { ...DEFAULT_HARDENING }; }
}
export const saveHardening = (h: LockHardening) => { try { cryptStorage.setItem(HARDEN_STORE, JSON.stringify(h)); } catch { /* ignore */ } };
export const COLD_LOCK_WARNING = "You will need your key backup file (or QR transfer) to get back in. Without it, your messages can't be read.";
