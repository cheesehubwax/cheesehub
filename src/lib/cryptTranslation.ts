import { francAll } from 'franc-min';
import { checkHistoryEndpoint, loadCustomEndpoint, loadCustomOnly } from './cryptNetworkPrivacy';
import { cryptStorage } from './cryptStorage';
import {
  isTranslationLanguage, translationLanguage, translationSteps,
  type TranslationLanguage, type TranslationStep,
} from './cryptTranslationSettings';

export const MAX_TRANSLATION_CHARS = 12_000;
export const TRANSLATION_MODEL_HOST = 'https://huggingface.co';
export type TranslationEngine = 'browser' | 'bundle';
export type TranslationProgress = { engine: TranslationEngine; status: 'checking' | 'downloading' | 'loading' | 'translating'; progress?: number; stepIndex: number; stepCount: number };
export type TranslationResult = { text: string; source: TranslationLanguage; target: TranslationLanguage; engine: TranslationEngine };
export type LanguageDetection = { language: TranslationLanguage; confidence: number; confident: boolean };

export class TranslationDownloadRequired extends Error {
  constructor(public engine: TranslationEngine, public steps: TranslationStep[]) {
    super('A language pack needs explicit download approval');
    this.name = 'TranslationDownloadRequired';
  }
  get approximateMb() { return this.steps.reduce((sum, step) => sum + step.approximateMb, 0); }
}
export class TranslationUnavailable extends Error {
  constructor(message = 'On-device translation is unavailable for this message or language pair.') {
    super(message);
    this.name = 'TranslationUnavailable';
  }
}

export async function detectTranslationLanguage(text: string): Promise<LanguageDetection | null> {
  const sample = text.trim().slice(0, MAX_TRANSLATION_CHARS);
  if (!/[\p{L}]/u.test(sample)) return null;
  const ranked = francAll(sample, { minLength: 3 });
  const [code, confidence] = ranked[0] ?? ['und', 0];
  const language = (['en', 'de', 'es', 'fr', 'it', 'nl', 'ru', 'zh', 'ja'] as TranslationLanguage[])
    .find(item => translationLanguage(item).franc === code);
  if (!language) return null;
  return { language, confidence, confident: confidence >= 0.55 };
}

