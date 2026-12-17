import { strict as assert } from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

import { THEME_COOKIE as KIT_THEME_COOKIE } from '@/lib/studio-ui/preferences'
import { SHAPE_ROUTES } from '../scripts/page-shape.mjs'
import {
  NOT_VISITED,
  ROUTE_SAMPLES,
  THEME_COOKIE,
  UI_ROUTES,
  parseThemes,
  snapFileName,
} from '../scripts/ui-routes.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const APP = path.join(ROOT, 'app')

/** Every `page.tsx` under app/, as the route pattern its folder spells. */
function pagePatterns(): string[] {
  const patterns: string[] = []
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name === 'page.tsx') {
        const segments = path
          .relative(APP, dir)
          .split(path.sep)
          .filter((s) => s !== '' && !/^\(.*\)$/.test(s))
        patterns.push(`/${segments.join('/')}`)
      }
    }
  }
  walk(APP)
  return patterns.sort()
}

const SEVEN_MISSED = [
  '/tax-planning/annual',
  '/tax-planning/cash-raise',
  '/tax-planning/reserve',
  '/tax-planning/reserve/korea',
  '/tax-planning/reserve/cross-border',
  '/net-worth/settings',
  // /data-connections, moved in S4.
  '/accounts/connections',
]

test('the seven routes the nets missed are listed', () => {
  for (const route of [...SEVEN_MISSED, '/cash-flow']) {
    assert.ok(UI_ROUTES.includes(route), `${route} is not in UI_ROUTES`)
  }
})

test('every page is visited or excused', () => {
  const patterns = pagePatterns()
  const samples = ROUTE_SAMPLES as Record<string, string>
  const notVisited = NOT_VISITED as Record<string, string>
  for (const pattern of patterns) {
    const visited = UI_ROUTES.includes(pattern)
    const sampled = pattern in samples && UI_ROUTES.includes(samples[pattern])
    const excused = pattern in notVisited
    assert.ok(
      visited || sampled || excused,
      `${pattern} has a page.tsx but is in neither UI_ROUTES, ROUTE_SAMPLES nor NOT_VISITED`
    )
  }
  const sampleToPattern = new Map(Object.entries(samples).map(([pattern, sample]) => [sample, pattern]))
  for (const route of UI_ROUTES) {
    const pattern = sampleToPattern.get(route) ?? route
    assert.ok(patterns.includes(pattern), `${route} in UI_ROUTES has no page.tsx under app/`)
  }
  for (const pattern of Object.keys(samples)) {
    assert.ok(patterns.includes(pattern), `ROUTE_SAMPLES key ${pattern} has no page.tsx under app/`)
  }
  for (const pattern of Object.keys(notVisited)) {
    assert.ok(patterns.includes(pattern), `NOT_VISITED key ${pattern} has no page.tsx under app/`)
    assert.ok(!UI_ROUTES.includes(pattern), `${pattern} is both visited and excused`)
  }
})

test('a moved route is visited at its new path and excused at its old one', () => {
  const notVisited = NOT_VISITED as Record<string, string>
  assert.ok(UI_ROUTES.includes('/net-worth/pension'))
  assert.ok(!UI_ROUTES.includes('/pension'))
  assert.equal(notVisited['/pension'], 'redirects to /net-worth/pension')
  for (const [from, to] of [
    ['/reconciliation', '/data-ops/reconciliation'],
    ['/data-connections', '/accounts/connections'],
    ['/data-map', '/accounts/sources'],
  ]) {
    assert.ok(UI_ROUTES.includes(to), `${to} is not visited`)
    assert.ok(!UI_ROUTES.includes(from), `${from} is still visited`)
    assert.equal(notVisited[from], `redirects to ${to}`)
  }
})

test('UI_ROUTES has no duplicates', () => {
  assert.equal(new Set(UI_ROUTES).size, UI_ROUTES.length)
})

test('the four browser scripts read the shared list', () => {
  const read = (name: string) => fs.readFileSync(path.join(ROOT, 'scripts', name), 'utf8')
  for (const name of ['a11y-audit.mjs', 'mobile-audit.mjs', 'snap-ui.mjs', 'page-shape.mjs']) {
    assert.ok(read(name).includes("from './ui-routes.mjs'"), `${name} does not import ./ui-routes.mjs`)
  }
  for (const name of ['a11y-audit.mjs', 'mobile-audit.mjs', 'snap-ui.mjs']) {
    const source = read(name)
    assert.ok(!source.includes('const ROUTES'), `${name} still declares its own ROUTES`)
    assert.ok(!source.includes("'/net-worth'"), `${name} still holds a hand-written route list`)
  }
  assert.ok(read('page-shape.mjs').includes('export const SHAPE_ROUTES'), 'page-shape.mjs lost SHAPE_ROUTES')
  for (const route of SHAPE_ROUTES as { path: string }[]) {
    assert.ok(UI_ROUTES.includes(route.path), `SHAPE_ROUTES path ${route.path} is not in UI_ROUTES`)
  }
})

test("the theme cookie is the kit's", () => {
  assert.equal(THEME_COOKIE, KIT_THEME_COOKIE)
})

test('parseThemes', () => {
  assert.deepEqual(parseThemes(['node', 'script']), ['light', 'dark'])
  assert.deepEqual(parseThemes(['node', 'script', '--theme', 'light']), ['light'])
  assert.deepEqual(parseThemes(['node', 'script', '--theme', 'dark']), ['dark'])
  assert.deepEqual(parseThemes(['node', 'script', '--theme', 'both']), ['light', 'dark'])
  assert.throws(() => parseThemes(['node', 'script', '--theme', 'blue']), /--theme must be light, dark or both/)
})

test('snapFileName keeps themes and views apart', () => {
  assert.equal(snapFileName('/', 'en', 'desktop', 'light'), 'overview--en--desktop--light.png')
  assert.equal(
    snapFileName('/taxes/records/us-2025', 'ko', 'mobile', 'dark'),
    'taxes_records_us-2025--ko--mobile--dark.png'
  )
  assert.equal(snapFileName('/', 'en', 'desktop', 'dark', 'stocks'), 'overview--en--desktop--dark--stocks.png')
  assert.notEqual(snapFileName('/fx', 'en', 'desktop', 'light'), snapFileName('/fx', 'en', 'desktop', 'dark'))
})
