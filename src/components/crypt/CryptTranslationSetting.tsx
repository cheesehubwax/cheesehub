import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { translationBrowserCapability } from '@/lib/cryptTranslation';
import {
  languageName, saveTranslationSettings, TRANSLATION_LANGUAGES, useTranslationSettings,
  type TranslationLanguage,
} from '@/lib/cryptTranslationSettings';

export function CryptTranslationSetting() {
  const settings = useTranslationSettings();
  const capability = translationBrowserCapability();
  return <div className="space-y-3">
    <div className="space-y-1">
      <span className="text-foreground">Translate messages into</span>
      <Select value={settings.target} onValueChange={(target: TranslationLanguage) => saveTranslationSettings({ ...settings, target })}>
        <SelectTrigger aria-label="Preferred translation language" className="text-[hsl(var(--input-value-foreground))]"><SelectValue /></SelectTrigger>
        <SelectContent>{TRANSLATION_LANGUAGES.map(language => <SelectItem key={language.code} value={language.code}>{language.name}</SelectItem>)}</SelectContent>
      </Select>
    </div>
    <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-1" checked={settings.auto} onChange={event => saveTranslationSettings({ ...settings, auto: event.target.checked })} />
      <span>Auto-translate visible messages
        <span className="block text-xs">Off by default. Translates only after decryption and never approves a language download for you. The original always stays above the translation.</span>
      </span>
    </label>
    <p className="text-xs">Manual “Translate to {languageName(settings.target)}” is available on ordinary text messages. You can correct a wrong detected language. Translations are kept only in the open page and disappear when the chat locks.</p>
    <p className="text-xs">{capability.builtIn ? 'This browser offers a built-in on-device translator.' : 'No built-in translator is exposed here.'} {capability.downloadable ? 'On-demand OPUS-MT packs provide a local WebAssembly fallback for browsers including Firefox and Safari.' : 'This browser cannot run the downloadable fallback; original messages remain available.'}</p>
    <p className="text-xs">A missing pack needs your explicit approval. Downloadable directions cover English, German, Spanish, French, Italian, Dutch, Russian, Mandarin Chinese and Japanese; other approved pairs go through English locally. Each direction is about 90–123 MB and is cached for offline use. Hugging Face receives the download request, IP address and language pair, never message text. These downloads are outside the Tor helper; use a whole-device VPN if needed. Unsupported or failed translations leave the original unchanged—there is no cloud text-translation fallback. Translation may be inaccurate.</p>
  </div>;
}
