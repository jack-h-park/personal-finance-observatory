import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import * as React from 'react'
const { createElement } = React
import { renderToStaticMarkup } from 'react-dom/server'
import manifest from '@/app/manifest'
import { readCustomProperties } from '@/lib/contrast'
import { THEME_COLOR, themeColorFor } from '@/lib/theme-color'

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')
const kit = readCustomProperties(read('styles/jhp-app-theme.css'))
const errorSource = read('app/global-error.tsx')

test('THEME_COLOR equals the kit --bg-page in each theme', () => {
  assert.equal(THEME_COLOR.light.toLowerCase(), kit.light['--bg-page'].toLowerCase())
  assert.equal(THEME_COLOR.dark.toLowerCase(), kit.dark['--bg-page'].toLowerCase())
})

test('the manifest holds the light theme values', () => {
  const m = manifest()
  assert.equal(m.theme_color?.toLowerCase(), kit.light['--bg-page'].toLowerCase())
  assert.equal(m.background_color?.toLowerCase(), kit.light['--bg-surface'].toLowerCase())
})

test('themeColorFor: a forced theme is one colour, following the OS is both', () => {
  assert.equal(themeColorFor('dark'), THEME_COLOR.dark)
  assert.equal(themeColorFor('light'), THEME_COLOR.light)
  const both = themeColorFor(undefined)
  assert.ok(Array.isArray(both))
  assert.deepEqual(both, [
    { media: '(prefers-color-scheme: light)', color: THEME_COLOR.light },
    { media: '(prefers-color-scheme: dark)', color: THEME_COLOR.dark },
  ])
})

test('the error page styles with kit tokens, not hex', async () => {
  // The page imports a stylesheet, which Node cannot load: make it a no-op here.
  // tsx compiles JSX with the classic runtime in this setup, so React must be global.
  Object.assign(globalThis, { React })
  createRequire(import.meta.url).extensions['.css'] = () => {}
  const { default: GlobalError } = await import('@/app/global-error')
  const html = renderToStaticMarkup(
    createElement(GlobalError, { error: Object.assign(new Error('x'), { digest: 'd1' }), reset: () => {} }),
  )
  const styles = [...html.matchAll(/style="([^"]*)"/g)].map((m) => m[1])
  assert.ok(styles.length > 0)
  for (const style of styles) assert.doesNotMatch(style, /#[0-9a-fA-F]{3,8}\b/)
  assert.ok(html.includes('var(--bg-surface)'))
  assert.ok(html.includes('var(--border-control)'))
  assert.match(errorSource, /^import '@\/styles\/jhp-app-theme\.css'/m)
})
