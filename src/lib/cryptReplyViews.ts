import { cryptStorage } from '@/lib/cryptStorage';

export interface ReplyState { pending: string[]; seen: string[] }
export type ReplyStore = Record<string, ReplyState>;
const storageKey = (account: string) => `cheesecrypt-reply-views-${account}`;

export function loadReplyViews(account: string): ReplyStore {
  try {
    const raw = JSON.parse(cryptStorage.getItem(storageKey(account)) || '{}');
    const out: ReplyStore = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [id, value] of Object.entries(raw)) {
      const v = value as Partial<ReplyState> | null;
      if (v && Array.isArray(v.pending) && Array.isArray(v.seen)) out[id] = {
        pending: v.pending.filter((k): k is string => typeof k === 'string'),
        seen: v.seen.filter((k): k is string => typeof k === 'string'),
      };
    }
    return out;
  } catch { return {}; }
}

export function saveReplyViews(account: string, store: ReplyStore) {
  try { cryptStorage.setItem(storageKey(account), JSON.stringify(store)); } catch { /* retain session receipts */ }
}