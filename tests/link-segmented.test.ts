// The link form of the segmented control, and chips that carry a colour swatch or a checkbox
// (components/LinkChips.tsx), as the /net-worth trend toolbar uses them.
import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChipGroup, LinkChip, LinkSegmentedControl } from '../components/LinkChips'
import { TrendRangeLinks } from '../components/TrendRangeLinks'
import { TREND_RANGES } from '../lib/trend-ranges'

// next/link reads a global React under the classic JSX runtime; Next supplies it in the app.
;(globalThis as { React?: typeof React }).React = React
const h = React.createElement

test('a link segmented control is a labelled kit group of links; only the current one carries aria-current', () => {
  const html = renderToStaticMarkup(
    h(LinkSegmentedControl, {
      label: 'Period',
      current: 'b',
      items: [
        { key: 'a', href: '/x?p=a', label: 'A', title: 'First' },
        { key: 'b', href: '/x?p=b', label: 'B' },
      ],
    })
  )
  // The kit's compact track; max-w-full is the one placement class (R6).
  assert.match(html, /^<div role="group" aria-label="Period" class="jhp-segmented jhp-segmented--sm max-w-full">/)
  const links = html.match(/<a [^>]*>/g) ?? []
  assert.equal(links.length, 2)
  assert.ok(!links[0].includes('aria-current'), links[0])
  assert.ok(links[1].includes('aria-current="true"'), links[1])
  assert.ok(links[0].includes('title="First"'), links[0])
  // The kit draws the link: no Tailwind class sets a property the kit class sets.
  for (const link of links) assert.match(link, /class="jhp-segmented__link"/)
})

test('when current matches no item, no link carries aria-current', () => {
  const html = renderToStaticMarkup(
    h(LinkSegmentedControl, {
      label: 'Period',
      current: null,
      items: [
        { key: 'a', href: '/x?p=a', label: 'A' },
        { key: 'b', href: '/x?p=b', label: 'B' },
      ],
    })
  )
  assert.equal((html.match(/<a [^>]*>/g) ?? []).length, 2)
  assert.doesNotMatch(html, /aria-current/)
})

test('a chip with a swatch shows the colour filled when active and as a ring when not', () => {
  const on = renderToStaticMarkup(h(LinkChip, { href: '/x', active: true, ariaCurrent: 'none', swatch: 'var(--asset-stocks)', children: 'Stocks' }))
  assert.match(on, /background-color:var\(--asset-stocks\)/)
  const off = renderToStaticMarkup(h(LinkChip, { href: '/x', active: false, ariaCurrent: 'none', swatch: 'var(--asset-stocks)', children: 'Stocks' }))
  assert.match(off, /border-color:var\(--asset-stocks\)/)
  assert.doesNotMatch(off, /background-color/)
})

test('a checkbox chip draws a box, ticked when active, hidden from screen readers', () => {
  const on = renderToStaticMarkup(h(LinkChip, { href: '/x', active: true, ariaCurrent: 'none', checkbox: true, 'aria-label': 'Include children: included', children: 'Include children' }))
  assert.match(on, /<span aria-hidden="true"[^>]*>✓<\/span>/)
  const off = renderToStaticMarkup(h(LinkChip, { href: '/x', active: false, ariaCurrent: 'none', checkbox: true, children: 'Include children' }))
  assert.doesNotMatch(off, /✓/)
})

test('inside a ChipGroup the segmented control names no group of its own, and its options are not group-label ink', () => {
  const html = renderToStaticMarkup(
    h(ChipGroup, { label: 'Period', children: h(LinkSegmentedControl, { current: 'a', items: [{ key: 'a', href: '/x', label: 'A' }, { key: 'b', href: '/y', label: 'B' }] }) })
  )
  // One named group: the ChipGroup's.
  assert.equal(html.match(/role="group"/g)?.length, 1)
  assert.match(html, /aria-label="Period"/)
  // The kit track draws the boundary; an unselected option is a plain kit link (the kit's
  // secondary text, not the group label's tertiary ink) with no aria-current.
  assert.match(html, /class="jhp-segmented jhp-segmented--sm max-w-full"/)
  const unselected = (html.match(/<a [^>]*href="\/y"[^>]*>/) ?? [''])[0]
  assert.match(unselected, /class="jhp-segmented__link"/)
  assert.doesNotMatch(unselected, /aria-current/)
})

test('TrendRangeLinks renders one segmented track', () => {
  const selected = TREND_RANGES[2]
  const html = renderToStaticMarkup(h(TrendRangeLinks, { selected, label: 'Period', hrefFor: (key: string) => `/?trend=${key}` }))
  assert.equal(html.match(/class="jhp-segmented jhp-segmented--sm max-w-full"/g)?.length, 1)
  const links = html.match(/<a [^>]*>/g) ?? []
  assert.equal(links.length, 9)
  const current = links.filter((link) => link.includes('aria-current="true"'))
  assert.equal(current.length, 1)
  assert.ok(current[0].includes(`href="/?trend=${selected.key}"`), current[0])
  for (const link of links) assert.match(link, /class="jhp-segmented__link"/)
  // It stands alone in a card header, so the track itself is the named group.
  assert.equal(html.match(/role="group"/g)?.length, 1)
  assert.match(html, /<div role="group" aria-label="Period" class="jhp-segmented /)
  assert.doesNotMatch(html, /rounded-sm border px-2 py-1/)
})
