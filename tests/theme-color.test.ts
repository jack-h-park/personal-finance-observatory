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
import { THEME_COLOR, syncThemeColorMeta, themeColorFor, themeFromAttribute } from '@/lib/theme-color'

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

// A minimal stand-in for the document: syncThemeColorMeta only reads and edits
// the <meta> children of <head>.
class FakeElement {
  attributes = new Map<string, string>()
  parent: FakeHead | null = null
  constructor(readonly tagName: string) {}
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value)
  }
  removeAttribute(name: string) {
    this.attributes.delete(name)
  }
  get nextSibling(): FakeElement | null {
    const siblings = this.parent!.children
    return siblings[siblings.indexOf(this) + 1] ?? null
  }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1)
    this.parent = null
  }
}

class FakeHead {
  children: FakeElement[] = []
  querySelectorAll(selector: string) {
    assert.equal(selector, 'meta')
    return this.children.filter((child) => child.tagName === 'meta')
  }
  insertBefore(node: FakeElement, ref: FakeElement | null) {
    node.remove()
    node.parent = this
    if (ref === null) this.children.push(node)
    else this.children.splice(this.children.indexOf(ref), 0, node)
    return node
  }
  appendChild(node: FakeElement) {
    return this.insertBefore(node, null)
  }
}

/** A document whose head holds what Next renders for `theme`, between two other tags. */
function documentFor(theme: 'light' | 'dark' | undefined) {
  const head = new FakeHead()
  const el = (tag: string, attrs: Record<string, string>) => {
    const node = new FakeElement(tag)
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
    head.appendChild(node)
    return node
  }
  el('meta', { name: 'viewport', content: 'width=device-width, initial-scale=1' })
  const colour = themeColorFor(theme)
  const nextMetas = (typeof colour === 'string' ? [{ color: colour }] : colour).map((entry) =>
    el('meta', { name: 'theme-color', ...('media' in entry ? { media: entry.media } : {}), content: entry.color }))
  el('title', {})
  const doc = { head, createElement: (tag: string) => new FakeElement(tag) }
  return { doc: doc as unknown as Document, head, nextMetas }
}

/** The theme-color tags as Next would render them: [media, content] in order. */
function rendered(theme: 'light' | 'dark' | undefined): [string | null, string][] {
  const colour = themeColorFor(theme)
  return (typeof colour === 'string' ? [{ color: colour }] : colour).map((entry) => ['media' in entry ? entry.media : null, entry.color])
}

function themeColorTags(head: FakeHead): [string | null, string][] {
  return head.querySelectorAll('meta')
    .filter((meta) => meta.getAttribute('name') === 'theme-color')
    .map((meta) => [meta.getAttribute('media'), meta.getAttribute('content')!])
}

test('themeFromAttribute: light and dark force a theme, anything else follows the OS', () => {
  assert.equal(themeFromAttribute('light'), 'light')
  assert.equal(themeFromAttribute('dark'), 'dark')
  assert.equal(themeFromAttribute(null), undefined)
  assert.equal(themeFromAttribute(''), undefined)
})

test('syncThemeColorMeta leaves the theme-color tags as Next renders them for the new theme', () => {
  const themes = ['light', 'dark', undefined] as const
  for (const from of themes) {
    for (const to of themes) {
      const { doc, head } = documentFor(from)
      syncThemeColorMeta(doc, to)
      assert.deepEqual(themeColorTags(head), rendered(to), `${from ?? 'system'} -> ${to ?? 'system'}`)
      // The tags stay where Next put them: after the viewport tag, before the title.
      assert.equal(head.children[0].getAttribute('name'), 'viewport')
      assert.equal(head.children.at(-1)!.tagName, 'title')
    }
  }
})

test('syncThemeColorMeta never detaches a tag Next rendered', () => {
  // React removes the tags it rendered on the next navigation with
  // parentNode.removeChild; a tag already detached would throw there.
  const themes = ['light', 'dark', undefined] as const
  for (const from of themes) {
    for (const to of themes) {
      const { doc, head, nextMetas } = documentFor(from)
      syncThemeColorMeta(doc, to)
      for (const meta of nextMetas) assert.equal(meta.parent, head, `${from ?? 'system'} -> ${to ?? 'system'}`)
    }
  }
})

test('syncThemeColorMeta round-trips and settles', () => {
  const { doc, head } = documentFor(undefined)
  for (const to of ['dark', undefined, 'light', 'dark', undefined, undefined] as const) {
    syncThemeColorMeta(doc, to)
    assert.deepEqual(themeColorTags(head), rendered(to))
  }
  // Back on the OS theme with Next's own two tags: nothing of ours is left over.
  assert.equal(head.children.length, 4)
  const before = head.children.map((child) => new Map(child.attributes))
  syncThemeColorMeta(doc, undefined)
  assert.deepEqual(head.children.map((child) => child.attributes), before, 'a second sync changes nothing')
})

test('syncThemeColorMeta drops its own tags once Next renders the theme itself', () => {
  // A forced theme, then the OS theme: Next rendered one tag and the sync added
  // the second. On the next navigation Next renders both; the sync's copy goes.
  const { doc, head } = documentFor('dark')
  syncThemeColorMeta(doc, undefined)
  const [, ...next] = documentFor(undefined).nextMetas
  for (const meta of next) head.insertBefore(meta, head.children.at(-1)!)
  syncThemeColorMeta(doc, undefined)
  assert.deepEqual(themeColorTags(head), rendered(undefined))
})

test('syncThemeColorMeta settles on Next\'s tags after a navigation remounts them', () => {
  // light -> system -> dark, then a navigation: React removes every tag Next
  // rendered (a parked one included) and mounts the fresh render for the theme
  // the cookie now holds. After the sync, only Next's tags are left.
  const { doc, head, nextMetas } = documentFor('light')
  syncThemeColorMeta(doc, undefined)
  syncThemeColorMeta(doc, 'dark')
  for (const meta of nextMetas) meta.remove()
  for (const meta of documentFor('dark').nextMetas) head.insertBefore(meta, head.children.at(-1)!)
  syncThemeColorMeta(doc, 'dark')
  const marked = head.children.filter((child) => child.getAttribute('data-theme-color') !== null)
  assert.deepEqual(marked.map((child) => child.getAttribute('data-theme-color')), [], 'no added or parked tag remains')
  assert.deepEqual(themeColorTags(head), rendered('dark'))
  assert.deepEqual(head.children.map((child) => child.getAttribute('name') ?? child.tagName), ['viewport', 'theme-color', 'title'])
})
