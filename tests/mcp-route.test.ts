import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { AS_OF, buildCliFixture, runCli } from './cli-fixture'

// The /mcp route end to end, against the synthetic CLI fixture. The route and
// everything it imports read process.env at import time, so the modules are
// imported only after the fixture env is in place.

function sha(file: string) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

const fixture = buildCliFixture()
const before = {
  db: sha(fixture.dbPath),
  dbMtime: statSync(fixture.dbPath).mtimeMs,
  policy: sha(fixture.policyPath),
  policyMtime: statSync(fixture.policyPath).mtimeMs,
}
for (const key of Object.keys(process.env)) {
  if (key.startsWith('STOCK_')) delete process.env[key]
}
Object.assign(process.env, fixture.env)

const TOKEN = 'synthetic-mcp-token-0123456789abcdef-xyz'

const routeModule = import('../app/mcp/route')
const registry = import('../lib/mcp/tools')
const cli = import('../lib/cli/commands')

// Every tools/call writes a log line; tests that assert on it collect it, the
// rest drop it so the test output stays clean.
const originalLog = console.log
test.beforeEach(() => {
  process.env.FINANCE_MCP_TOKEN = TOKEN
  console.log = () => {}
})
test.afterEach(() => {
  console.log = originalLog
})

type RequestOptions = { token?: string | null; method?: string; raw?: string }

function request(body: unknown, { token = TOKEN as string | null, method = 'POST', raw }: RequestOptions = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token !== null) headers.authorization = `Bearer ${token}`
  return new Request('http://localhost/mcp', {
    method,
    headers,
    body: method === 'GET' ? undefined : (raw ?? JSON.stringify(body)),
  })
}

const rpc = (method: string, params?: unknown, id: number | string | null = 1) => ({ jsonrpc: '2.0', id, method, params })

async function post(body: unknown, opts?: RequestOptions): Promise<{ res: Response; json: any }> {
  const { POST } = await routeModule
  const res = await POST(request(body, opts))
  const text = await res.text()
  return { res, json: text === '' ? null : JSON.parse(text) }
}

async function callTool(name: string, args?: unknown): Promise<{ res: Response; json: any; result: any; parsed: any }> {
  const params: Record<string, unknown> = { name }
  if (args !== undefined) params.arguments = args
  const { res, json } = await post(rpc('tools/call', params))
  const result = json?.result
  const parsed = result?.content?.[0]?.text === undefined ? undefined : JSON.parse(result.content[0].text)
  return { res, json, result, parsed }
}

/** Replace console[method] with a collector for the duration of fn. */
async function collecting(method: 'log' | 'warn', fn: (lines: string[]) => Promise<void>) {
  const original = console[method]
  const lines: string[] = []
  console[method] = (...args: unknown[]) => {
    lines.push(args.map(String).join(' '))
  }
  try {
    await fn(lines)
  } finally {
    console[method] = original
  }
}

function holdLock() {
  mkdirSync(fixture.lockPath)
  writeFileSync(path.join(fixture.lockPath, 'pid'), `${process.pid}\n`)
}

const PARITY: [tool: string, args: Record<string, unknown>, argv: string[]][] = [
  ['tax_scenario', { scenario: 'sell-all', 'as-of': AS_OF }, ['tax:scenario', '--scenario', 'sell-all', '--as-of', AS_OF]],
  ['tax_scenario', { scenario: 'date-shift', 'as-of': AS_OF, 'sell-date': '2026-12-01' }, ['tax:scenario', '--scenario', 'date-shift', '--as-of', AS_OF, '--sell-date', '2026-12-01']],
  ['tax_calendar', { 'as-of': AS_OF }, ['tax:calendar', '--as-of', AS_OF]],
  ['tax_realized', { since: '2026-01-01', until: '2026-06-30' }, ['tax:realized', '--since', '2026-01-01', '--until', '2026-06-30']],
  ['tax_realized', { since: '2026-01-01', 'include-gold': true }, ['tax:realized', '--since', '2026-01-01', '--include-gold']],
  ['sources_status', {}, ['sources:status']],
  ['fbar_table', { year: '2025' }, ['fbar:table', '--year', '2025']],
  ['fbar_table', { year: '2025', csv: true }, ['fbar:table', '--year', '2025', '--csv']],
]

