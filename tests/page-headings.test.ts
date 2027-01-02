import { strict as assert } from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { PageHeader } from '@/components/PageHeader'
import { positionHeading, proposalHeading, savedPlanHeading, taxRecordHeading, type Heading } from '@/lib/page-headings'
import { ROUTE_HREFS, routeName, routePage, type RouteHref } from '@/lib/page-names'
import { getPageCopy } from '@/lib/ui-copy'
import { PAGE_COPY } from '@/lib/ui-copy/pages'
import { PAGE_FILE, headerFile } from './helpers/route-files'

// tsx compiles the component's JSX with the classic runtime, which reads a
// global React; Next supplies it in the app, so the test does here.
;(globalThis as { React?: typeof React }).React = React

const LANGUAGES = ['en', 'ko'] as const
type Lang = (typeof LANGUAGES)[number]
type PageKey = keyof typeof PAGE_COPY

/**
 * The copy module behind each sidebar route. A `Record`, not a `Partial`, so a
 * route added to ROUTE_HREFS without an entry here is a compile error. Every tab
 * route renders its page's heading, so it names its page's module. The object
 * form names the key when the heading is not the module's `title`.
 */
const COPY_FOR: Record<RouteHref, PageKey | { page: PageKey; title: string }> = {
  '/': 'overview',
  '/net-worth': 'netWorth',
  '/net-worth/pension': 'netWorth',
  '/net-worth/sources': 'netWorth',
  '/net-worth/returns': 'netWorth',
  '/net-worth/settings': 'settings',
  '/daily-briefing': 'dailyBriefing',
  '/holdings': 'holdings',
  '/review': 'review',
  '/rebalance': 'rebalance',
  '/rebalance/settings': 'settings',
  '/cash-flow': 'cashFlow',
  '/cash-flow/inflow': 'cashFlow',
  '/spending': 'spending',
  '/spending/budget': 'spending',
  '/spending/cards': 'spending',
  '/spending/transactions': 'spending',
  '/spending/review': 'spending',
  '/cash-flow/dividends-interest': 'cashFlow',
  '/housing': 'housing',
  '/housing/compare': 'housing',
  '/housing/settings': 'settings',
  '/tax-planning': 'taxPlanning',
  '/tax-planning/cash-raise': 'taxPlanning',
  '/tax-planning/reserve': 'taxPlanning',
  '/tax-planning/annual': 'taxPlanning',
  '/taxes': 'taxHistory',
  '/taxes/history': 'taxHistory',
  '/taxes/children': 'taxHistory',
  '/taxes/extra': 'taxHistory',
  '/tax-settings': 'settings',
  '/tax-years': 'taxYears',
  '/lots': 'lots',
  '/realized': 'lots',
  '/fbar': 'fbar',
  '/transactions': 'transactions',
  '/fx': 'fx',
  '/crypto-premium': 'cryptoPremium',
  '/accounts': 'accounts',
  '/health': 'health',
  '/data-ops': 'dataOps',
  '/data-ops/reconciliation': 'dataOps',
  '/data-ops/coverage': 'dataOps',
  '/data-ops/mappings': 'dataOps',
  '/accounts/connections': 'accounts',
  '/accounts/sources': 'accounts',
  '/accounts/spending-intake': 'accounts',
}

type Loose = Record<string, unknown> & { page?: Record<string, unknown> }

/** A string field read from the module's top level, or failing that from its `page` block. */
function field(copy: Loose, key: string): string | null {
  if (typeof copy[key] === 'string') return copy[key] as string
  if (copy.page && typeof copy.page[key] === 'string') return copy.page[key] as string
  return null
}

function heading(href: RouteHref, language: Lang) {
  const entry = COPY_FOR[href]
  const page = typeof entry === 'string' ? entry : entry.page
  const titleKey = typeof entry === 'string' ? 'title' : entry.title
  const copy = getPageCopy(page, language) as unknown as Loose
  return { page, title: field(copy, titleKey), emphasis: field(copy, 'emphasis') }
}

