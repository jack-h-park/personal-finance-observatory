'use client'

import { useEffect } from 'react'
import { syncThemeColorMeta, themeFromAttribute } from '@/lib/theme-color'

/**
 * Keeps the browser chrome colour (`<meta name="theme-color">`) on the theme
 * in use. The layout renders the tags from the theme cookie, so an in-app
 * theme switch, which only changes `<html data-theme>`, left the chrome on the
 * old colour until the next load. Mounted once in the root layout.
 *
 * It also watches `<head>`'s children: after a navigation Next renders the
 * tags again, and the sync then drops any copy of its own the new tags cover.
 */
export function ThemeColorSync(): null {
  useEffect(() => {
    const root = document.documentElement
    const sync = () => syncThemeColorMeta(document, themeFromAttribute(root.getAttribute('data-theme')))
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] })
    observer.observe(document.head, { childList: true })
    return () => observer.disconnect()
  }, [])
  return null
}