const MINIMAL: Record<string, Record<string, unknown>> = {
  tax_scenario: { scenario: 'sell-all' },
  tax_calendar: {},
  tax_realized: { since: '2026-01-01' },
  sources_status: {},
  fbar_table: { year: '2025' },
}

/**
 * Every string in a tool result that still carries a run of five or more
 * digits once dates, compact dates, hash prefixes and years are blanked out.
 * Keys ending in Path or Sha256 directly inside `provenance` are exempt whole;
 * numbers, booleans and null are never reported. Array elements carry the
 * array's property name as key and its parent's key as parent.
 * A `csv` string is checked cell by cell because it carries the same rows the
 * JSON returns, and its numeric cells are the numbers the JSON form exempts.
 */
function digitRunOffenders(value: unknown, key?: string, parent?: string): string[] {
  if (typeof value === 'string' && key === 'csv') {
    return value
      .split(/\r?\n/)
      .flatMap((line) => line.split(','))
      .filter((cell) => !/^-?\d+(\.\d+)?$/.test(cell))
      .flatMap((cell) => digitRunOffenders(cell, 'csv-cell').map(() => `csv: ${cell}`))
  }
  if (typeof value === 'string') {
    if (parent === 'provenance' && /(Path|Sha256)$/.test(key ?? '')) return []
    const remaining = value
      .replace(/(?<!\d)\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?(?!\d)/g, '')
      .replace(/\b(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\b/g, '')
      .replace(/\b(?=[0-9a-f]*[a-f])[0-9a-f]{8}\b/g, '')
      .replace(/\b(19|20)\d{2}\b/g, '')
    return /\d{5,}/.test(remaining) ? [`${key}: ${value}`] : []
  }
  if (Array.isArray(value)) return value.flatMap((item) => digitRunOffenders(item, key, parent))
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => digitRunOffenders(v, k, key))
  }
  return []
}

test('without a configured token every method answers 404 with an empty body', async () => {
  const { GET, POST, PUT, DELETE, PATCH, OPTIONS } = await routeModule
  delete process.env.FINANCE_MCP_TOKEN
  const res = await POST(request(rpc('initialize')))
  assert.equal(res.status, 404)
  assert.equal(await res.text(), '')
  for (const handler of [GET, PUT, DELETE, PATCH, OPTIONS]) {
    const other = await handler()
    assert.equal(other.status, 404)
    assert.equal(await other.text(), '')
  }

  process.env.FINANCE_MCP_TOKEN = 'a'.repeat(31)
  await collecting('warn', async (warnings) => {
    assert.equal((await post(rpc('ping'))).res.status, 404)
    assert.equal((await post(rpc('ping'))).res.status, 404)
    assert.equal(warnings.length, 1)
    assert.ok(warnings[0].includes('FINANCE_MCP_TOKEN'))
  })
})

test('a missing or wrong bearer answers 401 with WWW-Authenticate: Bearer', async () => {
  const { POST } = await routeModule
  const res = await POST(request(rpc('ping'), { token: null }))
  assert.equal(res.status, 401)
  assert.equal(res.headers.get('www-authenticate'), 'Bearer')
  assert.equal(await res.text(), '')
  assert.equal((await post(rpc('ping'), { token: TOKEN.slice(0, -1) + 'Z' })).res.status, 401)
  assert.equal((await post(rpc('ping'), { token: 'short' })).res.status, 401)
  const basic = new Request('http://localhost/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Basic abc' },
    body: JSON.stringify(rpc('ping')),
  })
  assert.equal((await POST(basic)).status, 401)
})

test('GET, PUT, DELETE, PATCH and OPTIONS answer 405 when the token is configured', async () => {
  const { GET, PUT, DELETE, PATCH, OPTIONS } = await routeModule
  for (const handler of [GET, PUT, DELETE, PATCH, OPTIONS]) {
    const res = await handler()
    assert.equal(res.status, 405)
    assert.equal(res.headers.get('allow'), 'POST')
    assert.equal(res.headers.get('cache-control'), 'no-store')
  }
})