type BrowserTranslator = { translate: (text: string) => Promise<string>; destroy?: () => void };
type BrowserTranslatorConstructor = {
  availability: (options: { sourceLanguage: string; targetLanguage: string }) => Promise<'available' | 'downloadable' | 'downloading' | 'unavailable'>;
  create: (options: {
    sourceLanguage: string; targetLanguage: string;
    monitor?: (monitor: { addEventListener: (name: 'downloadprogress', listener: (event: { loaded: number }) => void) => void }) => void;
  }) => Promise<BrowserTranslator>;
};
const browserApi = () => (globalThis as unknown as { Translator?: BrowserTranslatorConstructor }).Translator;
const browserSessions = new Map<string, Promise<BrowserTranslator>>();
const READY_KEY = 'cheesecrypt-translation-ready-v1';
const readyPairs = (): string[] => {
  try {
    const parsed = JSON.parse(cryptStorage.getItem(READY_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(item => typeof item === 'string').slice(0, 100) : [];
  } catch { return []; }
};
const pairKey = (engine: TranslationEngine, source: string, target: string) => `${engine}:${source}:${target}`;
function markReady(engine: TranslationEngine, source: string, target: string) {
  const key = pairKey(engine, source, target);
  cryptStorage.setItem(READY_KEY, JSON.stringify([...new Set([key, ...readyPairs()])].slice(0, 100)));
}

async function checkDownloadPath() {
  if (!loadCustomOnly()) return;
  const endpoint = loadCustomEndpoint();
  const reachable = endpoint ? await checkHistoryEndpoint(endpoint) : { ok: false };
  if (!reachable.ok) throw new TranslationUnavailable('Your private server is unreachable, so the language download is blocked. Reconnect it or use the already downloaded pack offline.');
}

async function translateWithBrowser(
  text: string, source: TranslationLanguage, target: TranslationLanguage, allowDownload: boolean,
  onProgress?: (progress: TranslationProgress) => void,
): Promise<string | null> {
  const api = browserApi();
  if (!api) return null;
  let availability: string;
  try { availability = await api.availability({ sourceLanguage: source, targetLanguage: target }); }
  catch { return null; }
  if (availability === 'unavailable') return null;
  const key = pairKey('browser', source, target);
  if (!allowDownload && availability !== 'available') {
    throw new TranslationDownloadRequired('browser', translationSteps(source, target));
  }
  if (allowDownload && availability !== 'available') await checkDownloadPath();
  onProgress?.({ engine: 'browser', status: availability === 'available' ? 'loading' : 'downloading', stepIndex: 0, stepCount: 1 });
  let session = browserSessions.get(key);
  if (!session) {
    session = api.create({
      sourceLanguage: source, targetLanguage: target,
      monitor: monitor => monitor.addEventListener('downloadprogress', event => {
        onProgress?.({ engine: 'browser', status: 'downloading', progress: event.loaded, stepIndex: 0, stepCount: 1 });
      }),
    });
    browserSessions.set(key, session);
    session.catch(() => browserSessions.delete(key));
  }
  let translator: BrowserTranslator;
  try { translator = await session; }
  catch (error) {
    if (!allowDownload && typeof error === 'object' && error !== null && 'name' in error && error.name === 'NotAllowedError') {
      throw new TranslationDownloadRequired('browser', translationSteps(source, target));
    }
    return null;
  }
  onProgress?.({ engine: 'browser', status: 'translating', stepIndex: 0, stepCount: 1 });
  try {
    const translated = await translator.translate(text);
    if (!translated.trim()) return null;
    markReady('browser', source, target);
    return translated;
  } catch { throw new TranslationUnavailable(); }
}

type Pending = {
  resolve: (text: string) => void;
  reject: (error: Error) => void;
  steps: TranslationStep[];
  onProgress?: (progress: TranslationProgress) => void;
};
let worker: Worker | null = null;
let workerSequence = 0;
const pending = new Map<number, Pending>();
let clients = 0;

function rejectPending() {
  for (const request of pending.values()) request.reject(new TranslationUnavailable('Translation stopped when the chat closed.'));
  pending.clear();
}
function ensureWorker(): Worker {
  if (worker) return worker;
  if (typeof Worker === 'undefined') throw new TranslationUnavailable('This browser cannot run the downloadable translator.');
  worker = new Worker(new URL('./cryptTranslation.worker.ts', import.meta.url), { type: 'module', name: 'cheesecrypt-on-device-translation' });
  worker.onmessage = event => {
    const data = event.data;
    const request = pending.get(data?.id);
    if (!request) return;
    if (data.type === 'progress') {
      request.onProgress?.({ engine: 'bundle', status: data.status, progress: data.progress, stepIndex: data.stepIndex, stepCount: request.steps.length });
    } else if (data.type === 'step-ready' && isTranslationLanguage(data.step?.source) && isTranslationLanguage(data.step?.target)) {
      markReady('bundle', data.step.source, data.step.target);
    } else if (data.type === 'result' && typeof data.text === 'string') {
      pending.delete(data.id);
      request.resolve(data.text);
    } else if (data.type === 'error') {
      pending.delete(data.id);
      request.reject(data.code === 'download-required'
        ? new TranslationDownloadRequired('bundle', request.steps)
        : new TranslationUnavailable());
    }
  };
  worker.onerror = () => {
    rejectPending();
    worker?.terminate();
    worker = null;
  };
  return worker;
}
async function translateWithBundle(
  text: string, steps: TranslationStep[], allowDownload: boolean,
  onProgress?: (progress: TranslationProgress) => void,
): Promise<string> {
  if (allowDownload) await checkDownloadPath();
  onProgress?.({ engine: 'bundle', status: 'checking', stepIndex: 0, stepCount: steps.length });
  const id = ++workerSequence;
  return new Promise<string>((resolve, reject) => {
    pending.set(id, { resolve, reject, steps, onProgress });
    try { ensureWorker().postMessage({ id, text, steps, allowDownload }); }
    catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new TranslationUnavailable());
    }
  });
}

/** Translate only in this browser/worker. Never send plaintext to a translation service. */
export async function translateOnDevice({ text, source, target, allowDownload = false, approvedEngine, onProgress }: {
  text: string; source: TranslationLanguage; target: TranslationLanguage; allowDownload?: boolean; approvedEngine?: TranslationEngine;
  onProgress?: (progress: TranslationProgress) => void;
}): Promise<TranslationResult> {
  const clean = text.trim();
  if (!clean || clean.length > MAX_TRANSLATION_CHARS) throw new TranslationUnavailable('This message is empty or too long for the on-device translator.');
  if (source === target) return { text: clean, source, target, engine: 'browser' };
  const steps = translationSteps(source, target);
  const builtIn = await translateWithBrowser(clean, source, target, allowDownload && approvedEngine !== 'bundle', onProgress);
  if (builtIn !== null) return { text: builtIn, source, target, engine: 'browser' };
  const translated = await translateWithBundle(clean, steps, allowDownload && approvedEngine !== 'browser', onProgress);
  return { text: translated, source, target, engine: 'bundle' };
}

/** The last open message row releases all in-memory sessions and terminates the worker on lock/chat teardown. */
export function registerTranslationClient(): () => void {
  clients += 1;
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    clients = Math.max(0, clients - 1);
    if (clients) return;
    rejectPending();
    worker?.terminate();
    worker = null;
    for (const session of browserSessions.values()) void session.then(item => item.destroy?.()).catch(() => {});
    browserSessions.clear();
  };
}

export function translationBrowserCapability(): { builtIn: boolean; downloadable: boolean } {
  return { builtIn: !!browserApi(), downloadable: typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined' };
}
