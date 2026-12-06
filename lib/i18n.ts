import { LANG_COOKIE } from './studio-ui/preferences'

export const LANGUAGES = ['en', 'ko'] as const
export type Language = (typeof LANGUAGES)[number]

/** English first in every Studio app (UX guidelines D1); Korean is the second language. */
export const DEFAULT_LANGUAGE: Language = 'en'
export const LANGUAGE_COOKIE = 'stock-observatory-language'

export function normalizeLanguage(value: unknown): Language {
  return value === 'en' || value === 'ko' ? value : DEFAULT_LANGUAGE
}

/** The interface language from the request's cookies: the shared jhp_lang cookie, then this
 *  app's older cookie (still read while browsers that chose a language before jhp_lang carry it),
 *  then English. An absent or unknown value means English (D16). Pure, so tests can call it. */
export function resolveLanguage(readCookieValue: (name: string) => string | null | undefined): Language {
  return normalizeLanguage(readCookieValue(LANG_COOKIE) ?? readCookieValue(LANGUAGE_COOKIE))
}

export const LANGUAGE_LABELS: Record<Language, string> = {
  en: 'English',
  ko: '한국어',
}