test('a body that is not JSON answers -32700; a batch or a non-request answers -32600', async () => {
  const parse = await post(undefined, { raw: '{not json' })
  assert.equal(parse.res.status, 400)
  assert.equal(parse.json.error.code, -32700)
  assert.equal(parse.json.id, null)
  assert.equal(parse.json.jsonrpc, '2.0')

  const batch = await post([rpc('ping')])
  assert.equal(batch.res.status, 400)
  assert.equal(batch.json.error.code, -32600)
  assert.equal((await post(undefined, { raw: 'null' })).json.error.code, -32600)
  assert.equal((await post({ id: 1, method: 'ping' })).json.error.code, -32600)
})

test('a notification answers 202 with no body and runs nothing', async () => {
  await collecting('log', async (lines) => {
    const { POST } = await routeModule
    const res = await POST(request({ jsonrpc: '2.0', method: 'notifications/initialized' }))
    assert.equal(res.status, 202)
    assert.equal(await res.text(), '')
    assert.equal((await post({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'sources_status' } })).res.status, 202)
    assert.equal((await post(rpc('ping', undefined, null))).res.status, 202)
    assert.equal(lines.filter((line) => line.includes('[mcp] tool=')).length, 0)
  })
})

test('initialize negotiates the protocol version and names the server', async () => {
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version
  const cases: [unknown, string][] = [
    [{ protocolVersion: '2025-03-26' }, '2025-03-26'],
    [{ protocolVersion: '2025-06-18' }, '2025-06-18'],
    [{ protocolVersion: '2024-11-05' }, '2025-06-18'],
    [undefined, '2025-06-18'],
  ]
  for (const [params, expected] of cases) {
    const { res, json } = await post(rpc('initialize', params))
    const result = json.result
    assert.equal(result.protocolVersion, expected)
    assert.deepEqual(result.capabilities, { tools: {} })
    assert.equal(result.serverInfo.name, 'personal-finance-observatory')
    assert.equal(result.serverInfo.version, version)
    assert.ok(result.instructions.includes('docs/operations/mcp.md'))
    assert.ok(res.headers.get('content-type')?.startsWith('application/json'))
    assert.equal(res.headers.get('cache-control'), 'no-store')
  }
})

test('ping answers an empty object and echoes the id', async () => {
  const one = await post(rpc('ping', undefined, 1))
  assert.deepEqual(one.json.result, {})
  assert.equal(one.json.id, 1)
  const zero = await post(rpc('ping', undefined, 0))
  assert.equal(zero.res.status, 200)
  assert.equal(zero.json.id, 0)
  assert.equal((await post(rpc('ping', undefined, 'abc'))).json.id, 'abc')
})

test('tools/list equals the registry and names every command', async () => {
  const { json } = await post(rpc('tools/list'))
  assert.deepEqual(json.result.tools, (await registry).tools)
  assert.deepEqual(
    json.result.tools.map((t: { name: string }) => t.name),
    Object.keys((await cli).commands).map((n) => n.replace(/:/g, '_'))
  )
  assert.ok(!('nextCursor' in json.result))
})

test('tools/call returns the envelope the CLI prints', async () => {
  for (const [tool, args, argv] of PARITY) {
    const { res, result, parsed } = await callTool(tool, args)
    assert.equal(res.status, 200, tool)
    assert.equal(result.isError, false, `${tool} ${JSON.stringify(args)}`)
    assert.equal(result.content.length, 1)
    assert.equal(result.content[0].type, 'text')
    const expected = runCli(fixture, [...argv, '--json']).json
    delete parsed.generatedAt
    delete expected.generatedAt
    if (tool === 'sources_status') {
      const a = parsed.lastPush.ageHours
      const b = expected.lastPush.ageHours
      delete parsed.lastPush.ageHours
      delete expected.lastPush.ageHours
      assert.ok(Math.abs(a - b) < 0.2)
    }
    assert.deepEqual(parsed, expected, `${tool} ${JSON.stringify(args)}`)
  }
  const { result, parsed } = await callTool('sources_status')
  assert.equal(result.isError, false)
  assert.equal(parsed.ok, true)
  const nullArgs = await callTool('sources_status', null)
  assert.equal(nullArgs.result.isError, false)
  assert.equal(nullArgs.parsed.ok, true)
})

