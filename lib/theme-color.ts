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

/** The theme `<html data-theme>` forces, or `undefined` when it follows the OS. */
export function themeFromAttribute(value: string | null): 'light' | 'dark' | undefined {
  return value === 'light' || value === 'dark' ? value : undefined
}

/**
 * Marks a theme-color tag this module touched: `added` for one it created,
 * `parked` for one Next rendered that the current theme does not need.
 */
const MARK = 'data-theme-color'

/**
 * Point the `<meta name="theme-color">` tags at `theme`, leaving them as Next
 * renders them for it (`themeColorFor`): one tag for a forced theme, two
 * behind media queries to follow the OS.
 *
 * React owns the tags Next rendered and removes them on the next navigation
 * with `parentNode.removeChild`, which throws on a detached node. So a tag
 * Next rendered is rewritten in place, and one the theme does not need is
 * parked (its `name` removed, so the browser ignores it) instead of removed.
 * A tag this function adds is its own to remove, which it does once Next's
 * tags cover the theme again. Running it twice changes nothing the second time.
 */
export function syncThemeColorMeta(doc: Document, theme: 'light' | 'dark' | undefined): void {
  const colour = themeColorFor(theme)
  const wanted: { media?: string; color: string }[] = typeof colour === 'string' ? [{ color: colour }] : colour
  const metas = Array.from(doc.head.querySelectorAll('meta')).filter(
    (meta) => meta.getAttribute('name') === 'theme-color' || meta.getAttribute(MARK) === 'parked'
  )
  // Next's tags first, in document order, then the ones added here.
  const ordered = [
    ...metas.filter((meta) => meta.getAttribute(MARK) !== 'added'),
    ...metas.filter((meta) => meta.getAttribute(MARK) === 'added'),
  ]
  const set = (meta: Element, name: string, value: string | undefined) => {
    if (value === undefined) {
      if (meta.getAttribute(name) !== null) meta.removeAttribute(name)
    } else if (meta.getAttribute(name) !== value) {
      meta.setAttribute(name, value)
    }
  }
  let last: Element | null = null
  wanted.forEach((entry, i) => {
    let meta: Element | undefined = ordered[i]
    if (!meta) {
      meta = doc.createElement('meta')
      meta.setAttribute(MARK, 'added')
      doc.head.insertBefore(meta, last ? last.nextSibling : null)
    } else if (meta.getAttribute(MARK) === 'parked') {
      meta.removeAttribute(MARK)
    }
    set(meta, 'name', 'theme-color')
    set(meta, 'media', entry.media)
    set(meta, 'content', entry.color)
    last = meta
  })
  for (const meta of ordered.slice(wanted.length)) {
    if (meta.getAttribute(MARK) === 'added') {
      meta.remove()
    } else {
      set(meta, 'name', undefined)
      set(meta, 'media', undefined)
      set(meta, MARK, 'parked')
    }
  }
}
