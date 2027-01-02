import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { batchesWaiting } from '../lib/ledger-mcp/load'
import { handleMessage } from '../lib/ledger-mcp/server'
import { fixture } from './ledger-mcp-fixture'

const send = (method: string, params?: unknown, load = () => fixture()) => {
  const out = handleMessage(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), load)
  return JSON.parse(out!)
}

test('initialize and tools/list describe the five tools', () => {
  assert.equal(send('initialize', { protocolVersion: '2025-03-26' }).result.protocolVersion, '2025-03-26')
  assert.equal(send('initialize').result.serverInfo.name, 'ledger')
  assert.deepEqual(send('tools/list').result.tools.map((t: { name: string }) => t.name),
    ['spending_summary', 'spending_find', 'budget_status', 'ledger_status', 'cannot_answer'])
  assert.deepEqual(send('ping').result, {})
})

test('a notification is silent and bad input is a protocol error', () => {
  assert.equal(handleMessage('{"jsonrpc":"2.0","method":"notifications/initialized"}', () => fixture()), null)
  assert.equal(JSON.parse(handleMessage('{oops', () => fixture())!).error.code, -32700)
  assert.equal(JSON.parse(handleMessage('[1]', () => fixture())!).error.code, -32600)
  assert.equal(send('resources/list').error.code, -32601)
  assert.equal(send('tools/call', { name: 'spending_delete', arguments: {} }).error.code, -32602)
})

test('a call answers with one sentence', () => {
  const result = send('tools/call', { name: 'spending_summary', arguments: { period: 'this_month', language: 'ko' } }).result
  assert.equal(result.isError, false)
  assert.equal(result.content.length, 1)
  assert.match(result.content[0].text, /₩55,000/)
})

test('a ledger that cannot be read is an error with no detail, and bad arguments say so', () => {
  const args = { name: 'spending_summary', arguments: { period: 'this_month', language: 'ko' } }
  const failed = send('tools/call', args, () => { throw new Error('/private/path broke') }).result
  assert.deepEqual(failed, { content: [{ type: 'text', text: 'The ledger could not be read.' }], isError: true })
  const bad = send('tools/call', { name: 'spending_summary', arguments: {} }).result
  assert.deepEqual(bad, { content: [{ type: 'text', text: 'Invalid arguments. spending_summary takes exactly: period, language (ko or en).' }], isError: true })
})

const repo = path.resolve(__dirname, '..')

const digest = (directory: string) => fs.readdirSync(directory, { recursive: true, encoding: 'utf8' }).sort().flatMap(name => {
  const file = path.join(directory, name)
  return fs.statSync(file).isFile() ? [`${name}:${createHash('sha256').update(fs.readFileSync(file)).digest('hex')}`] : []
})

test('the script serves a published ledger over stdio and changes no file', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-mcp-'))
  try {
    const state = path.join(home, 'state')
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date())
    fs.mkdirSync(path.join(state, 'spending-readonly'), { recursive: true })
    fs.writeFileSync(path.join(state, 'spending-readonly', 'snapshot.json'), JSON.stringify({
      version: 1, asOf: today,
      accounts: { en: {}, ko: {} },
      snapshot: {
        rows: [{ id: 'a', accountId: 'k', postedDate: today, activityDate: today, currency: 'KRW',
          amountMinor: -12000, kind: 'purchase', description: 'Invented shop' }],
        coverage: [{ accountId: 'k', currency: 'KRW', first: today, last: today, count: 1 }],
        holds: [], reviewIncomplete: false,
      },
    }))
    const before = digest(home)
    const input = [
      { jsonrpc: '2.0', id: 1, method: 'initialize' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'spending_summary', arguments: { period: 'today', language: 'en' } } },
    ].map(message => JSON.stringify(message)).join('\n') + '\n'
    // Run from the empty directory, so no local env file of a checkout can point at real data.
    const out = spawnSync(path.join(repo, 'node_modules/.bin/tsx'), [path.join(repo, 'scripts/ledger-mcp.ts')], {
      cwd: home, input, encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: home, TSX_TSCONFIG_PATH: path.join(repo, 'tsconfig.json'),
        NODE_ENV: 'production', FINANCE_MODE: 'private', FINANCE_STATE_DIR: state, FINANCE_STATE_WRITABLE: '0' },
    })
    assert.equal(out.status, 0, out.stderr)
    const replies = out.stdout.trim().split('\n').map(line => JSON.parse(line))
    assert.deepEqual(replies.map(reply => reply.id), [1, 2])
    assert.equal(replies[1].result.isError, false, out.stderr)
    assert.match(replies[1].result.content[0].text, /₩12,000/)
    assert.deepEqual(digest(home), before)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})

test('the wrapper keeps its failure off standard output', () => {
  const out = spawnSync('bash', [path.join(repo, 'deploy/hermes/ledger-mcp.sh')], {
    encoding: 'utf8', env: { PATH: process.env.PATH, HOME: os.tmpdir(), NODE_ENV: 'test', OBSERVATORY_REPO: '/nonexistent' },
  })
  assert.equal(out.status, 1)
  assert.equal(out.stdout, '')
  assert.match(out.stderr, /nonexistent/)
  assert.ok((fs.statSync(path.join(repo, 'deploy/hermes/ledger-mcp.sh')).mode & 0o111) !== 0)
})

test('the batches counted as waiting are those the app counts', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-queue-'))
  try {
    const key = (letter: string) => letter.repeat(64)
    const batch = (letter: string, extra: object) => ({ key: key(letter), inserted: 1, held: 0, conflict: false, ...extra })
    fs.writeFileSync(path.join(directory, 'batch-queue.json'), JSON.stringify({ checkedAt: new Date().toISOString(),
      batches: [batch('a', {}), batch('b', {}), batch('c', { inserted: 0 })], unreadable: [{ source: 's', reason: 'r' }] }))
    fs.writeFileSync(path.join(directory, `batch-${key('b')}.json`), '{}')
    assert.deepEqual(batchesWaiting(directory), { count: 1, partial: true })
    assert.equal(batchesWaiting(path.join(directory, 'missing')), null)
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})
