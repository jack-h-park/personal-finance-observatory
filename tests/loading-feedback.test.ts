import { strict as assert } from 'node:assert'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { isOtherView } from '../components/view-navigation'

// The shared loading feedback (Studio guidelines D28) in this app. The kit tests
// its own timing and which clicks count; these cover what the app must do for it.
const ROOT = path.resolve(import.meta.dirname, '..')
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')
const walk = (dir: string): string[] =>
  readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(`${dir}/${entry.name}`) : [`${dir}/${entry.name}`])
const sources = [...walk('app'), ...walk('components')].filter((file) => file.endsWith('.tsx'))

test('a push counts as another view only when the path or the query changes', () => {
  const at = 'http://localhost/realized?year=2025#table'
  assert.equal(isOtherView('/realized?year=2024', at), true)
  assert.equal(isOtherView('/taxes?year=2025', at), true)
  assert.equal(isOtherView('/realized?year=2025', at), false)
  assert.equal(isOtherView('#chart', at), false)
})

test('the root layout mounts the feedback once', () => {
  assert.equal((read('app/layout.tsx').match(/<RouteLoading \/>/g) ?? []).length, 1)
})

test('every route skeleton is the kit one, so it waits, takes over the line and is announced once', () => {
  const skeletons = sources.filter((file) => file.endsWith('/loading.tsx') && file.startsWith('app/'))
  assert.ok(skeletons.length >= 2)
  for (const file of skeletons) {
    const source = read(file)
    assert.match(source, /<(RouteSkeleton|PageSkeleton)\b/, file)
    assert.doesNotMatch(source, /role="status"|aria-busy/, file)
  }
})

test('a link to a file never starts the feedback, which would have no page to end it', () => {
  const offenders: string[] = []
  let links = 0
  for (const file of sources) {
    const source = read(file)
    for (const match of source.matchAll(/href=\{`[^`]*\/(?:export|evidence)[/?][^`]*`\}/g)) {
      links++
      const around = source.slice(Math.max(0, match.index - 160), match.index + match[0].length + 40)
      if (!/\bdownload\b/.test(around) && !around.includes('data-jhp-loading="off"')) offenders.push(`${file}: ${match[0]}`)
    }
  }
  assert.ok(links >= 4, `found ${links} file links`)
  assert.deepEqual(offenders, [])
})

test('code that navigates goes through view-navigation', () => {
  // TableSearch writes the address while the reader types; AutoRefresh polls in the background.
  const allowed = new Set(['components/TableSearch.tsx', 'components/AutoRefresh.tsx'])
  const offenders = sources.filter((file) =>
    !file.startsWith('components/studio-ui/') && !allowed.has(file) && /\brouter\.(push|replace|refresh)\(/.test(read(file)))
  assert.deepEqual(offenders, [])
})
