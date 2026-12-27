import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  detectTranslationLanguage, registerTranslationClient, translateOnDevice,
  TranslationDownloadRequired, TranslationUnavailable,
  type LanguageDetection, type TranslationEngine, type TranslationProgress, type TranslationResult,
} from '@/lib/cryptTranslation';
import {
  languageName, TRANSLATION_LANGUAGES, useTranslationSettings,
  type TranslationLanguage,
} from '@/lib/cryptTranslationSettings';

type Status = 'idle' | 'busy' | 'done' | 'consent' | 'same' | 'error' | 'hidden';
type SourceChoice = 'auto' | TranslationLanguage;

/** Local translation is additional text below the untouched original; no result is persisted. */
export function CryptMessageTranslation({ text }: { text: string }) {
  const settings = useTranslationSettings();
  const target = settings.target;
  const root = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const [inView, setInView] = useState(!settings.auto);
  const [status, setStatus] = useState<Status>('idle');
  const [sourceChoice, setSourceChoice] = useState<SourceChoice>('auto');
  const [detection, setDetection] = useState<LanguageDetection | null>(null);
  const [required, setRequired] = useState<TranslationDownloadRequired | null>(null);
  const [review, setReview] = useState(false);
  const [result, setResult] = useState<TranslationResult | null>(null);
  const [progress, setProgress] = useState<TranslationProgress | null>(null);
  const [error, setError] = useState('');

  useEffect(() => registerTranslationClient(), []);
  useEffect(() => {
    const element = root.current;
    if (!element || typeof IntersectionObserver === 'undefined') { setInView(true); return; }
    const observer = new IntersectionObserver(entries => setInView(entries.some(entry => entry.isIntersecting)), { rootMargin: '100px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    generation.current += 1;
    setStatus('idle'); setResult(null); setRequired(null); setReview(false); setError(''); setProgress(null); setDetection(null);
  }, [text, target]);
  useEffect(() => () => { generation.current += 1; }, []);

  const start = useCallback(async (manual: boolean, allowDownload = false, override?: SourceChoice, approvedEngine?: TranslationEngine) => {
    const run = ++generation.current;
    const choice = override ?? sourceChoice;
    setStatus('busy'); setError(''); setRequired(null); setResult(null); setProgress(null);
    try {
      let detected: LanguageDetection | null = null;
      let source: TranslationLanguage;
      if (choice === 'auto') {
        detected = await detectTranslationLanguage(text);
        if (run !== generation.current) return;
        setDetection(detected);
        if (!detected) {
          setStatus('error');
          setError('Could not detect the original language. Choose it below, then try again.');
          return;
        }
        source = detected.language;
      } else {
        source = choice;
        setDetection(null);
      }
      if (source === target) {
        setStatus('same');
        return;
      }
      const translated = await translateOnDevice({
        text, source, target, allowDownload, approvedEngine,
        onProgress: update => { if (run === generation.current) setProgress(update); },
      });
      if (run !== generation.current) return;
      setResult(translated);
      setStatus('done');
    } catch (cause) {
      if (run !== generation.current) return;
      if (cause instanceof TranslationDownloadRequired) {
        setRequired(cause);
        setReview(manual);
        setStatus('consent');
      } else {
        setError(cause instanceof TranslationUnavailable ? cause.message : 'Translation failed on this device. The original is unchanged.');
        setStatus('error');
      }
    }
  }, [text, target, sourceChoice]);

  useEffect(() => {
    if (settings.auto && inView && status === 'idle') void start(false);
  }, [settings.auto, inView, status, start]);

  const sourceSelector = <div className="mt-1 flex flex-wrap items-center gap-1.5">
    <Select value={sourceChoice} onValueChange={(value: SourceChoice) => {
      setSourceChoice(value);
      setDetection(null);
      void start(true, false, value);
    }}>
      <SelectTrigger className="h-7 w-auto min-w-36 max-w-full gap-2 px-2 text-[10px]" aria-label="Original language">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="auto">Detect automatically{detection ? ` (${languageName(detection.language)})` : ''}</SelectItem>
        {TRANSLATION_LANGUAGES.map(language => <SelectItem key={language.code} value={language.code}>{language.name}</SelectItem>)}
      </SelectContent>
    </Select>
    {detection && !detection.confident && <span className="text-[10px] text-muted-foreground">Language is a guess; correct it if needed.</span>}
  </div>;

  return <div ref={root} className="mt-1.5 max-w-full text-xs" aria-live="polite">
    {(status === 'idle' || status === 'hidden') && <button type="button" className="font-medium text-cheese underline underline-offset-2" onClick={() => void start(true)}>
      🌐 Translate to {languageName(target)}
    </button>}
    {status === 'busy' && <p className="text-muted-foreground" role="status">
      {progress?.status === 'downloading'
        ? `Downloading language ${progress.stepCount > 1 ? `pack ${progress.stepIndex + 1} of ${progress.stepCount}` : 'pack'}… ${typeof progress.progress === 'number' ? `${Math.round(progress.progress * 100)}%` : ''}`
        : progress?.status === 'loading' ? 'Opening the on-device language pack…' : 'Translating on this device…'}
    </p>}
    {status === 'consent' && required && <div className="rounded border border-border bg-background/60 p-2">
      {!review ? <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setReview(true)}>Review language download</Button> : <>
        <p className="font-medium text-foreground">Download to translate on this device?</p>
        {required.engine === 'bundle' ? <>
          <p className="mt-1">Download {required.steps.length > 1 ? `${required.steps.length} packs, up to ` : ''}about {Math.ceil(required.approximateMb)} MB from Hugging Face. {required.steps.length > 1 ? 'This pair translates through English locally.' : ''} The files are cached for offline use.</p>
          <p className="mt-1 text-[11px]">Hugging Face receives your IP address and the requested language pair, never the message. This download is not covered by the Tor helper; a whole-device VPN can cover its network path. An unreachable exclusive helper blocks the download.</p>
        </> : <p className="mt-1">Your browser may download its own language pack. The message stays on this device; the browser provider receives the pack request.</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="button" size="sm" className="h-7 text-xs" onClick={() => void start(true, true, undefined, required.engine)}>Download &amp; translate</Button>
          <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { setStatus('hidden'); setRequired(null); }}>Not now</Button>
        </div>
      </>}
      {sourceSelector}
    </div>}
    {status === 'done' && result && <div className="rounded border-l-2 border-cheese bg-background/60 px-2 py-1.5">
      <p className="text-[10px] font-medium text-cheese">Translated on this device from {languageName(result.source)} to {languageName(result.target)} · may be inaccurate</p>
      <p className="mt-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{result.text}</p>
      <p className="mt-1 text-[10px] text-muted-foreground">Check the original above; do not rely on a translation alone for money or safety.</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <button type="button" className="text-[10px] text-muted-foreground underline underline-offset-2" onClick={() => { generation.current += 1; setStatus('hidden'); }}>Hide translation</button>
      </div>
      {sourceSelector}
    </div>}
    {status === 'same' && !settings.auto && <div>
      <p className="text-muted-foreground">This already looks like {languageName(target)}. Choose the original language if that is wrong.</p>
      {sourceSelector}
    </div>}
    {status === 'error' && <div>
      <p className="text-muted-foreground">{error} The original remains above.</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="ghost" className="h-6 px-1 text-[10px]" onClick={() => void start(true)}>Try again</Button>
      </div>
      {sourceSelector}
    </div>}
  </div>;
}
