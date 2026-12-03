import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { english } from './messages.en';

export type Language = 'fr' | 'en';
type Locale = {
  language: Language;
  setLanguage: (language: Language) => void;
  hydrateLanguage: (language: unknown) => void;
  saveError: boolean;
};

const languageKey = 'luminamc-language';
const normalizeLanguage = (value: string | null): Language => value === 'en' ? 'en' : 'fr';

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

const dictionaries = { fr: new Map<string, string>(), en: new Map(Object.entries(english)) };
let currentLanguage = savedLanguage();
const LocaleContext = createContext<Locale>({ language: currentLanguage, setLanguage: () => {}, hydrateLanguage: () => {}, saveError: false });

export function useLocale() {
  return useContext(LocaleContext);
}

export function LocaleProvider({ children }: { children: React.ReactNode }) {
  const [language, updateLanguage] = useState<Language>(savedLanguage);
  const [ready, setReady] = useState(() => !window.luminaAPI?.getLanguage);
  const [saveError, setSaveError] = useState(false);
  const changeCounter = useRef(0);

  const update = (value: Language) => {
    currentLanguage = value;
    updateLanguage(value);
  };

  const hydrateLanguage = (value: unknown) => {
    if (window.luminaAPI?.saveSettings && changeCounter.current === 0) {
      update(value === 'en' ? 'en' : 'fr');
    }
  };

  const setLanguage = (value: Language) => {
    const next = normalizeLanguage(value);
    const attempt = ++changeCounter.current;
    update(next);
    setSaveError(false);
    if (window.luminaAPI?.saveSettings) {
      void window.luminaAPI.saveSettings({ language: next }).catch(() => {
        if (attempt === changeCounter.current) setSaveError(true);
      });
      return;
    }
    try {
      window.localStorage.setItem(languageKey, next);
    } catch {
      setSaveError(true);
    }
  };

  useEffect(() => {
    const getLanguage = window.luminaAPI?.getLanguage;
    if (!getLanguage) return;
    let active = true;
    const apply = (value: unknown) => {
      if (!active) return;
      active = false;
      const next = value === 'en' ? 'en' : 'fr';
      document.documentElement.lang = next;
      currentLanguage = next;
      updateLanguage(next);
      setReady(true);
    };
    void Promise.resolve(getLanguage()).then(apply, () => apply('fr'));
    const fallback = window.setTimeout(() => apply('fr'), 1500);
    return () => { active = false; window.clearTimeout(fallback); };
  }, []);

  useEffect(() => {
    if (!ready) return;
    document.documentElement.lang = language;
    document.title = language === 'en' ? 'LuminaMC — Minecraft Launcher' : 'LuminaMC — Lanceur Minecraft';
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
  const text = dictionaries[currentLanguage].get(source) ?? source;
  return values.length ? substitute(text, values) : text;
}

const regexEscape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const messageTemplates = [...dictionaries.en.keys()].flatMap((key) => {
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
  const exact = dictionaries.en.get(value);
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
