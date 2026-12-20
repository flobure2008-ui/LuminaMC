// EU official languages and commonly used Asian languages.
export const languageCodes = [
  'en', 'fr', 'bg', 'hr', 'cs', 'da', 'nl', 'et', 'fi', 'de', 'el', 'hu',
  'ga', 'it', 'lv', 'lt', 'mt', 'pl', 'pt', 'ro', 'sk', 'sl', 'es', 'sv',
  'zh-Hans', 'zh-Hant', 'ja', 'ko', 'vi', 'th', 'id', 'ms', 'hi', 'bn',
  'ta', 'ur', 'ar', 'fa', 'tr', 'fil', 'he', 'uk', 'ru',
  'te', 'mr', 'gu', 'kn', 'ml', 'pa', 'ne', 'si', 'my', 'km', 'lo',
  'mn', 'uz', 'kk', 'hy', 'ka', 'az',
] as const;
export type Language = typeof languageCodes[number];
export const isLanguage = (value: unknown): value is Language =>
  typeof value === 'string' && (languageCodes as readonly string[]).includes(value);
export const normalizeLanguage = (value: unknown): Language => isLanguage(value) ? value : 'fr';
export const isRtlLanguage = (value: Language) => ['ar', 'fa', 'ur', 'he'].includes(value);
export function languageName(code: Language) {
  try { return new Intl.DisplayNames([code], { type: 'language', languageDisplay: 'standard' }).of(code) || code; }
  catch { return code; }
}
