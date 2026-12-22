import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CryptTorRecovery } from '@/components/crypt/CryptTorRecovery';
import { CryptLockGate } from '@/components/crypt/CryptLockGate';
import { CryptPrivacyGate } from '@/components/crypt/CryptPrivacyGate';
import { loadCustomEndpoint, loadCustomOnly, loadPrivacyGateChoice, saveCustomEndpoint } from '@/lib/cryptNetworkPrivacy';

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

it('keeps exclusive routing on opening and cancelling the warning, without requesting a wallet or public server', async () => {
  saveCustomEndpoint('http://localhost:8088', true);
  const fetcher = vi.fn().mockRejectedValue(new TypeError('Failed to fetch')); vi.stubGlobal('fetch', fetcher);
  const onPublic = vi.fn();
  render(<CryptTorRecovery onPublic={onPublic} />);
  expect(await screen.findByText(/Cannot reach your Tor helper/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Open anyway' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('internet address (IP)');
  expect(loadCustomOnly()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(loadCustomEndpoint()).toBe('http://localhost:8088');
  expect(loadCustomOnly()).toBe(true);
  expect(onPublic).not.toHaveBeenCalled();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toBe('http://localhost:8088/v1/chain/get_info');
});

it('changes to public routing only after confirmation and preserves unrelated device data', async () => {
  saveCustomEndpoint('http://localhost:8088', true);
  localStorage.setItem('private-backup-sentinel', 'keep');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  const onPublic = vi.fn(); render(<CryptTorRecovery onPublic={onPublic} />);
  expect(await screen.findByText(/Cannot reach your Tor helper/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Open anyway' }));
  fireEvent.click(screen.getByRole('button', { name: 'Use public servers & continue' }));
  expect(loadCustomEndpoint()).toBeNull();
  expect(loadCustomOnly()).toBe(false);
  expect(loadPrivacyGateChoice()).toBe('public');
  expect(localStorage.getItem('private-backup-sentinel')).toBe('keep');
  expect(onPublic).toHaveBeenCalledOnce();
});

it('offers recovery while locked without invoking wallet unlock', async () => {
  saveCustomEndpoint('http://localhost:8088', true);
  const onLock = vi.fn();
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
  render(<CryptLockGate account="alice" canLock busy={false} restoring={false} onLock={onLock} onRestore={vi.fn()} unlock />);
  expect(await screen.findByText(/Cannot reach your Tor helper/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Open anyway' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(onLock).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Unlock saved key with Anchor' })).toBeEnabled();
});

it('provides Windows and only the ZIP-based Mac download before entering the first-run privacy setup', () => {
  render(<CryptPrivacyGate onDone={vi.fn()} />);
  expect(screen.getByRole('link', { name: 'Download the helper' })).toHaveAttribute('download', 'cheesecrypt-tor-proxy-v1.9.mjs');
  expect(screen.getByRole('link', { name: 'Download the Windows launcher (.bat)' })).toHaveAttribute('href', `${import.meta.env.BASE_URL}downloads/start-tor-helper.bat`);
  expect(screen.getByRole('link', { name: 'Download the Mac helper bundle (.zip)' })).toHaveAttribute('download', 'cheesecrypt-tor-helper-mac.zip');
  expect(screen.getByText(/the ZIP is the only Mac download/i)).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Download the Mac launcher (.command)' })).not.toBeInTheDocument();
  expect(screen.queryByText(/chmod \+x/)).not.toBeInTheDocument();
});