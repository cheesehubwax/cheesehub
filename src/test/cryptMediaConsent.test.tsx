import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const h = vi.hoisted(() => ({ fetch: vi.fn(), toggle: vi.fn(), stop: vi.fn(), wallet: vi.fn() }));
vi.mock('@/lib/cryptMediaProxy', async original => ({ ...await original<typeof import('@/lib/cryptMediaProxy')>(), fetchCryptAsset: h.fetch }));
vi.mock('@/lib/cryptAudio', () => {
  const state = { key: null, playing: false, loading: false, time: 0, duration: 0, failedKeys: new Set() };
  return { cryptAudio: { subscribe: () => () => {}, getState: () => state, toggle: h.toggle, stop: h.stop }, mediaCandidates: (u: string) => [u] };
});
vi.mock('@/components/shared/IpfsImage', () => ({ IpfsImage: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} /> }));
vi.mock('@/hooks/useUserNFTs', () => ({ useUserNFTs: h.wallet }));
import { CryptNftCard } from '@/components/crypt/CryptNftCard';
import { CryptMediaSetting } from '@/components/crypt/CryptMediaSetting';
import { ChatMessageItem } from '@/components/crypt/ChatMessageItem';
import { WalletAvatarPicker } from '@/components/crypt/AvatarEditor';
import { PixelAvatar } from '@/components/crypt/PixelAvatar';
import { loadClickMedia, saveClickMedia } from '@/lib/cryptMediaConsent';
import { MediaBlockedError } from '@/lib/cryptMediaProxy';
import { nftToken } from '@/lib/cryptNft';
const asset = { name: 'Privacy Squeak', image: 'https://media.example/art.png', isSfx: true, tracks: [{ url: 'https://media.example/sound.mp3', label: 'Main' }] };
const mount = (ui: React.ReactElement, client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) => render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); h.fetch.mockResolvedValue(asset); });
afterEach(() => cleanup());
describe('optional click-to-load media', () => {
  it('is off by default and persists explicit on/off choices', () => {
    expect(loadClickMedia()).toBe(false);
    render(<CryptMediaSetting />);
    fireEvent.click(screen.getByRole('checkbox', { name: /Click to load media/ }));
    expect(loadClickMedia()).toBe(true);
    expect(h.stop).toHaveBeenCalledTimes(1);
    cleanup(); render(<CryptMediaSetting />);
    expect(screen.getByRole('checkbox')).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(loadClickMedia()).toBe(false);
  });
  it('makes no metadata request or picture before a click, then loads without SFX autoplay', async () => {
    saveClickMedia(true);
    const view = mount(<CryptNftCard assetId="100" autoplayKey="privacy:100" />);
    expect(h.fetch).not.toHaveBeenCalled(); expect(view.container.querySelector('img')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '🖼️ Load NFT media' }));
    const play = await screen.findByRole('button', { name: 'Play sound effect Privacy Squeak' });
    expect(h.fetch).toHaveBeenCalledWith('100'); expect(h.toggle).not.toHaveBeenCalled();
    fireEvent.click(play); expect(h.toggle).toHaveBeenCalledWith('100:0', asset.tracks[0].url);
  });
  it('does not let a cached asset or another card grant consent', () => {
    saveClickMedia(true);
    const client = new QueryClient(); client.setQueryData(['crypt-nft', '100'], asset);
    const view = mount(<><CryptNftCard assetId="100" /><CryptNftCard assetId="100" /></>, client);
    expect(screen.getAllByRole('button', { name: '🖼️ Load NFT media' })).toHaveLength(2);
    expect(view.container.querySelector('img')).toBeNull(); expect(h.fetch).not.toHaveBeenCalled();
  });
  it('stops row-level sound-effect metadata prefetch too', () => {
    saveClickMedia(true);
    mount(<ChatMessageItem m={{ key: 'row1', from: 'alice', text: nftToken('100'), txId: 'abc', time: 1 } as never} account="alice" avatars={{}} contacts={{}} active="bob" activeGroup={null} nameFor={a => a} openedAt={{ current: 0 }} onReply={vi.fn()} onOpenQuote={vi.fn()} highlighted={false} />);
    expect(screen.getByRole('button', { name: '🖼️ Load NFT media' })).toBeInTheDocument();
    expect(h.fetch).not.toHaveBeenCalled();
  });
  it('resets consent on a different asset and when re-enabled; off restores once-only autoplay', async () => {
    saveClickMedia(true);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = mount(<CryptNftCard assetId="100" autoplayKey="privacy-reset" />, client);
    fireEvent.click(screen.getByRole('button', { name: '🖼️ Load NFT media' }));
    await screen.findByRole('button', { name: 'Play sound effect Privacy Squeak' });
    view.rerender(<QueryClientProvider client={client}><CryptNftCard assetId="101" autoplayKey="privacy-reset" /></QueryClientProvider>);
    expect(screen.getByRole('button', { name: '🖼️ Load NFT media' })).toBeInTheDocument();
    act(() => saveClickMedia(false));
    await waitFor(() => expect(h.toggle).toHaveBeenCalledTimes(1));
    act(() => saveClickMedia(true));
    expect(screen.getByRole('button', { name: '🖼️ Load NFT media' })).toBeInTheDocument();
  });
  it('keeps helper failures closed after a click', async () => {
    saveClickMedia(true); h.fetch.mockRejectedValue(new MediaBlockedError());
    mount(<CryptNftCard assetId="102" />);
    fireEvent.click(screen.getByRole('button', { name: '🖼️ Load NFT media' }));
    await screen.findByText("🧅 NFT hidden: your Tor helper isn't reachable");
    expect(screen.queryByRole('img')).toBeNull(); expect(h.toggle).not.toHaveBeenCalled();
  });
  it('does not open wallet-list reads before explicit preview consent', () => {
    saveClickMedia(true);
    mount(<WalletAvatarPicker account="alice" busy={false} onPick={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Load wallet NFT previews' })).toBeInTheDocument();
    expect(h.wallet).not.toHaveBeenCalled();
  });
  it('keeps locally drawn avatars visible without requests', () => {
    saveClickMedia(true); render(<PixelAvatar account="alice" />);
    expect(screen.getByRole('img', { name: "alice's avatar" }).tagName).toBe('svg');
    expect(h.fetch).not.toHaveBeenCalled();
  });
});