test('prices is CLI-only: tax_scenario rejects it as an unknown argument', async () => {
  const quotesPath = path.join(fixture.dir, 'quotes.json')
  writeFileSync(quotesPath, JSON.stringify({ asOf: '2026-06-15T13:00:00Z', quotes: { AAA: 300 } }))
  const { res, result, parsed } = await callTool('tax_scenario', { scenario: 'sell-all', 'as-of': AS_OF, prices: quotesPath })
  assert.equal(res.status, 200)
  assert.equal(result.isError, true)
  const { commands } = await cli
  assert.deepEqual(parsed, { ok: false, error: 'unknown option: --prices', schemaVersion: 1, usage: commands['tax:scenario'].usage })
  const entry = (await registry).tools.find((t) => t.name === 'tax_scenario')
  assert.ok(entry)
  assert.equal(Object.hasOwn(entry.inputSchema.properties, 'prices'), false)
})

test('invalid arguments answer an isError result quoting the usage line', async () => {
  const { commands } = await cli
  const cases: [tool: string, command: string, args: unknown, error: string | RegExp | null][] = [
    ['tax_scenario', 'tax:scenario', { scenario: 'sell-everything' }, null],
    ['tax_realized', 'tax:realized', {}, /--since/],
    ['tax_realized', 'tax:realized', { since: 2026 }, '--since must be a string'],
    ['fbar_table', 'fbar:table', { year: '2025', csv: 'yes' }, '--csv must be true or false'],
    ['sources_status', 'sources:status', [], 'arguments must be an object'],
    ['tax_scenario', 'tax:scenario', { scenario: 'sell-all', 'as-of': '2026-02-30' }, /--as-of must be a date/],
  ]
  for (const [tool, command, args, error] of cases) {
    const label = `${tool} ${JSON.stringify(args)}`
    const { res, result, parsed } = await callTool(tool, args)
    assert.equal(res.status, 200, label)
    assert.equal(result.isError, true, label)
    assert.equal(parsed.ok, false, label)
    assert.equal(parsed.schemaVersion, 1, label)
    assert.equal(parsed.usage, commands[command].usage, label)
    if (typeof error === 'string') assert.equal(parsed.error, error, label)
    else if (error) assert.match(parsed.error, error, label)
  }
})

test('an unknown tool answers -32602; an unknown method -32601', async () => {
  const unknown = await post(rpc('tools/call', { name: 'holdings_list' }))
  assert.equal(unknown.res.status, 200)
  assert.equal(unknown.json.error.code, -32602)
  assert.equal(unknown.json.id, 1)
  const noParams = await post(rpc('tools/call'))
  assert.equal(noParams.json.error.code, -32602)
  assert.equal(noParams.json.id, 1)
  const method = await post(rpc('resources/list'))
  assert.equal(method.json.error.code, -32601)
  assert.equal(method.json.id, 1)
})

test('a result that cannot be serialized is -32603, not a 500', async () => {
  const { commands } = await cli
  const command = commands['sources:status']
  const originalRun = command.run
  command.run = () => ({ count: BigInt(1), provenance: {} }) as never
  try {
    await collecting('log', async (lines) => {
      const { res, json } = await callTool('sources_status', {})
      assert.equal(res.status, 200)
      assert.equal(json.error.code, -32603)
      assert.equal(json.error.message, 'internal error')
      assert.equal(json.id, 1)
      assert.equal(lines.length, 1)
      assert.ok(lines[0].endsWith('ok=false error=internal'), lines[0])
    })
  } finally {
    command.run = originalRun
  }
})

test('a held refresh lock makes every tool an isError refresh-in-progress result', async () => {
  holdLock()
  try {
    for (const [name, args] of Object.entries(MINIMAL)) {
      const { res, result, parsed } = await callTool(name, args)
      assert.equal(res.status, 200, name)
      assert.equal(result.isError, true, name)
      assert.deepEqual(parsed, { ok: false, error: 'refresh-in-progress', schemaVersion: 1 }, name)
    }
  } finally {
    rmSync(fixture.lockPath, { recursive: true })
  }
  assert.equal((await callTool('sources_status', {})).result.isError, false)
})

