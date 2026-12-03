import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';
import { ChatMessageItem } from '@/components/crypt/ChatMessageItem';
import type { EditedMessage } from '@/lib/cryptEdits';
import type { ReactionPill } from '@/lib/cryptReactions';

const row: EditedMessage = { key: 'k1', txId: 'tx1', time: 100, from: 'bob', to: 'alice', text: 'hello', parts: 1, missing: 0, group: null };
const pill: ReactionPill = { emoji: '👍', count: 3, mine: true, from: ['alice', 'bob', 'carol'] };

/** Renders one reaction pill, with a handler while the 24-hour window is open and without it once closed. */
function mount(onReact?: () => void) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ChatMessageItem m={row} account="alice" avatars={{}} contacts={{}} active="bob" activeGroup={null}
      nameFor={a => a} openedAt={{ current: 0 }} onReply={() => {}} onOpenQuote={() => {}} highlighted={false}
      reactions={[pill]} onReact={onReact} />
  </QueryClientProvider>);
}

const pillEl = () => screen.getByLabelText('👍 3, including you');

afterEach(cleanup);

describe('reaction pill appearance', () => {
  it('stays fully visible once the 24-hour edit window has closed', () => {
    mount();
    const el = pillEl();
    expect((el as HTMLButtonElement).disabled).toBeFalsy();
    expect(el.getAttribute('aria-disabled')).toBeNull();
    expect(el.className).not.toMatch(/opacity-/);
  });

  it('keeps the same pill styling while the window is still open', () => {
    mount();
    const closed = pillEl().className;
    cleanup();
    mount(() => {});
    const open = pillEl().className;
    for (const token of ['rounded-full', 'border', 'px-1.5', 'py-0.5', 'text-xs', 'border-cheese', 'bg-cheese/20']) {
      expect(closed).toContain(token);
      expect(open).toContain(token);
    }
    expect(open).not.toMatch(/(^|\s)opacity-/);
    expect(screen.getByLabelText('👍 3, including you')).toHaveAttribute('aria-pressed', 'true');
  });
});
