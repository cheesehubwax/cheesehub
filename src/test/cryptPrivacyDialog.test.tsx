import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CryptPrivacyDialog } from '@/components/crypt/CryptPrivacyDialog';
import { loadCustomEndpoint, loadCustomOnly, saveCustomEndpoint } from '@/lib/cryptNetworkPrivacy';

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

const props = {
  onOpenChange: vi.fn(), mode: 'standard' as const, setMode: vi.fn(),
  loadFullHistory: vi.fn(), idleMinutes: 30 as const, setIdleMinutes: vi.fn(),
  shieldOn: false, setShieldOn: vi.fn(), hardening: { cold: false }, setHardening: vi.fn(),
};
const checkbox = () => screen.getByRole('checkbox', { name: 'Use only this server (no public servers if it fails)' });
const renderPrivacy = (ui: ReactNode) => {
  const view = render(ui);
  const expandServer = () => {
    const trigger = screen.queryByRole('button', { name: /Advanced: custom server & Tor checks/ });
    if (trigger?.getAttribute('aria-expanded') === 'false') fireEvent.click(trigger);
  };
  expandServer();
  return { ...view, rerender: (next: ReactNode) => { view.rerender(next); expandServer(); } };
};

describe('privacy checkbox persistence', () => {
  it('autofills the local helper without replacing the connected server before testing', () => {
    saveCustomEndpoint('https://history.example.com', true);
    renderPrivacy(<CryptPrivacyDialog {...props} open />);
    fireEvent.click(screen.getByRole('button', { name: 'Autofill Tor helper' }));
    expect(loadCustomEndpoint()).toBe('https://history.example.com');
    expect(loadCustomOnly()).toBe(true);
  });

  it('stays checked after closing and reopening before a server is connected', () => {
    const view = renderPrivacy(<CryptPrivacyDialog {...props} open />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Custom history server' }), { target: { value: 'http://localhost:8088' } });
    fireEvent.click(checkbox());
    view.rerender(<CryptPrivacyDialog {...props} open={false} />);
    view.rerender(<CryptPrivacyDialog {...props} open />);
    expect(checkbox()).toBeChecked();
    expect(loadCustomEndpoint()).toBeNull();
    expect(loadCustomOnly()).toBe(false);
  });

  it('retains the preference after a failed test, then activates only after success', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ actions: [] }) });
    vi.stubGlobal('fetch', fetcher);
    const view = renderPrivacy(<CryptPrivacyDialog {...props} open />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Custom history server' }), { target: { value: 'http://localhost:8088' } });
    fireEvent.click(checkbox());
    fireEvent.click(screen.getByRole('button', { name: 'Test & connect server' }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Test & connect server' })).toBeEnabled());
    expect(loadCustomEndpoint()).toBeNull();
    view.rerender(<CryptPrivacyDialog {...props} open={false} />);
    view.rerender(<CryptPrivacyDialog {...props} open />);
    expect(checkbox()).toBeChecked();
    fireEvent.change(screen.getByRole('textbox', { name: 'Custom history server' }), { target: { value: 'http://localhost:8088' } });
    fireEvent.click(screen.getByRole('button', { name: 'Test & connect server' }));
    await waitFor(() => expect(loadCustomOnly()).toBe(true));
    expect(loadCustomEndpoint()).toBe('http://localhost:8088');
  });

  it('persists toggles in both directions for an already connected server', () => {
    saveCustomEndpoint('http://localhost:8088', false);
    const view = renderPrivacy(<CryptPrivacyDialog {...props} open />);
    fireEvent.click(checkbox());
    view.rerender(<CryptPrivacyDialog {...props} open={false} />);
    view.rerender(<CryptPrivacyDialog {...props} open />);
    expect(checkbox()).toBeChecked();
    expect(loadCustomOnly()).toBe(true);
    fireEvent.click(checkbox());
    view.rerender(<CryptPrivacyDialog {...props} open={false} />);
    view.rerender(<CryptPrivacyDialog {...props} open />);
    expect(checkbox()).not.toBeChecked();
    expect(loadCustomOnly()).toBe(false);
  });

  it('links the helper download to the versioned file', () => {
    renderPrivacy(<CryptPrivacyDialog {...props} open />);
    fireEvent.click(screen.getByRole('button', { name: /VPN, Tor & Anchor setup/ }));
    const link = screen.getByRole('link', { name: 'Download the helper (v1.9)' });
    expect(link.getAttribute('download')).toBe('cheesecrypt-tor-proxy-v1.9.mjs');
    expect(link.getAttribute('href')).toContain('downloads/cheesecrypt-tor-proxy-v1.9.mjs');
    const launcher = screen.getByRole('link', { name: 'Windows helper launcher (.bat)' });
    expect(launcher.getAttribute('download')).toBe('start-tor-helper.bat');
    expect(launcher.getAttribute('href')).toContain('downloads/start-tor-helper.bat');
    expect(screen.getByRole('link', { name: 'Mac helper bundle (.zip)' })).toHaveAttribute('download', 'cheesecrypt-tor-helper-mac.zip');
    expect(screen.queryByRole('link', { name: 'Download the Mac launcher (.command)' })).not.toBeInTheDocument();
    expect(screen.queryByText(/chmod \+x/)).not.toBeInTheDocument();
    expect(screen.getByText('node cheesecrypt-tor-proxy-v1.9.mjs', { exact: false })).toBeInTheDocument();
  });
});