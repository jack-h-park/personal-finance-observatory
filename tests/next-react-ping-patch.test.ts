import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const require = createRequire(import.meta.url)

/**
 * patches/next@*.patch carries one React fix (facebook/react#36134, shipped in React 19.3) into the
 * React build inside Next. Without it a navigation or refresh whose content is still streaming can be
 * answered in full and never shown (facebook/react#37830). /housing/compare streams its figures, so
 * its return switch and the language switch depend on it. Read as source: the fault is a race in the
 * browser. Drop the patch and this test together once Next bundles React 19.3 or later.
 */
test("Next's React records a ping that arrives while rendering", () => {
  for (const [build, recorded] of [
    ['production', /0 === \(executionContext & 2\)\s*\? prepareFreshStack\(root, 0\)\s*: \(workInProgressRootPingedLanes \|= pingedLanes\)/],
    ['development', /\(executionContext & RenderContext\) === NoContext\s*\? prepareFreshStack\(root, 0\)\s*: \(workInProgressRootPingedLanes \|= pingedLanes\)/],
  ] as const) {
    const source = readFileSync(require.resolve(`next/dist/compiled/react-dom/cjs/react-dom-client.${build}.js`), 'utf8')
    const start = source.indexOf('function pingSuspendedRoot(')
    assert.ok(start > 0, `${build}: pingSuspendedRoot not found`)
    assert.match(source.slice(start, start + 2500), recorded, `${build}: the ping is dropped`)
  }
})
