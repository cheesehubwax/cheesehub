import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CryptAnchorTorButton, CryptAnchorTorPanel } from '@/components/crypt/CryptAnchorTor';
import { CryptPrivacyGate } from '@/components/crypt/CryptPrivacyGate';
import { CryptLockGate } from '@/components/crypt/CryptLockGate';
import { loadAnchorTor, saveAnchorTor } from '@/lib/cryptAnchorTor';
import { loadCustomEndpoint, loadCustomOnly, saveCustomEndpoint, savePrivacyGateChoice } from '@/lib/cryptNetworkPrivacy';

beforeEach(() => window.history.pushState({}, '', '/crypt'));
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); window.history.pushState({}, '', '/'); });
const OPEN = /Set up Anchor through Tor/;
const SWITCH = "Send this page's Anchor wallet link only through my Tor helper";

it('opens before any wallet is connected, including for a returning public-server visitor, without network requests', () => {
  savePrivacyGateChoice('public');
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  render(<CryptAnchorTorButton />);
  fireEvent.click(screen.getByRole('button', { name: OPEN }));
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveTextContent('Anchor through Tor is off on this device.');
  expect(dialog).toHaveTextContent('Optional and unticked by default.');
  expect(dialog).toHaveTextContent('Not covered: the Anchor app itself');
  expect(within(dialog).getByRole('link', { name: 'Download the helper (v1.9)' })).toHaveAttribute('download', 'cheesecrypt-tor-proxy-v1.9.mjs');
  expect(within(dialog).getByLabelText(SWITCH)).not.toBeChecked();
  expect(fetcher).not.toHaveBeenCalled();
});

it('is offered on the first-run privacy screen and the locked key screen', () => {
  render(<CryptPrivacyGate onDone={vi.fn()} />);
  expect(screen.getByRole('button', { name: OPEN })).toBeEnabled();
  cleanup();
  render(<CryptLockGate account="alice" canLock busy={false} restoring={false} onLock={vi.fn()} onRestore={vi.fn()} unlock />);
  expect(screen.getByRole('button', { name: OPEN })).toBeEnabled();
});

it('saves the helper as the only server from the setup itself, only after it answers', async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ actions: [] })));
  vi.stubGlobal('fetch', fetcher);
  render(<CryptAnchorTorPanel />);
  fireEvent.change(screen.getByLabelText('Tor helper address'), { target: { value: 'https://history.example' } });
  fireEvent.click(screen.getByRole('button', { name: 'Test & save helper' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('helper address on this computer');
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Tor helper address'), { target: { value: 'http://localhost:8088' } });
  fireEvent.click(screen.getByRole('button', { name: 'Test & save helper' }));
  expect(await screen.findByText(/Helper saved: http:\/\/localhost:8088 · only this server/)).toBeInTheDocument();
  expect(loadCustomEndpoint()).toBe('http://localhost:8088');
  expect(loadCustomOnly()).toBe(true);
  expect(screen.getByLabelText(SWITCH)).not.toBeChecked();
});

it('switches back on as a saved choice and words it as a request, not a checked connection', () => {
  saveCustomEndpoint('http://localhost:8088', true); saveAnchorTor(false);
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  render(<CryptAnchorTorPanel />);
  expect(screen.getByText('Anchor through Tor is off on this device.')).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText(SWITCH));
  expect(loadAnchorTor()).toBe(true);
  expect(screen.getByText(/switched on for this device \(a saved choice, not a connection check\)/)).toBeInTheDocument();
  expect(screen.queryByLabelText('Connection check results')).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});

it('returns to the direct link only after an internet-address warning is confirmed', () => {
  saveCustomEndpoint('http://localhost:8088', true); saveAnchorTor(true);
  render(<CryptAnchorTorPanel />);
  fireEvent.click(screen.getByLabelText(SWITCH));
  expect(screen.getByRole('dialog')).toHaveTextContent('internet address (IP)');
  expect(loadAnchorTor()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(loadAnchorTor()).toBe(true);
  fireEvent.click(screen.getByLabelText(SWITCH));
  fireEvent.click(screen.getByRole('button', { name: 'Switch off & connect directly' }));
  expect(loadAnchorTor()).toBe(false);
  expect(loadCustomOnly()).toBe(true);
});

it('reports a failed helper check without claiming the wallet link or the Anchor app', async () => {
  saveCustomEndpoint('http://localhost:8088', true); saveAnchorTor(true);
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('refused'); }));
  render(<CryptAnchorTorPanel />);
  fireEvent.click(screen.getByRole('button', { name: 'Check now' }));
  const results = await screen.findByLabelText('Connection check results');
  expect(results).toHaveTextContent('❌ Helper');
  expect(results).toHaveTextContent('not reachable');
  expect(results).not.toHaveTextContent('✅');
  expect(results).toHaveTextContent('Anchor app: cannot be checked from this page');
});

it('guides to a VPN for the Anchor app without contacting anything or claiming to connect one', () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  render(<CryptAnchorTorPanel />);
  const guide = screen.getByText(/Cover the Anchor app with a VPN/).closest('details')!;
  expect(guide).toHaveTextContent('This page cannot start, connect or detect a VPN');
  expect(guide).toHaveTextContent('before opening Anchor');
  const order = within(guide).getByRole('list', { name: 'VPN start order', hidden: true });
  expect(within(order).getAllByRole('listitem', { hidden: true }).map(li => li.textContent)).toEqual([
    'Switch on the VPN and wait until it says connected.', 'Open Tor Browser and press Connect.', 'Start the Tor helper.', 'Open Anchor.', 'Open CHEESECrypt and press Check now.',
  ]);
  expect(guide).toHaveTextContent('not connected to, paid by or responsible for these companies');
  expect(guide).toHaveTextContent('does not run a VPN');
  const links = within(guide).getAllByRole('link', { hidden: true });
  expect(links.map(a => a.getAttribute('href'))).toEqual([
    'https://protonvpn.com/free-vpn', 'https://protonvpn.com/privacy-policy', 'https://windscribe.com/features/use-for-free', 'https://windscribe.com/privacy',
  ]);
  for (const a of links) { expect(a).toHaveAttribute('rel', 'noopener noreferrer'); expect(a).not.toHaveAttribute('download'); }
  expect(fetcher).not.toHaveBeenCalled();
});

it('offers the Windows Anchor launcher only as a partial extra on top of a VPN', () => {
  render(<CryptAnchorTorPanel />);
  const link = screen.getByRole('link', { name: 'Partial Anchor launcher for Windows (.bat)' });
  expect(link).toHaveAttribute('download', 'start-anchor-partial-tor.bat');
  expect(link.getAttribute('href')).toContain('downloads/start-anchor-partial-tor.bat');
  const box = link.closest('details')!;
  expect(box).toHaveTextContent("Anchor's relay connection still goes out directly");
  expect(box).toHaveTextContent('never a replacement for one');
  expect(box).toHaveTextContent('Not yet traffic-tested on a real PC');
  expect(box).toHaveTextContent('not made or endorsed by Greymass');
});