// The first version of these tests skipped any route whose module had no string
// `title` at the top level, which silently skipped /tax-planning and
// /tax-settings (their title sits under `page`), /holdings (its title was built
// inline in the page), and /taxes and /taxes/history (added after the map was
// written). A route the test cannot read is now a failure that names it.
test('every sidebar route has a heading the test can read', () => {
  for (const language of LANGUAGES) {
    for (const href of ROUTE_HREFS) {
      const { page, title } = heading(href, language)
      assert.ok(title != null, `${href} (${language}): copy module "${page}" has no string title, so its heading is unchecked`)
    }
  }
})

// PageHeader highlights `emphasis` only when it is a trailing substring of
// `title` — otherwise it silently renders the heading with no gradient at all.
// Six headings across four pages were in that state, in one or both languages,
// and nothing reported it: not types, not lint, not the build. Only reading the
// two strings side by side finds it.
test('every emphasis is a trailing substring of its title', () => {
  for (const language of LANGUAGES) {
    for (const href of ROUTE_HREFS) {
      const { page, title, emphasis } = heading(href, language)
      assert.ok(title != null, `${href} (${language}): copy module "${page}" has no string title`)
      // A heading without an emphasis is legitimate; only a present one has to match.
      if (emphasis == null) continue
      assert.ok(
        title.endsWith(emphasis),
        `${href} (${language}): emphasis "${emphasis}" is not the end of title "${title}", so the gradient never renders`
      )
    }
  }
})

// The name in the sidebar is the name you clicked to get here. When the heading
// says something else, the page you land on appears to be a different one —
// which is what /data-ops ("Action Center" in the sidebar, "Operations" in the
// heading) and five other routes did. A tab route carries its page's heading,
// so it is compared with the page's name, not the tab's.
test('the heading matches the sidebar label', () => {
  for (const language of LANGUAGES) {
    for (const href of ROUTE_HREFS) {
      const { page, title } = heading(href, language)
      const name = routeName(routePage(href), language)
      assert.ok(title != null, `${href} (${language}): copy module "${page}" has no string title`)
      assert.equal(title, name, `${href} (${language}): the sidebar says "${name}" but the heading says "${title}"`)
    }
  }
})

/** The routes outside the sidebar, each giving the heading its page renders. Inputs are invented. */
const NESTED: Record<string, (language: Lang) => Heading> = {
  '/rebalance/proposals/[id]': (language) => proposalHeading(getPageCopy('rebalanceProposal', language), 'rp-0001-test'),
  '/positions/[market]/[ticker]': () => positionHeading('Example Holdings Corp'),
  '/tax-planning/plans/[id]': () => savedPlanHeading('Sample sale plan'),
  '/taxes/records/[id]': (language) => taxRecordHeading(getPageCopy('taxHistory', language)),
}

// The headings built from data never reached the tests above, and two of them
// were dead: the proposal page appended the id after the emphasis, and the
// position page used the ticker as the emphasis of the instrument's name.
// Neither ever rendered a gradient, in either language.
test('every heading outside the sidebar has a live emphasis or none', () => {
  for (const language of LANGUAGES) {
    for (const [route, build] of Object.entries(NESTED)) {
      const { title, emphasis } = build(language)
      assert.ok(title.trim().length > 0, `${route} (${language}): empty title`)
      if (emphasis === undefined) continue
      assert.ok(
        title.endsWith(emphasis),
        `${route} (${language}): emphasis "${emphasis}" is not the end of title "${title}", so the gradient never renders`
      )
    }
  }
})

// Which nested headings carry no emphasis is a decision, not an accident: the
// position page waits on the header redesign, and the saved plan and tax record
// pages never had one. Pinning it makes adding one a deliberate change here.
test('the position, saved plan and tax record headings have no emphasis', () => {
  for (const language of LANGUAGES) {
    for (const route of ['/positions/[market]/[ticker]', '/tax-planning/plans/[id]', '/taxes/records/[id]']) {
      assert.equal(NESTED[route](language).emphasis, undefined, `${route} (${language}) gained an emphasis`)
    }
  }
})

