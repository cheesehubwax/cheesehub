import { cryptStorage } from '@/lib/cryptStorage';

/**
 * Who may propose an ephemeral chat to this account on this device. Off (the default) means friends only;
 * on also reads proposals from accounts that are not friends, which looks up their published keys.
 */
const setting = (account: string) => `cheesecrypt-burner-strangers-${account}`;
export const loadBurnerStrangers = (account: string): boolean => {
  try { return cryptStorage.getItem(setting(account)) === 'true'; } catch { return false; }
};
export const saveBurnerStrangers = (account: string, enabled: boolean) => {
  try { cryptStorage.setItem(setting(account), String(enabled)); } catch { /* stays off after a reload when storage is blocked */ }
};
