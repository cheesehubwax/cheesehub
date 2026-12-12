import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CryptMentionText } from '@/components/crypt/CryptMentionText';
import { CryptUnverifiedLinkNotice } from '@/components/crypt/CryptUnverifiedLinkNotice';
import { GUIDANCE_KEY, isGuidanceHidden, showAllGuidance } from '@/lib/cryptGuidance';

beforeEach(() => localStorage.removeItem(GUIDANCE_KEY));
afterEach(cleanup);

describe('decrypted chat link handling', () => {
  it('exposes only the ecosystem destination as a navigable link', () => {
    render(<CryptMentionText text="https://alcor.exchange/ https://example.com/ @alice" account="alice" />);
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('https://alcor.exchange/');
    expect(screen.getByText('https://example.com/').closest('a')).toBeNull();
  });
  it('shows a caution for unsupported links, not an ordinary or ecosystem-only message', () => {
    const { rerender } = render(<CryptUnverifiedLinkNotice text="https://example.com/" />);
    expect(screen.getByRole('note')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
    rerender(<CryptUnverifiedLinkNotice text="https://alcor.exchange/" />);
    expect(screen.queryByRole('note')).toBeNull();
  });
  it('hides only this guidance on this device and allows restoring it', () => {
    const { rerender } = render(<CryptUnverifiedLinkNotice text="https://example.com/" />);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(isGuidanceHidden('unverified-chat-link')).toBe(true);
    expect(isGuidanceHidden('external-link')).toBe(false);
    expect(screen.queryByRole('note')).toBeNull();
    act(() => showAllGuidance());
    rerender(<CryptUnverifiedLinkNotice text="https://example.com/" />);
    expect(screen.getByRole('note')).toBeInTheDocument();
  });
});