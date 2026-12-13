/** Only availability is remembered, never clipboard plaintext. Reads require an explicit paste
 * or an already-granted browser permission when the user opens the composer menu. */
export async function copyChatText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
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