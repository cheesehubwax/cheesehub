import { describe, expect, it, beforeEach } from 'vitest';
import { createDoubleEscDetector, DEFAULT_IDLE_MINUTES, idleExpired, loadIdleMinutes, saveIdleMinutes } from '@/lib/cryptPanicLock';
import { generateKey, loadKey, saveKey } from '@/lib/cheeseCrypt';
import { isVerifiedKey, sealKey, wipeUnlockedSecrets } from '@/lib/cryptKeyLock';

describe('panic lock', () => {
  beforeEach(() => localStorage.clear());
  it('defaults to 30 minutes and a chosen 4 hours expires exactly then', () => {
    expect(DEFAULT_IDLE_MINUTES).toBe(30);
    expect(loadIdleMinutes()).toBe(30);
    expect(idleExpired(0, 240, 240 * 60_000 - 1)).toBe(false);
    expect(idleExpired(0, 240, 240 * 60_000)).toBe(true);
  });
  it('Off never expires and invalid stored values fall back', () => {
    expect(idleExpired(0, 0, 10 ** 12)).toBe(false);
    saveIdleMinutes(0); expect(loadIdleMinutes()).toBe(0);
    localStorage.setItem('cheesecrypt-autolock-minutes', '7'); expect(loadIdleMinutes()).toBe(30);
  });
  it('double Esc within 600ms locks, slower does not', () => {
    const d = createDoubleEscDetector();
    expect(d(1000)).toBe(false); expect(d(1600)).toBe(true);
    const s = createDoubleEscDetector();
    expect(s(1000)).toBe(false); expect(s(1601)).toBe(false);
  });
  it('locking forgets and overwrites the unlocked key, for every account', async () => {
    const k = generateKey('alice'), other = generateKey('bob');
    await sealKey(async () => 'SIG_K1_abc', k, 'alice');
    saveKey(k); saveKey(other);
    expect(loadKey('alice')?.publicKey).toBe(k.publicKey);
    expect(isVerifiedKey(k)).toBe(true);
    wipeUnlockedSecrets();
    expect(loadKey('alice')).toBeNull(); expect(loadKey('bob')).toBeNull();
    expect(k.secretKey.wiped).toBe(true); expect(other.secretKey.wiped).toBe(true);
    expect(isVerifiedKey(k)).toBe(false);
  });
});
