import { webcrypto } from 'node:crypto';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { chatPasteAvailable, copyChatText, insertChatText, pasteChatText, selectedChatText, clearCopiedChatText, saveClipboardCleanup, setClipboardCleanupNotice } from '@/lib/cryptClipboard';

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const originalPermissions = Object.getOwnPropertyDescriptor(navigator, 'permissions');
afterEach(() => {
  saveClipboardCleanup(false);
  setClipboardCleanupNotice(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
  else delete (navigator as unknown as { clipboard?: Clipboard }).clipboard;
  if (originalPermissions) Object.defineProperty(navigator, 'permissions', originalPermissions);
  else delete (navigator as unknown as { permissions?: Permissions }).permissions;
});

describe('chat clipboard', () => {
  it('inserts at the caret without replacing surrounding text', () => {
    expect(insertChatText('hello world', 6, 6, 'new ')).toEqual({ text: 'hello new world', caret: 10 });
  });
  it('replaces only the selected text, including multiline and emoji', () => {
    expect(insertChatText('hello world!', 6, 11, '🧀\nfriend')).toEqual({ text: 'hello 🧀\nfriend!', caret: 15 });
  });
  it('copies the exact selected text and pastes the current system clipboard, not a cached copy', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const readText = vi.fn().mockResolvedValue('changed outside chat');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText, readText } });
    await copyChatText('selected snippet');
    expect(writeText).toHaveBeenCalledWith('selected snippet');
    expect(await pasteChatText()).toBe('changed outside chat');
  });
  it('does not read clipboard contents when permission has not been granted', async () => {
    const readText = vi.fn();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: vi.fn().mockResolvedValue({ state: 'prompt' }) } });
    expect(await chatPasteAvailable()).toBe(true);
    expect(readText).not.toHaveBeenCalled();
  });
  it('disables Paste for denied permission or an empty clipboard with granted permission', async () => {
    const readText = vi.fn().mockResolvedValue('');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText } });
    const query = vi.fn().mockResolvedValue({ state: 'denied' });
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query } });
    expect(await chatPasteAvailable()).toBe(false);
    expect(readText).not.toHaveBeenCalled();
    query.mockResolvedValue({ state: 'granted' });
    expect(await chatPasteAvailable()).toBe(false);
    readText.mockResolvedValue('external text');
    expect(await chatPasteAvailable()).toBe(true);
  });
  it('refuses selected text outside the clicked message', () => {
    const root = document.createElement('div'); root.textContent = 'inside';
    const outside = document.createElement('div'); outside.textContent = 'outside';
    document.body.append(root, outside);
    const range = document.createRange(); range.selectNodeContents(outside);
    window.getSelection()!.removeAllRanges(); window.getSelection()!.addRange(range);
    expect(selectedChatText(root)).toBe('');
    range.selectNodeContents(root); window.getSelection()!.removeAllRanges(); window.getSelection()!.addRange(range);
    expect(selectedChatText(root)).toBe('inside');
    root.remove(); outside.remove(); window.getSelection()!.removeAllRanges();
  });
});

