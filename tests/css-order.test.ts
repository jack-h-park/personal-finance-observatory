import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

// The stylesheet order decides every specificity tie between Tailwind and the
// Studio kit. Preflight (tw-base.css) loads before the kit's primitives, so a
// kit button keeps its fill against preflight's [type='button'] rule; the
// components and utilities layers (globals.css) still load after the kit, so a
// placement utility still wins over a kit class. S5 ruling R5.
const ROOT = path.resolve(import.meta.dirname, '..')
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')

test('the layout imports the stylesheets in the kit-safe order', () => {
  const imports = [...read('app/layout.tsx').matchAll(/^import '@\/(styles\/[\w.-]+\.css)'/gm)].map((m) => m[1])
  assert.deepEqual(imports, [
    'styles/jhp-app-theme.css',
    'styles/tw-base.css',
    'styles/jhp-ui.css',
    'styles/jp-theme.css',
    'styles/globals.css',
    'styles/jhp-nav.css',
  ])
})

test('preflight lives in tw-base.css and nowhere else', () => {
  const directives = (file: string) => [...read(file).matchAll(/@tailwind\s+(\w+)/g)].map((m) => m[1])
  assert.deepEqual(directives('styles/tw-base.css'), ['base'])
  assert.deepEqual(directives('styles/globals.css'), ['components', 'utilities'])
})
