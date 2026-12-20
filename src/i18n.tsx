import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { english } from './messages.en';
import { Language, isRtlLanguage, normalizeLanguage } from './languages';

export type { Language } from './languages';
type Locale = {
  language: Language;
  setLanguage: (language: Language) => void;
  hydrateLanguage: (language: unknown) => void;
  saveError: boolean;
};

const languageKey = 'luminamc-language';

function savedLanguage(): Language {
  try {
    // Electron session data can be per-process; the desktop preference comes
    // from the persistent launcher settings, not Chromium storage.
    if (window.luminaAPI?.saveSettings) return 'fr';
    return normalizeLanguage(window.localStorage.getItem(languageKey));
  } catch {
    return 'fr';
  }
}

const englishDictionary = new Map(Object.entries(english));
let activeDictionary = englishDictionary;
async function loadDictionary(code: Language): Promise<Map<string, string>> {
  if (code === 'fr' || code === 'en') return englishDictionary;
  const pack = await import(`./locales/${code}.json`);
  return new Map(Object.entries(pack.default));
}
let currentLanguage = savedLanguage();
const LocaleContext = createContext<Locale>({ language: currentLanguage, setLanguage: () => {}, hydrateLanguage: () => {}, saveError: false });

export function useLocale() {
  return useContext(LocaleContext);
}

export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const [language, updateLanguage] = useState<Language>(savedLanguage);
  const [ready, setReady] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const changeCounter = useRef(0);

  const switchLanguage = async (next: Language, attempt: number) => {
    try {
      const messages = await loadDictionary(next);
      if (attempt !== changeCounter.current) return false;
      activeDictionary = messages;
      currentLanguage = next;
      updateLanguage(next);
      setSaveError(false);
      return true;
    } catch {
      if (attempt === changeCounter.current) setSaveError(true);
      return false;
    }
  };

  const hydrateLanguage = (value: unknown) => {
    const next = normalizeLanguage(value);
    if (window.luminaAPI?.saveSettings && changeCounter.current === 0 && currentLanguage !== next) {
      void switchLanguage(next, 0);
    }
  };

  const setLanguage = async (value: Language) => {
    const next = normalizeLanguage(value);
    const attempt = ++changeCounter.current;
    // Persist immediately, even if the user closes while the language pack loads.
    const loading = switchLanguage(next, attempt);
    try {
      if (window.luminaAPI?.saveSettings) await window.luminaAPI.saveSettings({ language: next });
      else window.localStorage.setItem(languageKey, next);
    } catch {
      await loading;
      if (attempt === changeCounter.current) setSaveError(true);
    }
  };

  useEffect(() => {
    let active = true;
    const apply = async (value: unknown) => {
      if (!active) return;
      active = false;
      if (!await switchLanguage(normalizeLanguage(value), 0)) {
        currentLanguage = 'fr';
        updateLanguage('fr');
      }
      setReady(true);
    };
    const getLanguage = window.luminaAPI?.getLanguage;
    void Promise.resolve(getLanguage ? getLanguage() : savedLanguage()).then(apply, () => apply('fr'));
    const fallback = window.setTimeout(() => void apply('fr'), 1500);
    return () => { active = false; window.clearTimeout(fallback); };
  }, []);

  useEffect(() => {
    if (!ready) return;
    document.documentElement.lang = language;
    document.documentElement.dir = isRtlLanguage(language) ? 'rtl' : 'ltr';
    document.title = 'LuminaMC — ' + tr('Lanceur Minecraft');
    void Promise.resolve(window.luminaAPI?.setLanguage?.(language)).catch(() => undefined);
  }, [language, ready]);

  // New element identities cause existing screens to render without losing state.
  // Context consumers re-render even through memoized parents.
  const content = ready ? (React.isValidElement(children) ? React.cloneElement(children) : children) : null;
  return <LocaleContext.Provider value={{ language, setLanguage, hydrateLanguage, saveError }}>{content}</LocaleContext.Provider>;
}

const substitute = (pattern: string, values: readonly unknown[]) =>
  pattern.replace(/\{(\d+)\}/g, (_match, i: string) => String(values[Number(i)] ?? ''));

export function tr(source: string, ...values: unknown[]): string {
  const text = currentLanguage === 'fr' ? source : activeDictionary.get(source) ?? englishDictionary.get(source) ?? source;
  return values.length ? substitute(text, values) : text;
}

const regexEscape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const messageTemplates = [...englishDictionary.keys()].flatMap((key) => {
  const pieces = key.split(/\{(\d+)\}/g);
  if (pieces.length === 1) return [];
  const args = pieces.filter((_piece, i) => i % 2).map(Number);
  const pattern = pieces.map((piece, i) => i % 2 ? '([\\s\\S]+?)' : regexEscape(piece)).join('');
  return [{ key, args, matcher: new RegExp('^' + pattern + '$', 'u') }];
});

// Only known launcher messages are translated. Unknown diagnostics and all
// interpolated user names/paths remain verbatim. Never apply this to raw logs.
export function localizeAppMessage(message: string): string {
  const cleaned = message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
  const value = cleaned.trim();
  if (currentLanguage === 'fr') return value;
  const exact = activeDictionary.get(value) ?? englishDictionary.get(value);
  if (exact !== undefined) return exact;
  for (const template of messageTemplates) {
    const match = template.matcher.exec(value);
    if (!match) continue;
    const values: string[] = [];
    template.args.forEach((arg, i) => { values[arg] = match[i + 1]; });
    return tr(template.key, ...values);
  }
  return value;
}