describe('best-effort copied chat cleanup', () => {
  let text: string;
  let read: ReturnType<typeof vi.fn>, write: ReturnType<typeof vi.fn>, announce: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('crypto', webcrypto);
    text = '';
    read = vi.fn(async () => text);
    write = vi.fn(async (v: string) => { text = v; });
    announce = vi.fn();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: read, writeText: write } });
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: vi.fn(async () => ({ state: 'granted' })) } });
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    saveClipboardCleanup(true);
    setClipboardCleanupNotice(announce);
  });

  it('clears exactly at 60 seconds, never reads on copy or before that, and reports it', async () => {
    await copyChatText('🧀 selected\ntext');
    expect(read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(text).toBe('🧀 selected\ntext');
    expect(read).not.toHaveBeenCalled();
    // Run the scheduled attempt, then await the same pending attempt through the lock entry point.
    await vi.advanceTimersByTimeAsync(1);
    await clearCopiedChatText();
    expect(text).toBe('');
    expect(write).toHaveBeenCalledWith('');
    expect(read).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith('cleared', expect.any(Boolean));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(read).toHaveBeenCalledTimes(1);
  });
  it('lock attempts immediate cleanup without waiting out the countdown', async () => {
    await copyChatText('private text');
    expect(await clearCopiedChatText()).toBe('cleared');
    expect(text).toBe('');
    expect(announce).toHaveBeenCalledWith('cleared', true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(1);
  });
  it('preserves text copied elsewhere after the chat copy', async () => {
    await copyChatText('private text'); text = 'new work';
    expect(await clearCopiedChatText()).toBe('changed');
    expect(text).toBe('new work');
    expect(write).not.toHaveBeenCalledWith('');
    expect(await clearCopiedChatText()).toBe('none');
  });
  it('a second chat copy resets the countdown and replaces the earlier fingerprint', async () => {
    await copyChatText('first'); await vi.advanceTimersByTimeAsync(30_000);
    await copyChatText('second'); await vi.advanceTimersByTimeAsync(30_000);
    expect(read).not.toHaveBeenCalled(); expect(text).toBe('second');
    await vi.advanceTimersByTimeAsync(30_000); await clearCopiedChatText();
    expect(text).toBe(''); expect(read).toHaveBeenCalledTimes(1);
  });
  it('when out of focus it makes no read, then attempts once on returning', async () => {
    await copyChatText('private text');
    vi.mocked(document.hasFocus).mockReturnValue(false);
    expect(await clearCopiedChatText()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(180_000);
    expect(read).not.toHaveBeenCalled();
    vi.mocked(document.hasFocus).mockReturnValue(true);
    window.dispatchEvent(new Event('focus'));
    await clearCopiedChatText();
    expect(text).toBe('');
    window.dispatchEvent(new Event('focus'));
    expect(read).toHaveBeenCalledTimes(1);
  });
  it.each(['prompt', 'denied', 'unsupported'])('does not read or prompt for %s permission; reports that cleanup was unavailable', async permission => {
    vi.mocked(navigator.permissions.query).mockImplementation(async () => {
      if (permission === 'unsupported') throw Error('unsupported');
      return { state: permission } as PermissionStatus;
    });
    await copyChatText('private text');
    expect(await clearCopiedChatText()).toBe('unavailable');
    expect(read).not.toHaveBeenCalled(); expect(write).not.toHaveBeenCalledWith('');
    expect(text).toBe('private text');
    expect(announce).toHaveBeenCalledWith('unavailable', true);
  });
  it.each(['read', 'write'])('handles a failed %s without throwing or claiming cleanup', async failing => {
    await copyChatText('private text');
    (failing === 'read' ? read : write).mockRejectedValueOnce(Error('denied'));
    expect(await clearCopiedChatText()).toBe('unavailable');
    expect(text).toBe('private text');
    expect(announce).toHaveBeenCalledWith('unavailable', true);
  });
  it('switching off cancels the pending cleanup and makes no reads', async () => {
    await copyChatText('first'); saveClipboardCleanup(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await clearCopiedChatText()).toBe('none');
    await copyChatText('second'); await vi.advanceTimersByTimeAsync(60_000);
    expect(read).not.toHaveBeenCalled(); expect(text).toBe('second');
  });
  it('a newer in-app copy during the asynchronous read cancels the older cleanup', async () => {
    await copyChatText('first');
    let finish: (value: string) => void = () => {};
    read.mockImplementationOnce(() => new Promise<string>(r => { finish = r; }));
    const cleaning = clearCopiedChatText();
    await Promise.resolve();
    await copyChatText('second');
    finish('first');
    expect(await cleaning).toBe('none');
    expect(text).toBe('second'); expect(write).not.toHaveBeenCalledWith('');
    expect(await clearCopiedChatText()).toBe('cleared');
  });
  it('simultaneous lock attempts share a single read and a single clear', async () => {
    await copyChatText('first');
    expect(await Promise.all([clearCopiedChatText(), clearCopiedChatText()])).toEqual(['cleared', 'cleared']);
    expect(read).toHaveBeenCalledTimes(1);
    expect(write.mock.calls.filter(([v]) => v === '')).toHaveLength(1);
    expect(announce).toHaveBeenCalledTimes(1);
  });
  it('a lock while the copy is still being written invalidates its pending timer', async () => {
    let finish: () => void = () => {};
    write.mockImplementationOnce(() => new Promise<void>(r => { finish = r; }));
    const copying = copyChatText('first');
    expect(await clearCopiedChatText()).toBe('none');
    finish(); await copying;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).not.toHaveBeenCalled();
  });
});
