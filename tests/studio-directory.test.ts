import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { DIRECTORY_URL, OWN_DIRECTORY, OWN_SERVICE_ID, loadStudioDirectory } from '@/lib/studio-directory'

const LIST = {
  version: 9,
  groups: { operations: { en: 'Operations', ko: '운영' }, external: { en: 'External tools', ko: '외부 도구' } },
  services: [{ id: 'example', name: { en: 'Example', ko: '예시' }, url: 'https://example.test', group: 'operations' }],
}
const answer = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status })

test('the app list comes from the gateway on this host', async () => {
  let asked = ''
  const loaded = await loadStudioDirectory(undefined, async input => {
    asked = String(input)
    return new Response(JSON.stringify(LIST))
  })
  assert.equal(asked, DIRECTORY_URL)
  assert.match(DIRECTORY_URL, /^\/[^/]/)
  assert.deepEqual(loaded, LIST)
})

test('a list that is missing, broken or in another form is reported as unreadable', async () => {
  assert.equal(await loadStudioDirectory(undefined, answer({}, 404)), null)
  assert.equal(await loadStudioDirectory(undefined, answer({ services: [] })), null)
  assert.equal(await loadStudioDirectory(undefined, answer({ ...LIST, services: [{ id: 'example' }] })), null)
  assert.equal(await loadStudioDirectory(undefined, answer(null)), null)
  assert.equal(await loadStudioDirectory(undefined, async () => new Response('<html>')), null)
  assert.equal(await loadStudioDirectory(undefined, async () => { throw new TypeError('offline') }), null)
})

test('until the list arrives the bar knows this app alone', () => {
  assert.deepEqual(OWN_DIRECTORY.services.map(service => service.id), [OWN_SERVICE_ID])
})

// This repository is public, and the list names private apps.
test('the repository carries no copy of the app list', () => {
  assert.equal(existsSync(new URL('../lib/studio-service-directory.json', import.meta.url)), false)
  const files = execFileSync('git', ['ls-files', '--', 'app', 'components', 'lib', 'public'], { encoding: 'utf8' })
    .split('\n').filter(file => /\.(tsx?|json|m?js)$/.test(file) && existsSync(file))
  const hosts = new Set(files.flatMap(file => readFileSync(file, 'utf8').match(/[a-z0-9-]+\.jackpark\.me/g) ?? []))
  // The launcher, this app's own two names, and the briefing pages it links to.
  const known = ['www.jackpark.me', 'finance.jackpark.me', 'stock.jackpark.me', 'briefing.jackpark.me']
  assert.deepEqual([...hosts].filter(host => !known.includes(host)), [])
})
