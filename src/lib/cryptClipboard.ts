import { cryptStorage } from '@/lib/cryptStorage';

/** Only availability is remembered, never clipboard plaintext. Reads require an explicit paste
 * or an already-granted browser permission when the user opens the composer menu. */
export async function copyChatText(text: string): Promise<void> {
  forgetCopied();
  const mine = generation;
  await navigator.clipboard.writeText(text);
  if (mine === generation) await armCleanup(text, mine);
}

/* ---- Best-effort cleanup of text copied with the chat's Copy menu ----
 * One attempt 60 seconds after the copy and one on lock; a tab in the background waits for its next
 * focus. Nothing polls or watches the clipboard. Only a salted fingerprint of the copied text is held
 * (never a second plaintext copy) and it is overwritten once the attempt is settled. The clipboard is
 * emptied only when the browser already allows reading it and its text still matches, so anything
 * copied since is left alone. A copy made between that check and the overwrite can still be lost
 * (browsers offer no atomic compare-and-clear), and clipboard history, cloud sync and other
 * applications keep their own copies: never word this as guaranteed removal. */
export const CLIPBOARD_CLEAR_MS = 60_000;
/** cleared: emptied · changed: newer content kept · unavailable: the browser did not allow the check. */
export type ClipboardCleanup = 'cleared' | 'changed' | 'unavailable';
const CLEANUP_STORE = 'cheesecrypt-clipboard-cleanup';
export const loadClipboardCleanup = () => { try { return cryptStorage.getItem(CLEANUP_STORE) !== '0'; } catch { return true; } };
export function saveClipboardCleanup(on: boolean) {
  try { cryptStorage.setItem(CLEANUP_STORE, on ? '1' : '0'); } catch { /* ignore */ }
  if (!on) forgetCopied();
}

type Copied = { salt: Uint8Array; digest: Uint8Array; timer: ReturnType<typeof setTimeout> | null; unwait: (() => void) | null; onLock: boolean; running: Promise<CleanupAttempt> | null };
type CleanupAttempt = ClipboardCleanup | 'waiting' | 'none';
let copied: Copied | null = null;
let generation = 0;
let notice: ((result: ClipboardCleanup, onLock: boolean) => void) | null = null;
/** One listener (the page's notice); it stays registered so a cleanup after leaving the chat still reports. */
export function setClipboardCleanupNotice(listener: typeof notice) { notice = listener; }

async function fingerprint(text: string, salt: Uint8Array): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  const input = new Uint8Array(salt.length + bytes.length);
  input.set(salt); input.set(bytes, salt.length);
  try { return new Uint8Array(await crypto.subtle.digest('SHA-256', input)); }
  finally { bytes.fill(0); input.fill(0); }
}

function forgetCopied() {
  ++generation;
  const entry = copied;
  if (!entry) return;
  copied = null;
  if (entry.timer) clearTimeout(entry.timer);
  entry.unwait?.();
  entry.salt.fill(0); entry.digest.fill(0);
}

async function armCleanup(text: string, mine: number) {
  if (!text || !loadClipboardCleanup()) return;
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const digest = await fingerprint(text, salt);
    if (mine !== generation) { salt.fill(0); digest.fill(0); return; }
    const entry: Copied = { salt, digest, timer: null, unwait: null, onLock: false, running: null };
    entry.timer = setTimeout(() => { entry.timer = null; void attemptCleanup(entry); }, CLIPBOARD_CLEAR_MS);
    copied = entry;
  } catch { if (mine === generation) notice?.('unavailable', false); }
}

function settle(entry: Copied, result: ClipboardCleanup): ClipboardCleanup {
  const onLock = entry.onLock;
  if (copied === entry) forgetCopied();
  notice?.(result, onLock);
  return result;
}

/** A tab that is not in front cannot use the clipboard: make the one attempt when it next has focus. */
function waitForFocus(entry: Copied): 'waiting' {
  if (!entry.unwait) {
    const retry = () => {
      if (document.visibilityState === 'hidden' || !document.hasFocus()) return;
      entry.unwait?.();
      void attemptCleanup(entry);
    };
    window.addEventListener('focus', retry);
    document.addEventListener('visibilitychange', retry);
    entry.unwait = () => {
      window.removeEventListener('focus', retry);
      document.removeEventListener('visibilitychange', retry);
      entry.unwait = null;
    };
  }
  return 'waiting';
}

const inFront = () => document.visibilityState !== 'hidden' && document.hasFocus();

function attemptCleanup(entry: Copied): Promise<CleanupAttempt> {
  if (entry.running) return entry.running;
  entry.running = runCleanup(entry).finally(() => { entry.running = null; });
  return entry.running;
}

async function runCleanup(entry: Copied): Promise<CleanupAttempt> {
  if (copied !== entry) return 'none';
  if (!inFront()) return waitForFocus(entry);
  // Read only with permission already granted: an unprompted read would raise a browser prompt
  // (or a paste button) a minute after the copy, with nothing explaining why.
  let state = 'unknown';
  try { state = (await navigator.permissions.query({ name: 'clipboard-read' as PermissionName })).state; } catch { /* browser has no such permission */ }
  if (copied !== entry) return 'none';
  if (state !== 'granted') return settle(entry, 'unavailable');
  if (!inFront()) return waitForFocus(entry);
  try {
    const now = await fingerprint(await navigator.clipboard.readText(), entry.salt);
    if (copied !== entry) { now.fill(0); return 'none'; }
    const same = now.length === entry.digest.length && now.every((b, i) => b === entry.digest[i]);
    now.fill(0);
    if (!same) return settle(entry, 'changed');
    await navigator.clipboard.writeText('');
  } catch {
    if (copied !== entry) return 'none';
    return inFront() ? settle(entry, 'unavailable') : waitForFocus(entry);
  }
  return copied === entry ? settle(entry, 'cleared') : 'none';
}

/** Lock path: make the pending attempt now instead of waiting out the 60 seconds. */
export async function clearCopiedChatText(): Promise<ClipboardCleanup | 'waiting' | 'none'> {
  const entry = copied;
  if (!entry) { ++generation; return 'none'; } // also invalidate a copy still being fingerprinted
  if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
  entry.onLock = true;
  return attemptCleanup(entry);
}

export async function chatPasteAvailable(): Promise<boolean> {
  if (!navigator.clipboard?.readText) return false;
  try {
    const permission = await navigator.permissions.query({ name: 'clipboard-read' as PermissionName });
    if (permission.state === 'denied') return false;
    if (permission.state === 'granted') return (await navigator.clipboard.readText()).length > 0;
  } catch { /* Unsupported permission descriptors: let the explicit Paste click request access. */ }
  // Unknown is not empty: keep Paste available so a click can request permission,
  // including text copied outside CHEESECrypt. Never silently substitute stale text.
  return true;
}

export function pasteChatText(): Promise<string> {
  return navigator.clipboard.readText();
}

export function insertChatText(text: string, start: number, end: number, pasted: string) {
  const from = Math.max(0, Math.min(text.length, start));
  const to = Math.max(from, Math.min(text.length, end));
  return { text: text.slice(0, from) + pasted + text.slice(to), caret: from + pasted.length };
}

/** Capture before menu focus changes; never copy selection belonging to a different row. */
export function selectedChatText(root: HTMLElement): string {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.anchorNode || !selection.focusNode
    || !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return '';
  return selection.toString();
}