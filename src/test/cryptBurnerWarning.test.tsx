import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BurnerThreads } from '@/components/crypt/CryptBurner';
import type { BurnerThread } from '@/hooks/useCryptBurner';
import { hideGuidance, loadHiddenGuidance, showAllGuidance } from '@/lib/cryptGuidance';

vi.mock('@/components/crypt/CryptTrustBadge', () => ({ CryptTrustBadge: () => null }));
afterEach(() => { cleanup(); localStorage.clear(); });

const incoming = (friend: boolean): BurnerThread => ({ peer: 'bob', friend, status: {
  state: { phase: 'none' }, incoming: { sid: 'test-request', initiator: 'bob', request: { time: 1, txId: 'request', ephPub: 'key' } },
} });
const mount = (threads: BurnerThread[]) => {
  const onAccept = vi.fn(), onDecline = vi.fn();
  const view = render(<BurnerThreads threads={threads} active={null} now={2} busy={false} nameFor={a => a}
    avatars={{}} unread={{}} onOpen={vi.fn()} onNew={vi.fn()} onAccept={onAccept} onDecline={onDecline}
    onBlock={vi.fn()} onCancel={vi.fn()} onTellEnded={vi.fn()} />);
  return { ...view, onAccept, onDecline };
};

it.each([true, false])('dismissing safety advice never accepts a request (friend=%s) and is restorable', friend => {
  hideGuidance('key-age');
  const { unmount, onAccept, onDecline } = mount([incoming(friend)]);
  fireEvent.click(screen.getByRole('checkbox', { name: "Don't show this again" }));
  expect(loadHiddenGuidance()).toEqual(['key-age', 'burner-request']);
  expect(onAccept).not.toHaveBeenCalled();
  expect(onDecline).not.toHaveBeenCalled();
  unmount();
  const remounted = mount([incoming(friend)]);
  expect(screen.queryByRole('checkbox')).toBeNull();
  act(() => showAllGuidance());
  expect(screen.getByRole('checkbox', { name: "Don't show this again" })).not.toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Accept Ephemeral (Burner) Chat with bob' }));
  expect(remounted.onAccept).toHaveBeenCalledExactlyOnceWith('bob');
});

it('does not offer request warning dismissal when no incoming request exists', () => {
  mount([{ peer: 'bob', friend: true, status: { state: { phase: 'none' }, incoming: null } }]);
  expect(screen.queryByRole('checkbox')).toBeNull();
});