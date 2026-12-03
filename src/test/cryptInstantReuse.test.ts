import { beforeEach, describe, expect, it } from 'vitest';
import { PrivateKey } from '@wharfkit/session';
import {
  generateInstantKey, getInstantIdleLimit, importInstantKey, instantIdleExpired, loadInstantKey, markInstantActive,
  parseInstantStatus, saveInstantKey, setInstantIdleLimit, INSTANT_IDLE_LIMIT_MS,
} from '@/lib/cryptInstant';

const HOUR = 3_600_000;
const perm = (name: string, key: string, extra: Record<string, unknown> = {}) => ({
  perm_name: name, parent: name === 'owner' ? '' : 'active',
  required_auth: { threshold: 1, keys: [{ key, weight: 1 }], accounts: [], waits: [] }, ...extra,
});
const linked = { linked_actions: [{ account: 'crypt.cheese', action: 'sendfree' }] };

describe('reusing an existing Instant Messaging key', () => {
  const owner = PrivateKey.generate('K1'), instant = PrivateKey.generate('K1');
  const status = (instantPerm: Record<string, unknown> | null) => parseInstantStatus({
    permissions: [perm('owner', owner.toPublic().toString()), perm('active', owner.toPublic().toString()), ...(instantPerm ? [instantPerm] : [])],
  });

  it('accepts the key that matches the linked on-chain key', () => {
    const k = importInstantKey('dr.cheese', instant.toString(), status(perm('cheesecrypt', instant.toPublic().toString(), linked)));
    expect(k.publicKey).toBe(instant.toPublic().toString());
  });
  it('rejects a different key', () => {
    expect(() => importInstantKey('a', PrivateKey.generate('K1').toString(), status(perm('cheesecrypt', instant.toPublic().toString(), linked)))).toThrow(/doesn't match/);
  });
  it('rejects the owner/active key even if pasted', () => {
    expect(() => importInstantKey('a', owner.toString(), status(perm('cheesecrypt', instant.toPublic().toString(), linked)))).toThrow(/owner\/active/);
  });
  it('rejects unlinked, missing, multi-key and threshold≠1 permissions', () => {
    const pub = instant.toPublic().toString();
    expect(() => importInstantKey('a', instant.toString(), status(perm('cheesecrypt', pub)))).toThrow(/no usable/);
    expect(() => importInstantKey('a', instant.toString(), status(null))).toThrow(/no usable/);
    const multi = { ...perm('cheesecrypt', pub, linked), required_auth: { threshold: 1, keys: [{ key: pub, weight: 1 }, { key: owner.toPublic().toString(), weight: 1 }] } };
    expect(() => importInstantKey('a', instant.toString(), status(multi))).toThrow(/no usable/);
    const t2 = { ...perm('cheesecrypt', pub, linked), required_auth: { threshold: 2, keys: [{ key: pub, weight: 1 }] } };
    expect(() => importInstantKey('a', instant.toString(), status(t2))).toThrow(/no usable/);
  });
  it('rejects garbage text', () => {
    expect(() => importInstantKey('a', 'nope', status(perm('cheesecrypt', instant.toPublic().toString(), linked)))).toThrow(/not a valid/);
  });
});

describe('Instant idle limit choice', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
  it('defaults to 4 hours and falls back on invalid values', () => {
    expect(getInstantIdleLimit()).toBe(INSTANT_IDLE_LIMIT_MS);
    localStorage.setItem('cheesecrypt-instant-idle-limit', String(48 * HOUR));
    expect(getInstantIdleLimit()).toBe(4 * HOUR);
    expect(() => setInstantIdleLimit(48 * HOUR)).toThrow();
  });
  it('offers 3 days and drops the key after 72 idle hours', () => {
    setInstantIdleLimit(72 * HOUR);
    expect(getInstantIdleLimit()).toBe(72 * HOUR);
    expect(instantIdleExpired(0, 71 * HOUR)).toBe(false);
    expect(instantIdleExpired(0, 73 * HOUR)).toBe(true);
  });
  it('keeps the key for the chosen 24 hours, then drops it', () => {
    setInstantIdleLimit(24 * HOUR);
    expect(instantIdleExpired(0, 23 * HOUR)).toBe(false);
    const k = generateInstantKey('alice');
    saveInstantKey(k);
    markInstantActive('alice', 1_000);
    expect(loadInstantKey('alice', 1_000 + 24 * HOUR - 60_000)).not.toBeNull();
    expect(loadInstantKey('alice', 1_000 + 24 * HOUR)).toBeNull();
  });
});