test('a missing database is an isError result, not a protocol error', async () => {
  renameSync(fixture.dbPath, `${fixture.dbPath}.away`)
  try {
    const { res, json, result, parsed } = await callTool('tax_calendar', {})
    assert.equal(res.status, 200)
    assert.equal(result.isError, true)
    assert.match(parsed.error, /no database at/)
    assert.equal('error' in json.result, false)
    assert.equal('error' in json, false)
  } finally {
    renameSync(`${fixture.dbPath}.away`, fixture.dbPath)
  }
})

test('one log line per call names the tool and never an argument value', async () => {
  await collecting('log', async (lines) => {
    await callTool('tax_realized', { since: '2026-01-01' })
    assert.equal(lines.length, 1)
    assert.match(lines[0], /^\[mcp\] tool=tax_realized ms=\d+ ok=true$/)

    lines.length = 0
    await callTool('tax_realized', { since: 'zz-not-a-date' })
    assert.equal(lines.length, 1)
    assert.match(lines[0], /^\[mcp\] tool=tax_realized ms=\d+ ok=false error=usage$/)
    assert.ok(!lines[0].includes('zz-not-a-date'))

    lines.length = 0
    await callTool('nope')
    assert.equal(lines.length, 1)
    assert.match(lines[0], /ok=false error=unknown-tool$/)

    lines.length = 0
    holdLock()
    try {
      await callTool('sources_status', {})
    } finally {
      rmSync(fixture.lockPath, { recursive: true })
    }
    assert.equal(lines.length, 1)
    assert.ok(lines[0].endsWith('error=refresh-in-progress'))
  })
})

test('no string value in any tool result carries a digit run of five or more', async () => {
  assert.deepEqual(digitRunOffenders({ a: 'x-12345' }), ['a: x-12345'])
  assert.deepEqual(digitRunOffenders({ a: '20260610' }), [])
  assert.deepEqual(digitRunOffenders({ a: '2026-06-15T10:00:00.000Z' }), [])
  assert.deepEqual(digitRunOffenders({ a: 'deadbeef' }), [])
  assert.deepEqual(digitRunOffenders({ dbPath: '/tmp/1234567' }), ['dbPath: /tmp/1234567'])
  assert.deepEqual(digitRunOffenders({ provenance: { dbPath: '/tmp/1234567' } }), [])
  assert.deepEqual(digitRunOffenders({ statementPath: '/records/acct-12345678/x' }), ['statementPath: /records/acct-12345678/x'])
  assert.deepEqual(digitRunOffenders({ a: '1234567-01-01' }), ['a: 1234567-01-01'])
  assert.deepEqual(digitRunOffenders({ a: '2026-06-15' }), [])
  assert.deepEqual(digitRunOffenders({ a: '2026-06-15T10:00:00Z' }), [])
  assert.deepEqual(digitRunOffenders({ a: '12345678' }), ['a: 12345678'])
  assert.deepEqual(digitRunOffenders({ a: 'example-checking-****-20260501-20260531.pdf' }), [])
  assert.deepEqual(digitRunOffenders({ csv: 'account,max_krw\nexample,1234567' }), [])
  assert.deepEqual(digitRunOffenders({ csv: 'account,max_krw\nacct-1234567,1' }), ['csv: acct-1234567'])
  assert.deepEqual(digitRunOffenders({ note: 'example,1234567' }), ['note: example,1234567'])

  const calls: [tool: string, args: Record<string, unknown>][] = [
    ...PARITY.map(([tool, args]): [string, Record<string, unknown>] => [tool, args]),
    ...['lt-now', 'wait-lt', 'harvest', 'filing-compare'].map((scenario): [string, Record<string, unknown>] => [
      'tax_scenario',
      { scenario, 'as-of': AS_OF },
    ]),
  ]
  for (const [name, args] of calls) {
    const label = `${name} ${JSON.stringify(args)}`
    const { result, parsed } = await callTool(name, args)
    assert.equal(result.isError, false, label)
    assert.deepEqual(digitRunOffenders(parsed), [], label)
  }
})

test('the database and the policy are byte-for-byte unchanged after the whole run', () => {
  assert.equal(sha(fixture.dbPath), before.db)
  assert.equal(statSync(fixture.dbPath).mtimeMs, before.dbMtime)
  assert.equal(sha(fixture.policyPath), before.policy)
  assert.equal(statSync(fixture.policyPath).mtimeMs, before.policyMtime)
})