// The proposal heading keeps its title and moves the id into the emphasis, so
// the gradient covers "proposal <id>" rather than nothing. A regression to the
// old `emphasis = copy.emphasis` would still pass the trailing check only if the
// id were dropped from the title, so pin both strings.
test('the proposal heading puts the id inside the emphasis', () => {
  for (const language of LANGUAGES) {
    const copy = getPageCopy('rebalanceProposal', language)
    const { title, emphasis } = proposalHeading(copy, 'rp-0001-test')
    assert.equal(title, `${copy.title} rp-0001-test`)
    assert.equal(emphasis, `${copy.emphasis} rp-0001-test`)
  }
})

function renderHeader(title: string, emphasis?: string) {
  return renderToStaticMarkup(React.createElement(PageHeader, { route: '/', language: 'en', title, emphasis, autoRefresh: false }))
}

// The tests above only see headings they know about. A title built from data
// elsewhere could still carry a dead emphasis, so outside production PageHeader
// refuses to render one instead of quietly dropping the gradient.
test('PageHeader throws on an emphasis that is not the end of the title', () => {
  assert.throws(
    () => renderHeader('Example Holdings Corp', 'EXMP'),
    /emphasis "EXMP" is not a trailing substring of title "Example Holdings Corp"/
  )
  assert.match(renderHeader('Rebalance proposal', 'proposal'), /t-emph-gradient">proposal</)
  assert.doesNotMatch(renderHeader('Tax Record'), /t-emph-gradient/)
})

const ROOT = process.cwd()

/** Every .ts/.tsx file under the given directories. */
function sources(...dirs: string[]): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.tsx?$/.test(entry.name)) out.push(relative(ROOT, full))
    }
  }
  for (const dir of dirs) walk(join(ROOT, dir))
  return out.sort()
}

/**
 * The attribute names of each `<PageHeader ...>` opening tag in a source file.
 * Only names at the tag's own level count: a `route=` inside an `actions={...}`
 * expression belongs to something else.
 */
function pageHeaderProps(source: string): string[][] {
  const tags: string[][] = []
  let at = source.indexOf('<PageHeader')
  while (at !== -1) {
    let depth = 0
    let quote: string | null = null
    let top = ''
    let i = at + '<PageHeader'.length
    for (; i < source.length; i++) {
      const c = source[i]
      if (depth === 0 && quote) {
        if (c === quote) quote = null
        continue
      }
      if (depth === 0 && (c === '"' || c === "'")) {
        quote = c
        continue
      }
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (depth === 0) {
        if (c === '>' || (c === '/' && source[i + 1] === '>')) break
        top += c
      }
    }
    tags.push([...top.matchAll(/([A-Za-z]+)=/g)].map((m) => m[1]))
    at = source.indexOf('<PageHeader', i)
  }
  return tags
}

const HEADER_SOURCES = sources('app', 'components').filter((file) => file !== 'components/PageHeader.tsx')

// The line above every title is read from the sidebar: a page names its own
// route (the eyebrow shows that route's section) or the route it hangs off
// (the breadcrumb). Never both, never neither, and there is no free-form
// eyebrow left to pass, so the line cannot drift from the sidebar again.
test('every PageHeader names exactly one of route or parent, and no eyebrow', () => {
  let seen = 0
  for (const file of HEADER_SOURCES) {
    const source = readFileSync(file, 'utf8')
    for (const props of pageHeaderProps(source)) {
      seen++
      const trail = props.filter((name) => name === 'route' || name === 'parent')
      assert.equal(trail.length, 1, `${file}: a PageHeader passes ${trail.join(' and ') || 'neither route nor parent'}`)
      assert.ok(!props.includes('eyebrow'), `${file}: a PageHeader passes eyebrow`)
      assert.ok(props.includes('language'), `${file}: a PageHeader passes no language`)
    }
  }
  // About forty headers; a parser that found none would pass vacuously.
  assert.ok(seen >= 35, `only ${seen} PageHeader tags found`)
})

