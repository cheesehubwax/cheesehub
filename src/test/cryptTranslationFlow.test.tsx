import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatMessageItem } from '@/components/crypt/ChatMessageItem';
import { CryptMessageTranslation } from '@/components/crypt/CryptMessageTranslation';
import { CryptTranslationSetting } from '@/components/crypt/CryptTranslationSetting';
import { detectTranslationLanguage, registerTranslationClient, translateOnDevice, TranslationDownloadRequired } from '@/lib/cryptTranslation';
import { loadTranslationSettings, saveTranslationSettings, translationSteps } from '@/lib/cryptTranslationSettings';

vi.mock('@/lib/cryptTranslation', async () => {
  const actual = await vi.importActual<typeof import('@/lib/cryptTranslation')>('@/lib/cryptTranslation');
  return {
    ...actual,
    detectTranslationLanguage: vi.fn(),
    translateOnDevice: vi.fn(),
    registerTranslationClient: vi.fn(),
    translationBrowserCapability: vi.fn(() => ({ builtIn: false, downloadable: true })),
  };
});
vi.mock('@/components/crypt/CryptTrustBadge', () => ({ CryptTrustBadge: () => null }));
const detectMock = vi.mocked(detectTranslationLanguage);
const translateMock = vi.mocked(translateOnDevice);
const registerMock = vi.mocked(registerTranslationClient);

beforeEach(() => {
  detectMock.mockResolvedValue({ language: 'de', confidence: 0.99, confident: true });
  translateMock.mockResolvedValue({ text: 'Good morning, how are you?', source: 'de', target: 'en', engine: 'bundle' });
  registerMock.mockReturnValue(vi.fn());
});
afterEach(() => { cleanup(); localStorage.clear(); vi.clearAllMocks(); });

function message() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><ul><ChatMessageItem
    m={{ key: 'local-message', txId: 'test', time: 1, from: 'bob', to: 'alice', text: 'Guten Morgen, wie geht es dir?', parts: 1, missing: 0, group: null }}
    account="alice" avatars={{}} contacts={{ bob: 'key' }} active="bob" activeGroup={null} nameFor={account => account}
    openedAt={{ current: 0 }} onReply={vi.fn()} onOpenQuote={vi.fn()} highlighted={false}
  /></ul></QueryClientProvider>);
}

describe('message translation', () => {
  it('keeps the original visible and does nothing before a manual click', async () => {
    message();
    expect(screen.getByText('Guten Morgen, wie geht es dir?')).toBeInTheDocument();
    expect(translateMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Translate to English/ }));
    await screen.findByText('Good morning, how are you?');
    expect(screen.getByText('Guten Morgen, wie geht es dir?')).toBeInTheDocument();
    expect(screen.getByText(/Translated on this device from German to English/)).toBeInTheDocument();
    expect(screen.getByText(/do not rely on a translation alone for money or safety/)).toBeInTheDocument();
  });
  it('auto-translates without approving a download', async () => {
    saveTranslationSettings({ target: 'en', auto: true });
    render(<CryptMessageTranslation text="Guten Morgen" />);
    await screen.findByText('Good morning, how are you?');
    expect(translateMock).toHaveBeenCalledWith(expect.objectContaining({ allowDownload: false }));
  });
  it('requires a second explicit approval before an automatic fallback download', async () => {
    saveTranslationSettings({ target: 'en', auto: true });
    translateMock.mockRejectedValueOnce(new TranslationDownloadRequired('bundle', translationSteps('de', 'en')))
      .mockResolvedValueOnce({ text: 'Good morning', source: 'de', target: 'en', engine: 'bundle' });
    render(<CryptMessageTranslation text="Guten Morgen" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review language download' }));
    expect(screen.getByText(/Hugging Face receives your IP address/)).toBeInTheDocument();
    expect(translateMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Download & translate' }));
    await screen.findByText('Good morning');
    expect(translateMock).toHaveBeenCalledTimes(2);
    expect(translateMock).toHaveBeenLastCalledWith(expect.objectContaining({ allowDownload: true, approvedEngine: 'bundle' }));
  });
  it('does not restart automatic translation after declining a download', async () => {
    saveTranslationSettings({ target: 'en', auto: true });
    translateMock.mockRejectedValue(new TranslationDownloadRequired('bundle', translationSteps('de', 'en')));
    render(<CryptMessageTranslation text="Guten Morgen" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Review language download' }));
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await screen.findByRole('button', { name: /Translate to English/ });
    expect(translateMock).toHaveBeenCalledTimes(1);
  });
  it('offers a local two-pack explanation for non-English pairs', async () => {
    saveTranslationSettings({ target: 'fr', auto: false });
    translateMock.mockRejectedValueOnce(new TranslationDownloadRequired('bundle', translationSteps('de', 'fr')));
    render(<CryptMessageTranslation text="Guten Morgen" />);
    fireEvent.click(screen.getByRole('button', { name: /Translate to French/ }));
    expect(await screen.findByText(/This pair translates through English locally/)).toBeInTheDocument();
    expect(screen.getByText(/2 packs, up to/)).toBeInTheDocument();
  });
  it('releases its translation session when the message unmounts', () => {
    const release = vi.fn();
    registerMock.mockReturnValue(release);
    const view = render(<CryptMessageTranslation text="Guten Morgen" />);
    view.unmount();
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe('translation preferences', () => {
  it('saves automatic translation only when the reader switches it on', () => {
    render(<CryptTranslationSetting />);
    const checkbox = screen.getByRole('checkbox', { name: /Auto-translate visible messages/ });
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    expect(loadTranslationSettings().auto).toBe(true);
    expect(screen.getByText(/no cloud text-translation fallback/i)).toBeInTheDocument();
  });
});
