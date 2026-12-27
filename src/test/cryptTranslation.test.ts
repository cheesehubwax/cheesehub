import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectTranslationLanguage, translateOnDevice, TranslationDownloadRequired, TranslationUnavailable } from '@/lib/cryptTranslation';
import { loadTranslationSettings, saveTranslationSettings, translationSteps, TRANSLATION_LANGUAGES } from '@/lib/cryptTranslationSettings';
import { saveCustomEndpoint } from '@/lib/cryptNetworkPrivacy';

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('on-device translation settings and models', () => {
  it('defaults automatic translation off and retains only the language preference', () => {
    expect(loadTranslationSettings().auto).toBe(false);
    saveTranslationSettings({ target: 'de', auto: true });
    expect(loadTranslationSettings()).toEqual({ target: 'de', auto: true });
    expect(localStorage.getItem('cheesecrypt-translation-v1')).toBe('{"target":"de","auto":true}');
  });
  it('rejects damaged saves instead of enabling automatic translation', () => {
    localStorage.setItem('cheesecrypt-translation-v1', '{broken');
    expect(loadTranslationSettings().auto).toBe(false);
    localStorage.setItem('cheesecrypt-translation-v1', '{"target":"unknown","auto":"yes"}');
    expect(loadTranslationSettings().auto).toBe(false);
  });
  it('uses the verified direct model for German to English', () => {
    expect(translationSteps('de', 'en')).toEqual([{ source: 'de', target: 'en', modelId: 'Xenova/opus-mt-de-en', approximateMb: 101.1 }]);
  });
  it('translates German to French through English with two local models', () => {
    expect(translationSteps('de', 'fr').map(step => step.modelId)).toEqual(['Xenova/opus-mt-de-en', 'Xenova/opus-mt-en-fr']);
  });
  it('keeps every offered non-English language within the verified size range', () => {
    for (const language of TRANSLATION_LANGUAGES.filter(item => item.code !== 'en')) {
      const steps = translationSteps(language.code, 'en');
      expect(steps).toHaveLength(1);
      expect(steps[0].modelId).toMatch(/^Xenova\/opus-mt-[a-z]+-en$/);
      expect(steps[0].approximateMb).toBeGreaterThanOrEqual(89);
      expect(steps[0].approximateMb).toBeLessThanOrEqual(123);
      expect(translationSteps('en', language.code)).toHaveLength(1);
    }
  });
});

describe('local detection and translation boundaries', () => {
  it('detects supported German, Mandarin and Japanese text locally', async () => {
    expect((await detectTranslationLanguage('Guten Morgen, wie geht es dir heute?'))?.language).toBe('de');
    expect((await detectTranslationLanguage('你好，今天早上你好吗？'))?.language).toBe('zh');
    expect((await detectTranslationLanguage('おはようございます。今日は元気ですか？'))?.language).toBe('ja');
  });
  it('does not start a worker when source and preferred language match', async () => {
    const worker = vi.fn();
    vi.stubGlobal('Worker', worker);
    await expect(translateOnDevice({ text: '  Hello there  ', source: 'en', target: 'en' })).resolves.toMatchObject({ text: 'Hello there' });
    expect(worker).not.toHaveBeenCalled();
  });
  it('does not create a downloadable built-in translator before approval', async () => {
    const create = vi.fn();
    vi.stubGlobal('Translator', { availability: vi.fn().mockResolvedValue('downloadable'), create });
    await expect(translateOnDevice({ text: 'Guten Tag', source: 'de', target: 'en' })).rejects.toBeInstanceOf(TranslationDownloadRequired);
    expect(create).not.toHaveBeenCalled();
  });
  it('uses an available built-in translator without a network request', async () => {
    const translate = vi.fn().mockResolvedValue('Good morning');
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    vi.stubGlobal('Translator', {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({ translate, destroy: vi.fn() }),
    });
    await expect(translateOnDevice({ text: 'Guten Morgen', source: 'de', target: 'es' })).resolves.toMatchObject({ text: 'Good morning', engine: 'browser' });
    expect(translate).toHaveBeenCalledWith('Guten Morgen');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('blocks a new model download while the exclusive helper is unreachable', async () => {
    saveCustomEndpoint('http://localhost:8088', true);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    const worker = vi.fn();
    vi.stubGlobal('Worker', worker);
    await expect(translateOnDevice({ text: 'Guten Tag', source: 'de', target: 'en', allowDownload: true })).rejects.toBeInstanceOf(TranslationUnavailable);
    expect(worker).not.toHaveBeenCalled();
  });
});