test('every sidebar route header names its own route', () => {
  for (const href of ROUTE_HREFS) {
    const file = headerFile(href)
    const source = readFileSync(file, 'utf8')
    if (file === 'app/taxes/view.tsx') {
      // Both Tax Records tabs share one screen, which picks its route from a prop.
      assert.ok(source.includes('route={href}'), file)
      assert.ok(source.includes("const href: RouteHref = cash ? '/taxes/history' : '/taxes'"), file)
      continue
    }
    if (file === 'app/spending/view.tsx') {
      // The three Spending tabs share one screen, which picks its route from the view it is given.
      assert.ok(source.includes('route={href}'), file)
      assert.ok(source.includes("const href: RouteHref = view === 'review' ? '/spending/review' : view === 'transactions' ? '/spending/transactions' : '/spending'"), file)
      continue
    }
    assert.ok(source.includes(`route="${href}"`), `${file} does not pass route="${href}"`)
  }
  // The 2027 estimate's segments are one tab: their header names the tab.
  for (const file of ['app/tax-planning/reserve/korea/page.tsx', 'app/tax-planning/reserve/cross-border/page.tsx']) {
    assert.ok(readFileSync(file, 'utf8').includes('route="/tax-planning/reserve"'), file)
  }
})

// The browser tab reads `<page> · <app>` on a default tab and `<tab> · <page> ·
// <app>` on the others, because every sidebar route takes its title from the
// sidebar. A hand-written title would bring back the sub-page's long copy title.
test('every sidebar route takes its browser title from routeMetadata', () => {
  for (const href of ROUTE_HREFS) {
    const file = PAGE_FILE[href]
    assert.ok(
      readFileSync(file, 'utf8').includes(`export const generateMetadata = routeMetadata('${href}')`),
      `${file} does not export generateMetadata = routeMetadata('${href}')`
    )
  }
})

/**
 * The pages with a header that are not sidebar routes, each naming its own
 * title on purpose. Every other page with a PageHeader must be a sidebar route.
 */
const OWN_TITLE: Record<string, string> = {
  // Segments of the 2027 estimate tab: "<segment> · <tab name>", so the three differ.
  'app/tax-planning/reserve/korea/page.tsx': 'segment',
  'app/tax-planning/reserve/cross-border/page.tsx': 'segment',
  // Detail pages: three open at once would read identically under the parent's name.
  'app/realized/cross-border/page.tsx': 'detail',
  'app/taxes/records/[id]/page.tsx': 'detail',
  'app/rebalance/proposals/[id]/page.tsx': 'detail',
  'app/tax-planning/plans/[id]/page.tsx': 'detail',
  'app/positions/[market]/[ticker]/page.tsx': 'detail',
}

test('every page with a header is a sidebar route or a listed exception', () => {
  const routeFiles = new Set(ROUTE_HREFS.map(headerFile))
  for (const file of HEADER_SOURCES) {
    if (!readFileSync(file, 'utf8').includes('<PageHeader')) continue
    assert.ok(routeFiles.has(file) || file in OWN_TITLE, `${file} renders a PageHeader but is neither a sidebar route nor listed in OWN_TITLE`)
  }
  for (const file of Object.keys(OWN_TITLE)) {
    assert.ok(readFileSync(file, 'utf8').includes('export async function generateMetadata('), `${file} names no title of its own`)
  }
})

// A sidebar heading without an emphasis is the one heading on the page with no
// gradient; eight were in that state before S4. The data-driven detail headings
// are the exception, pinned by their own test above.
test('every sidebar route heading has an emphasis in both languages', () => {
  for (const language of LANGUAGES) {
    for (const href of ROUTE_HREFS) {
      const { page, emphasis } = heading(href, language)
      assert.ok(emphasis != null && emphasis.length > 0, `${href} (${language}): copy module "${page}" has no emphasis`)
    }
  }
})

// The back link beside the heading is gone: a nested page names its parent in
// the breadcrumb above the title (PageHeader parent), and a tab reaches its
// siblings through the tab row. No source renders one, and no page copy module
// keeps a `back` key that something could start rendering again.
test('no page puts a back link in its header', () => {
  for (const file of sources('app', 'components')) {
    const source = readFileSync(file, 'utf8')
    for (const key of ['copy.back}', 'copy.backToPlanner', 'copy.backToHoldings']) {
      assert.ok(!source.includes(key), `${file} still renders ${key}`)
    }
  }
  for (const key of Object.keys(PAGE_COPY) as PageKey[]) {
    for (const language of LANGUAGES) {
      const copy = getPageCopy(key, language) as unknown as Record<string, unknown>
      assert.ok(!Object.hasOwn(copy, 'back'), `${key} (${language}) still has a back key`)
    }
  }
})
