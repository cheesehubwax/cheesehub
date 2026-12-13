import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatPasteAvailable, copyChatText, insertChatText, pasteChatText, selectedChatText } from '@/lib/cryptClipboard';

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const originalPermissions = Object.getOwnPropertyDescriptor(navigator, 'permissions');
afterEach(() => {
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