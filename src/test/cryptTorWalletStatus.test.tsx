import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CryptTorWalletStatus } from '@/components/crypt/CryptTorWalletStatus';
import { saveCustomEndpoint, loadCustomOnly } from '@/lib/cryptNetworkPrivacy';

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

it('warns before unlock when the helper is down and retries only through the helper', async () => {
  saveCustomEndpoint('http://127.0.0.1:8088', true);
  const fetcher = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(new Response('{"head_block_num":123}'));
  vi.stubGlobal('fetch', fetcher);
  render(<CryptTorWalletStatus />);
  expect(await screen.findByText(/Cannot reach your Tor helper/)).toBeVisible();
  expect(loadCustomOnly()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Check Tor & helper again' }));
  expect(await screen.findByText(/completed a WAX lookup/)).toBeVisible();
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['http://127.0.0.1:8088/v1/chain/get_info', 'http://127.0.0.1:8088/v1/chain/get_info']);
});

it('distinguishes an answering helper with Tor stopped from a verified lookup', async () => {
  saveCustomEndpoint('http://127.0.0.1:8088', true);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"error":"Tor is not running"}', { status: 503 })));
  render(<CryptTorWalletStatus />);
  expect(await screen.findByText(/Your helper answered, but Tor is not running/)).toBeVisible();
  expect(loadCustomOnly()).toBe(true);
});

it('does not treat a capabilities or malformed response as a working Tor lookup', async () => {
  saveCustomEndpoint('http://127.0.0.1:8088', true);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"helper":"cheesecrypt-tor"}')));
  render(<CryptTorWalletStatus />);
  expect(await screen.findByText(/could not complete this lookup through Tor/)).toBeVisible();
});

it('does not start diagnostics without an exclusive local helper', () => {
  saveCustomEndpoint('https://history.example.com', true);
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  render(<CryptTorWalletStatus />);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(fetcher).not.toHaveBeenCalled();
});