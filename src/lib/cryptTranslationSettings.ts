import { useSyncExternalStore } from 'react';
import { cryptStorage } from './cryptStorage';

export const TRANSLATION_SETTINGS_KEY = 'cheesecrypt-translation-v1';
const EVENT = 'cheesecrypt-translation-change';

export const TRANSLATION_LANGUAGES = [
  { code: 'en', name: 'English', franc: 'eng' },
  { code: 'de', name: 'German', franc: 'deu' },
  { code: 'es', name: 'Spanish', franc: 'spa' },
  { code: 'fr', name: 'French', franc: 'fra' },
  { code: 'it', name: 'Italian', franc: 'ita' },
  { code: 'nl', name: 'Dutch', franc: 'nld' },
  { code: 'ru', name: 'Russian', franc: 'rus' },
  { code: 'zh', name: 'Chinese (Mandarin)', franc: 'cmn' },
  { code: 'ja', name: 'Japanese', franc: 'jpn' },
] as const;
export type TranslationLanguage = typeof TRANSLATION_LANGUAGES[number]['code'];
export type TranslationSettings = { target: TranslationLanguage; auto: boolean };
export type TranslationStep = { source: TranslationLanguage; target: TranslationLanguage; modelId: string; approximateMb: number };

const MODEL_MB: Record<Exclude<TranslationLanguage, 'en'>, number> = {
  de: 101.1, es: 107.9, fr: 102.5, it: 122.9, nl: 109.9, ru: 105.4, zh: 107.9, ja: 89.5,
};
export const isTranslationLanguage = (value: unknown): value is TranslationLanguage =>
  typeof value === 'string' && TRANSLATION_LANGUAGES.some(language => language.code === value);
export const translationLanguage = (code: TranslationLanguage) => TRANSLATION_LANGUAGES.find(language => language.code === code)!;
export const languageName = (code: TranslationLanguage) => translationLanguage(code).name;

function browserLanguage(): TranslationLanguage {
  if (typeof navigator === 'undefined') return 'en';
  const short = navigator.language.toLowerCase().split('-')[0];
  return isTranslationLanguage(short) ? short : 'en';
}
function normalize(value: unknown): TranslationSettings {
  const candidate = typeof value === 'object' && value !== null ? value as Partial<TranslationSettings> : {};
  return { target: isTranslationLanguage(candidate.target) ? candidate.target : browserLanguage(), auto: candidate.auto === true };
}

let lastRaw: string | null | undefined;
let snapshot: TranslationSettings;
export function loadTranslationSettings(): TranslationSettings {
  const raw = cryptStorage.getItem(TRANSLATION_SETTINGS_KEY);
  if (raw === lastRaw && snapshot) return snapshot;
  lastRaw = raw;
  if (!raw) snapshot = { target: browserLanguage(), auto: false };
  else {
    try { snapshot = normalize(JSON.parse(raw)); }
    catch { snapshot = { target: browserLanguage(), auto: false }; }
  }
  return snapshot;
}
export function saveTranslationSettings(next: TranslationSettings): TranslationSettings {
  const normalized = normalize(next);
  cryptStorage.setItem(TRANSLATION_SETTINGS_KEY, JSON.stringify(normalized));
  loadTranslationSettings();
  window.dispatchEvent(new Event(EVENT));
  return normalized;
}
function subscribe(listener: () => void) {
  const changed = () => { lastRaw = undefined; listener(); };
  window.addEventListener(EVENT, changed);
  window.addEventListener('storage', changed);
  return () => {
    window.removeEventListener(EVENT, changed);
    window.removeEventListener('storage', changed);
  };
}
export const useTranslationSettings = () => useSyncExternalStore(subscribe, loadTranslationSettings, () => ({ target: 'en' as const, auto: false }));

/** Every downloadable direction is a verified English↔language OPUS-MT model. Other pairs translate through English locally. */
export function translationSteps(source: TranslationLanguage, target: TranslationLanguage): TranslationStep[] {
  if (source === target) return [];
  const direct = (from: TranslationLanguage, to: TranslationLanguage): TranslationStep => {
    const other = from === 'en' ? to : from;
    if (other === 'en') throw new Error('Invalid translation direction');
    const modelCode = other === 'ja' ? 'jap' : other;
    const direction = from === 'en' ? `en-${modelCode}` : `${modelCode}-en`;
    return { source: from, target: to, modelId: `Xenova/opus-mt-${direction}`, approximateMb: MODEL_MB[other] };
  };
  if (source === 'en' || target === 'en') return [direct(source, target)];
  return [direct(source, 'en'), direct('en', target)];
}
