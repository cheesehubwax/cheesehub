import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { useState, createRef } from 'react';
import { CryptComposer } from '@/components/crypt/CryptComposer';

function Harness({ onSend, external, mentionable, initial = 'hello world' }: { onSend: (t: string) => void; external?: (set: (t: string) => void) => void; mentionable?: string[]; initial?: string }) {
  const [text, setText] = useState(initial);
  const [ref] = useState(() => createRef<HTMLTextAreaElement>());
  external?.(setText);
  return <CryptComposer account="a" active="b" activeGroup={undefined} activeInvite={undefined} nameFor={x => x}
    replyingTo={null} setReplyingTo={() => {}} composerRef={ref} mentionable={mentionable} text={text} setText={setText}
    tooLong={false} bytes={0} maxBytes={100} parts={1} copies={1} setAttachingNft={() => {}}
    busy={false} listHidden={false} agreed setAgreed={() => {}} totalCost="" send={() => onSend(text)} />;
}

describe('CryptComposer draft', () => {
  it('fast repeated deletes end with the exact text', () => {
    render(<Harness onSend={() => {}} />);
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    let v = 'hello world';
    for (let i = 0; i < 6; i++) { v = v.slice(0, -1); fireEvent.change(box, { target: { value: v } }); }
    expect(box.value).toBe('hello');
  });
  it('Send right after typing uses the newest text', async () => {
    const onSend = vi.fn();
    render(<Harness onSend={onSend} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'hello there' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })); });
    expect(onSend).toHaveBeenLastCalledWith('hello there');
  });
  it('external clears update the box', () => {
    let set!: (t: string) => void;
    render(<Harness onSend={() => {}} external={s => { set = s; }} />);
    act(() => set(''));
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
  });
});

describe('CryptComposer clipboard menu', () => {
  it('copies the selected snippet then replaces only the captured selection on Paste', async () => {
    vi.stubGlobal('DOMRect', { fromRect: ({ x = 0, y = 0, width = 0, height = 0 } = {}) => ({ x, y, width, height, top: y, left: x, bottom: y + height, right: x + width }) });
    const writeText = vi.fn().mockResolvedValue(undefined);
    const readText = vi.fn().mockResolvedValue('friend');
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const permissions = Object.getOwnPropertyDescriptor(navigator, 'permissions');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText, readText } });
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: vi.fn().mockResolvedValue({ state: 'granted' }) } });
    try {
      render(<Harness onSend={() => {}} />);
      const box = screen.getByRole('textbox') as HTMLTextAreaElement;
      box.focus(); box.setSelectionRange(6, 11);
      fireEvent.contextMenu(box);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Copy' }));
      expect(writeText).toHaveBeenCalledWith('world');
      await act(async () => {});
      box.setSelectionRange(6, 11);
      await act(async () => { fireEvent.contextMenu(box); });
      expect(screen.getByRole('menuitem', { name: 'Paste' })).not.toHaveAttribute('data-disabled');
      await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Paste' })); });
      expect(box.value).toBe('hello friend');
      expect(box.selectionStart).toBe(12);
    } finally {
      vi.unstubAllGlobals();
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
      else delete (navigator as unknown as { clipboard?: Clipboard }).clipboard;
      if (permissions) Object.defineProperty(navigator, 'permissions', permissions);
      else delete (navigator as unknown as { permissions?: Permissions }).permissions;
    }
  });
});

describe('CryptComposer @ picker', () => {
  const type = (box: HTMLTextAreaElement, value: string) => { fireEvent.change(box, { target: { value, selectionStart: value.length, selectionEnd: value.length } }); };
  const setup = (onSend = vi.fn()) => {
    render(<Harness onSend={onSend} initial="" mentionable={['eventhorizon', 'qu.ug.wam', 'bob']} />);
    return screen.getByRole('textbox') as HTMLTextAreaElement;
  };
  it('offers only matching recipients and inserts the picked account with the keyboard', async () => {
    const onSend = vi.fn();
    const box = setup(onSend);
    type(box, 'hey @');
    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['eventhorizon', 'qu.ug.wam', 'bob']);
    type(box, 'hey @qu');
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(box.value).toBe('hey @qu.ug.wam ');
    expect(box.selectionStart).toBe(15);
    expect(screen.queryByRole('listbox')).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })); });
    expect(onSend).toHaveBeenLastCalledWith('hey @qu.ug.wam ');
  });
  it('arrow keys move the choice and a click picks it', () => {
    const box = setup();
    type(box, '@');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { selected: true }).textContent).toBe('qu.ug.wam');
    fireEvent.keyDown(box, { key: 'ArrowUp' }); fireEvent.keyDown(box, { key: 'ArrowUp' });
    expect(screen.getByRole('option', { selected: true }).textContent).toBe('bob');
    fireEvent.click(screen.getByRole('option', { name: 'eventhorizon' }));
    expect(box.value).toBe('@eventhorizon ');
  });
  it('Escape closes it without changing the text, and no match or no recipients shows nothing', () => {
    const box = setup();
    type(box, '@e');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(box.value).toBe('@e');
    type(box, '@ev');
    expect(screen.queryByRole('listbox')).toBeNull();
    type(box, 'mail a@e');
    expect(screen.queryByRole('listbox')).toBeNull();
    type(box, '@zzz');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
