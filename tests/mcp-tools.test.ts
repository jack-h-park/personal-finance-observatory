import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { commands } from '../lib/cli/commands'
import { buildTool, callTool, findCommand, PROVENANCE_SENTENCE, SERVER_INFO, toolName, tools } from '../lib/mcp/tools'

const toolFor = (name: string) => {
  const tool = tools.find((t) => t.name === name)
  assert.ok(tool, `no tool named ${name}`)
  return tool
}

test('the tool list is the command registry, one tool per command, names with underscores', () => {
  assert.deepEqual(
    tools.map((t) => t.name),
    Object.keys(commands).map(toolName)
  )
  assert.equal(toolName('tax:scenario'), 'tax_scenario')
  for (const tool of tools) assert.match(tool.name, /^[a-z_]+$/)
  assert.equal(findCommand('fbar_table'), commands['fbar:table'])
  assert.equal(findCommand('tax:scenario'), undefined)
})

test('each schema has exactly the command flags minus json, help and cliOnly flags', () => {
  for (const [name, command] of Object.entries(commands)) {
    const { inputSchema } = toolFor(toolName(name))
    assert.deepEqual(
      Object.keys(inputSchema.properties),
      Object.keys(command.flags).filter((f) => !command.flagDocs?.[f]?.cliOnly)
    )
    assert.equal(inputSchema.additionalProperties, false)
    assert.equal(inputSchema.type, 'object')
    for (const [flag, property] of Object.entries(inputSchema.properties)) {
      assert.equal(property.type, command.flags[flag])
    }
    for (const forbidden of ['json', 'help', 'prices']) {
      assert.equal(Object.hasOwn(inputSchema.properties, forbidden), false, `${name} exposes ${forbidden}`)
    }
  }
})

test('date flags declare format date and every property has a description', () => {
  const dateFlags: Array<[string, string]> = [
    ['tax_scenario', 'as-of'],
    ['tax_scenario', 'sell-date'],
    ['tax_calendar', 'as-of'],
    ['tax_realized', 'since'],
    ['tax_realized', 'until'],
  ]
  for (const [tool, flag] of dateFlags) {
    assert.equal(toolFor(tool).inputSchema.properties[flag].format, 'date', `${tool}.${flag}`)
  }
  assert.equal(toolFor('fbar_table').inputSchema.properties.year.format, undefined)
  for (const tool of tools) {
    for (const [flag, property] of Object.entries(tool.inputSchema.properties)) {
      assert.equal(typeof property.description, 'string', `${tool.name}.${flag}`)
      assert.ok(property.description.length > 0, `${tool.name}.${flag}`)
    }
  }
})

test('descriptions come from the command and end with the provenance sentence', () => {
  for (const [name, command] of Object.entries(commands)) {
    const { description } = toolFor(toolName(name))
    assert.ok(description.startsWith(command.description ?? command.usage), name)
    assert.ok(description.endsWith(PROVENANCE_SENTENCE), name)
  }
  const bare = buildTool({ ...commands['sources:status'], description: undefined, flagDocs: undefined, flags: { x: 'string' } })
  assert.ok(bare.description.startsWith(commands['sources:status'].usage))
  assert.equal(bare.inputSchema.properties.x.description, 'x')
})

test('callTool rejects a cliOnly flag and malformed arguments before anything runs', () => {
  const cliOnly = callTool(commands['tax:scenario'], { scenario: 'sell-all', prices: '/etc/hosts' })
  assert.equal(cliOnly.code, 2)
  assert.equal(cliOnly.result.isError, true)
  assert.deepEqual(JSON.parse(cliOnly.result.content[0].text), {
    ok: false,
    error: 'unknown option: --prices',
    schemaVersion: 1,
    usage: commands['tax:scenario'].usage,
  })

  const notObject = callTool(commands['sources:status'], [])
  assert.equal(JSON.parse(notObject.result.content[0].text).error, 'arguments must be an object')
  assert.equal(JSON.parse(callTool(commands['sources:status'], 'x').result.content[0].text).error, 'arguments must be an object')

  // null runs exactly like omitted arguments; this file has no database, so
  // both stop at the same envelope, which is not the object-shape error.
  const nullArgs = callTool(commands['tax:realized'], null)
  assert.deepEqual(nullArgs, callTool(commands['tax:realized'], {}))
  assert.notEqual(JSON.parse(nullArgs.result.content[0].text).error, 'arguments must be an object')

  const wrongType = callTool(commands['fbar:table'], { year: 2026 })
  assert.equal(JSON.parse(wrongType.result.content[0].text).error, '--year must be a string')
})

test('SERVER_INFO names the server and the package version', () => {
  assert.equal(SERVER_INFO.name, 'personal-finance-observatory')
  assert.equal(SERVER_INFO.version, JSON.parse(readFileSync('package.json', 'utf8')).version)
})

test('the network endpoint carries no household ledger tool', () => {
  assert.ok(!tools.some(t => /^(spending|budget|ledger)_|cannot_answer/.test(t.name)))
})
