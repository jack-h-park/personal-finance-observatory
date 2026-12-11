/**
 * The browser chrome colour (`<meta name="theme-color">`) per theme: the kit's
 * `--bg-page`, which is also the Studio app bar's fill, so the browser chrome
 * continues the bar. A test pins these to the kit's values.
 */
export const THEME_COLOR = { light: '#FFFFFF', dark: '#191919' } as const

export type ThemeColor =
  | string
  | Array<{ media: string; color: string }>

/**
 * A forced theme gets that one colour; `undefined` (follow the OS) gets both,
 * each behind its `prefers-color-scheme` media query.
 */
export function themeColorFor(theme: 'light' | 'dark' | undefined): ThemeColor {
  if (theme) return THEME_COLOR[theme]
  return [
    { media: '(prefers-color-scheme: light)', color: THEME_COLOR.light },
    { media: '(prefers-color-scheme: dark)', color: THEME_COLOR.dark },
  ]
}
