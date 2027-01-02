import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'

// The Studio kit copies, pinned by SHA-256. They are maintained
// in workspace-governance (docs/ux/kit) and compared byte for byte by its
// conformance check, which does not run in this repo's CI, so an edit to a copy
// fails here first.
//
// These pins change only in a commit that copies released kit files unchanged
// from governance origin/main (git show origin/main:docs/ux/kit/<path>) and
// does nothing else. Never edit a copy to make a pin pass.
const PINS: Record<string, string> = {
  'styles/jhp-app-theme.css': '510d95d36269f12164c0ac553456183493592c15629ffb68e0e13a0d32629e5d',
  'styles/jhp-ui.css': '76f25a6fddf19ea05d0a0c89d4f1c40e1f9d90c813af9d6b1a0d13fdb856a462',
  'styles/jhp-nav.css': '37727e14e657f637fa3c9205c624f405db5177f846f5c36bee5d2861f8fdba2f',
  'components/studio-ui/ui.tsx': '102b844d3848abc60fbb8bb80c2195da330de15ce2f26670eea5c1f586e10229',
  'components/studio-ui/console.tsx': '99dd536b035799b22137d5a483a95203e4b4da208e2f822a8403d91d87c6aaa4',
  'components/studio-ui/display-settings.tsx': '7697a73b25dd5273e33cebfbc6b2e5468819f538da93b5382612d15281904e3b',
  'components/studio-ui/studio-app-bar.tsx': 'c7c2f65f6aba9454bffee5350514092d28926e77f49a239d54986b1189e0b181',
  'lib/studio-ui/format.ts': 'd83ea2f3dfead61d6dfc028841a462c84c537f7a9d8900a3dc91ba00ad9919c4',
  'lib/studio-ui/preferences.ts': '0cc19f60ad1a5a90528d6d9d5f1f33d3327bd99050424daa0bea4b8ae68e8d5c',
  'styles/jhp-loading.css': 'dace6a34d458b8453244fe9f4e0215651070f7ff560d909c50e578bbba6a639f',
  'components/studio-ui/loading.tsx': '07f57576df91ab8c35679610772252fb92ce96986f27e33ce203f64220c3ec1a',
  'lib/studio-ui/jhp-loading.js': '1dfbc80593ec30803507e9a166f8b044e545f54fe55f354508f7e72c9ed1a4a5',
  'lib/studio-ui/jhp-loading.d.ts': '5be910973fd9de3b5dfe008c35a8ca1c2f7340cdddbb99b254849b8fb7f74cf4',
}

const ROOT = path.resolve(import.meta.dirname, '..')
const read = (file: string) => readFileSync(path.join(ROOT, file))

test('every kit copy matches its pinned hash', () => {
  const changed = Object.entries(PINS)
    .filter(([file, pin]) => createHash('sha256').update(read(file)).digest('hex') !== pin)
    .map(([file]) => file)
  assert.deepEqual(changed, [], 'a kit copy changed: recopy it unchanged from governance origin/main and update its pin in that commit alone')
})

test('the kit copies carry the versions the pins were taken at', () => {
  assert.match(read('components/studio-ui/ui.tsx').toString('utf8'), /^\/\/ ui-version: 5 \(/m)
  assert.match(read('styles/jhp-ui.css').toString('utf8'), /^ \* ui-version: 5 \(/m)
  assert.match(read('styles/jhp-app-theme.css').toString('utf8'), /^ \* kit-version: 4 \(/m)
  assert.match(read('styles/jhp-nav.css').toString('utf8'), /^\/\* nav-kit-version: 6\b/m)
  for (const file of ['styles/jhp-loading.css', 'components/studio-ui/loading.tsx', 'lib/studio-ui/jhp-loading.js', 'lib/studio-ui/jhp-loading.d.ts']) {
    assert.match(read(file).toString('utf8'), /^(?:\/\/| \*) loading-kit-version: 2\b/m, file)
  }
})
