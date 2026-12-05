import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { buildCliFixture } from './cli-fixture'

// executeCommand is the CLI runner without the printing: it returns the exit
// code and the envelope instead of writing them. `@/config` reads the
// environment when it is first imported, so the modules load only after the
// fixture's environment is in place.

const fixture = buildCliFixture()
for (const key of Object.keys(process.env)) if (key.startsWith('STOCK_')) delete process.env[key]
Object.assign(process.env, fixture.env)

async function load() {
  const { checkFlags, executeCommand } = await import('../lib/cli/common')
  const { commands } = await import('../lib/cli/commands')
  return { checkFlags, executeCommand, commands }
}

test('a flags object runs the command and returns the success envelope', async () => {
  const { executeCommand, commands } = await load()
  const { code, envelope } = executeCommand(commands['tax:realized'], { since: '2026-01-01', until: '2026-06-30' })
  assert.equal(code, 0, JSON.stringify(envelope))
  assert.equal(envelope.ok, true)
  assert.equal(envelope.schemaVersion, 1)
  assert.ok(!Number.isNaN(Date.parse(envelope.generatedAt as string)))
  assert.equal((envelope.rows as unknown[]).length, 2)
  assert.ok('provenance' in envelope)
})

test('argv is parsed the way the CLI parses it, with --json and --help dropped', async () => {
  const { executeCommand, commands } = await load()
  const parsed = executeCommand(commands['tax:realized'], ['--since', '2026-01-01', '--json'])
  assert.equal(parsed.code, 0, JSON.stringify(parsed.envelope))
  assert.equal(parsed.envelope.ok, true)
  assert.ok(!('json' in parsed.envelope))

  const unknown = executeCommand(commands['tax:realized'], ['--sel-date', 'x'])
  assert.equal(unknown.code, 2)
  assert.deepEqual(unknown.envelope, { ok: false, error: 'unknown option: --sel-date', schemaVersion: 1 })
})

test('an unknown or mistyped key in a flags object is a usage envelope', async () => {
  const { checkFlags, executeCommand, commands } = await load()
  const bogus = executeCommand(commands['tax:realized'], { since: '2026-01-01', bogus: '1' })
  assert.equal(bogus.code, 2)
  assert.equal(bogus.envelope.error, 'unknown option: --bogus')

  const notString = executeCommand(commands['tax:realized'], { since: 2026 } as never)
  assert.equal(notString.code, 2)
  assert.equal(notString.envelope.error, '--since must be a string')

  const notBoolean = executeCommand(commands['tax:realized'], { since: '2026-01-01', 'include-gold': 'yes' })
  assert.equal(notBoolean.code, 2)
  assert.equal(notBoolean.envelope.error, '--include-gold must be true or false')

  assert.deepEqual(checkFlags({ since: undefined, until: '2026-06-30' }, commands['tax:realized'].flags), { until: '2026-06-30' })
})

test('a held refresh lock is exit 3 with the refresh-in-progress envelope', async () => {
  const { executeCommand, commands } = await load()
  mkdirSync(fixture.lockPath)
  writeFileSync(path.join(fixture.lockPath, 'pid'), `${process.pid}\n`)
  try {
    assert.deepEqual(executeCommand(commands['sources:status'], {}), {
      code: 3,
      envelope: { ok: false, error: 'refresh-in-progress', schemaVersion: 1 },
    })
  } finally {
    rmSync(fixture.lockPath, { recursive: true })
  }
})

test('a thrown CliError carries its exit code', async () => {
  const { executeCommand, commands } = await load()
  const { code, envelope } = executeCommand(commands['fbar:table'], { year: '99' })
  assert.equal(code, 2)
  assert.equal(envelope.ok, false)
  assert.match(envelope.error as string, /--year must be a four-digit year/)
})
