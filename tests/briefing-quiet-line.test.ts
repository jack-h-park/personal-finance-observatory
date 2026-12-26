import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { QuietLine } from '@/components/QuietLine'

// tsx compiles JSX with the classic runtime, which reads a global React.
;(globalThis as { React?: typeof React }).React = React

const html = renderToStaticMarkup(
  React.createElement(QuietLine, {
    label: 'Gainers',
    market: { id: 'KR' },
    items: [
      { ticker: '000111', name: 'Sample Global Semiconductor Equipment Index Fund', pct: 1.5 },
      { ticker: '000222', name: '샘플 자동차', pct: -2 },
      { ticker: '000333', name: null, pct: 3 },
    ],
  }),
)

// The separating space used to sit inside a nowrap item, so the browser had no
// place to break and the whole list ran off the page as one line.
test('quiet movers can wrap between items, with the comma kept on the item before', () => {
  assert.equal(html.match(/<\/a> <span[^>]*>[^<]*<\/span>,<\/span> <span/g)?.length, 2)
  assert.doesNotMatch(html, /,\s+<\/span>/)
  assert.match(html, /3\.\d+%<\/span><\/span><\/p>$/, 'no comma or space after the last item')
})

test('a quiet mover stays whole when it fits and wraps inside itself when it does not', () => {
  assert.doesNotMatch(html, /whitespace-nowrap/)
  assert.equal(html.match(/<span class="inline-block max-w-full break-words">/g)?.length, 3)
})
