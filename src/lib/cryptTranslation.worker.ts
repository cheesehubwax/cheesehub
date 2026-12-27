/// <reference lib="webworker" />
import { env, LogLevel, pipeline, type TranslationPipeline } from '@huggingface/transformers';
import wasmAsyncifyUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import wasmAsyncifyModuleUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import wasmModuleUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import type { TranslationStep } from './cryptTranslationSettings';

type RunMessage = { id: number; text: string; steps: TranslationStep[]; allowDownload: boolean };
type ProgressStatus = 'downloading' | 'loading' | 'translating';

const scope = self as unknown as DedicatedWorkerGlobalScope;
env.remoteHost = 'https://huggingface.co';
env.allowRemoteModels = false;
// Transformers requires this flag even for cache-only reads in a browser.
// No model files are served by the app: avoid SPA HTML being mistaken for them.
env.allowLocalModels = true;
const modelPath = '/cheesecrypt-local-models/';
env.localModelPath = modelPath;
const networkFetch = scope.fetch.bind(scope);
scope.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input), scope.location.href);
  if (url.origin === scope.location.origin && url.pathname.startsWith(modelPath)) {
    return Promise.resolve(new Response(null, { status: 404 }));
  }
  return networkFetch(input, init);
}) as typeof fetch;
env.useBrowserCache = true;
env.useWasmCache = true;
env.logLevel = LogLevel.ERROR;
const defaultWasmPaths = env.backends.onnx.wasm?.wasmPaths;
const defaultModulePath = typeof defaultWasmPaths === 'object' && defaultWasmPaths !== null && 'mjs' in defaultWasmPaths ? String(defaultWasmPaths.mjs) : '';
const useAsyncify = !defaultModulePath || defaultModulePath.includes('.asyncify.');
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.proxy = false;
  env.backends.onnx.wasm.wasmPaths = !useAsyncify
    ? { wasm: wasmUrl, mjs: wasmModuleUrl }
    : { wasm: wasmAsyncifyUrl, mjs: wasmAsyncifyModuleUrl };
}

let translator: TranslationPipeline | null = null;
let activeModel = '';
let queue: Promise<void> = Promise.resolve();

function post(id: number, type: string, extra: Record<string, unknown> = {}) {
  scope.postMessage({ id, type, ...extra });
}
function progress(id: number, stepIndex: number, status: ProgressStatus, value?: number) {
  post(id, 'progress', { stepIndex, status, progress: value });
}
async function translatorFor(id: number, step: TranslationStep, stepIndex: number, allowDownload: boolean) {
  env.allowRemoteModels = allowDownload;
  if (translator && activeModel === step.modelId) return translator;
  if (translator) {
    try { await translator.dispose(); } catch { /* release best effort */ }
    translator = null;
    activeModel = '';
  }
  progress(id, stepIndex, 'loading');
  try {
    translator = await pipeline('translation', step.modelId, {
      device: 'wasm',
      dtype: 'q8',
      local_files_only: !allowDownload,
      ...(allowDownload ? {
        progress_callback: (update: { status?: string; progress?: number }) => {
          if (update.status === 'progress' && typeof update.progress === 'number') {
            progress(id, stepIndex, 'downloading', Math.max(0, Math.min(1, update.progress / 100)));
          }
        },
      } : {}),
    });
    activeModel = step.modelId;
    post(id, 'step-ready', { step });
    return translator;
  } catch {
    if (!allowDownload) post(id, 'error', { code: 'download-required' });
    else post(id, 'error', { code: 'unavailable' });
    return null;
  }
}
async function run(message: RunMessage) {
  let text = message.text;
  for (let index = 0; index < message.steps.length; index += 1) {
    const step = message.steps[index];
    const current = await translatorFor(message.id, step, index, message.allowDownload);
    if (!current) return;
    progress(message.id, index, 'translating');
    try {
      const result = await current(text, { max_new_tokens: 512 });
      const translated = result[0]?.translation_text;
      if (typeof translated !== 'string' || !translated.trim()) {
        post(message.id, 'error', { code: 'unavailable' });
        return;
      }
      text = translated;
    } catch {
      post(message.id, 'error', { code: 'unavailable' });
      return;
    }
  }
  post(message.id, 'result', { text });
}

scope.onmessage = (event: MessageEvent<RunMessage>) => {
  const message = event.data;
  if (!message || typeof message.id !== 'number' || typeof message.text !== 'string' || !Array.isArray(message.steps)) return;
  queue = queue.then(() => run(message)).catch(() => post(message.id, 'error', { code: 'unavailable' }));
};
