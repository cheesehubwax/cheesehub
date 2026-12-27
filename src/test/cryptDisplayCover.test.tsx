import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, render } from '@testing-library/react';
import { COVER_ATTR, PRINT_ATTR, useCryptDisplayCover, useCryptPrintHiding } from '@/hooks/useCryptDisplayCover';
import { loadShield, saveShield } from '@/lib/cryptPanicLock';

const root = document.documentElement;
let hidden = false;
const setHidden = (v: boolean) => { hidden = v; act(() => { document.dispatchEvent(new Event('visibilitychange')); }); };
function Cover({ on }: { on: boolean }) { useCryptDisplayCover(on); return <textarea defaultValue="draft" />; }
function Print() { useCryptPrintHiding(); return null; }

describe('tab cover setting', () => {
  beforeEach(() => localStorage.clear());
  it('is on by default', () => { expect(loadShield()).toBe(true); });
  it('keeps a saved off choice and a saved on choice', () => {
    saveShield(false); expect(loadShield()).toBe(false);
    saveShield(true); expect(loadShield()).toBe(true);
    localStorage.setItem('cheesecrypt-screen-shield', '0'); expect(loadShield()).toBe(false);
  });
});

describe('display cover', () => {
  beforeEach(() => { hidden = false; Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden }); });
  afterEach(() => { delete (document as unknown as Record<string, unknown>).hidden; root.removeAttribute(COVER_ATTR); });

  it('covers while the tab is hidden and uncovers on return, keeping the draft', () => {
    const { container } = render(<Cover on />);
    const draft = container.querySelector('textarea')!;
    draft.value = 'unsent words';
    expect(root.hasAttribute(COVER_ATTR)).toBe(false);
    setHidden(true);
    expect(root.hasAttribute(COVER_ATTR)).toBe(true);
    setHidden(false);
    expect(root.hasAttribute(COVER_ATTR)).toBe(false);
    expect(container.querySelector('textarea')).toBe(draft);
    expect(draft.value).toBe('unsent words');
  });
  it('ignores window blur: wallet prompts and players take focus without leaving', () => {
    render(<Cover on />);
    act(() => { window.dispatchEvent(new Event('blur')); });
    expect(root.hasAttribute(COVER_ATTR)).toBe(false);
  });
  it('covers on page hide and clears when a restored page is visible again', () => {
    render(<Cover on />);
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(root.hasAttribute(COVER_ATTR)).toBe(true);
    act(() => { window.dispatchEvent(new Event('pageshow')); });
    expect(root.hasAttribute(COVER_ATTR)).toBe(false);
  });
  it('does nothing when switched off, and clears when switched off or unmounted', () => {
    const view = render(<Cover on={false} />);
    setHidden(true);
    expect(root.hasAttribute(COVER_ATTR)).toBe(false);
    view.rerender(<Cover on />);
    expect(root.hasAttribute(COVER_ATTR)).toBe(true);
    view.rerender(<Cover on={false} />);
    expect(root.hasAttribute(COVER_ATTR)).toBe(false);
    view.rerender(<Cover on />);
    view.unmount();
    expect(root.hasAttribute(COVER_ATTR)).toBe(false);
  });
});

describe('print hiding', () => {
  it('marks the page while mounted, whatever the cover setting', () => {
    const view = render(<Print />);
    expect(root.hasAttribute(PRINT_ATTR)).toBe(true);
    view.unmount();
    expect(root.hasAttribute(PRINT_ATTR)).toBe(false);
  });
});
