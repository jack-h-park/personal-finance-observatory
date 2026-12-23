import { strict as assert } from 'node:assert'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { STYLESHEET_ENTRY, stylesheetOrder } from './helpers/stylesheets'

// The stylesheet order decides every specificity tie between Tailwind and the
// Studio kit. Preflight (tw-base.css) loads before the kit's primitives, so a
// kit button keeps its fill against preflight's [type='button'] rule; the
// components and utilities layers (globals.css) still load after the kit, so a
// placement utility still wins over a kit class. S5 ruling R5.
//
// The order lives in one entry, styles/app.css, because Next.js orders the
// chunks of separately imported global stylesheets by its own rules: with separate
// imports in the layout, a production build served the utilities before the kit.
const ROOT = path.resolve(import.meta.dirname, '..')
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')

const R5_ORDER = [
  'styles/jhp-app-theme.css',
  'styles/tw-base.css',
  'styles/jhp-ui.css',
  'styles/jhp-loading.css',
  'styles/jp-theme.css',
  'styles/globals.css',
  'styles/jhp-nav.css',
]

const stylesheetImports = (source: string) =>
  [...source.matchAll(/^\s*import\s+['"]@\/(styles\/[\w.-]+\.css)['"]/gm)].map((m) => m[1])

test('the layout imports exactly one stylesheet, the app entry', () => {
  assert.deepEqual(stylesheetImports(read('app/layout.tsx')), [STYLESHEET_ENTRY])
})

test('the app entry @imports the stylesheets in the kit-safe order and holds nothing else', () => {
  assert.deepEqual(stylesheetOrder(), R5_ORDER)
  const rest = read(STYLESHEET_ENTRY)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^@import '\.\/[\w.-]+\.css';$/gm, '')
  assert.equal(rest.trim(), '', `styles/app.css holds more than comments and @imports: ${rest.trim()}`)
})

test('no other file under app/ or components/ imports the ordered stylesheets', () => {
  // global-error.tsx replaces the whole document when the layout throws, so it
  // loads the kit theme on its own (tokens only, no Tailwind).
  const allowed = new Map([['app/global-error.tsx', ['styles/jhp-app-theme.css']]])
  const guarded = new Set([STYLESHEET_ENTRY, ...R5_ORDER])
  const offenders: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`
      if (entry.isDirectory()) walk(rel)
      else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name) && rel !== 'app/layout.tsx') {
        const hits = stylesheetImports(read(rel)).filter((file) => guarded.has(file))
        const ok = allowed.get(rel) ?? []
        for (const hit of hits) if (!ok.includes(hit)) offenders.push(`${rel} imports ${hit}`)
      }
    }
  }
  walk('app')
  walk('components')
  assert.deepEqual(offenders, [])
})

test('preflight lives in tw-base.css and nowhere else', () => {
  const directives = (file: string) => [...read(file).matchAll(/@tailwind\s+(\w+)/g)].map((m) => m[1])
  assert.deepEqual(directives('styles/tw-base.css'), ['base'])
  assert.deepEqual(directives('styles/globals.css'), ['components', 'utilities'])
})
