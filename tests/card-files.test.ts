import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { parseCardFile, parseStatusFile, readCardFile, readStatusFile, saveStatusFile } from '../lib/spending/card-files'

const example = () => JSON.parse(fs.readFileSync('data/card-benefits.example.json', 'utf8'))
const exampleStatus = () => JSON.parse(fs.readFileSync('data/card-status.example.json', 'utf8'))
const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'card-files-'))

test('the example files parse', () => {
  assert.deepEqual(parseCardFile(example()).problems, [])
  assert.equal(parseCardFile(example()).file?.cards.length, 1)
  assert.equal(parseStatusFile(exampleStatus())?.marks.length, 2)
})

test('each invalid field is reported with its path', () => {
  const cases: [string, (file: any) => void][] = [
    ['version', file => { file.version = 2 }],
    ['cards[0].id', file => { file.cards[0].id = 'Not An Id' }],
    ['cards[1].id', file => { file.cards.push(structuredClone(file.cards[0])) }],
    ['cards[0].accountId', file => { file.cards[0].accountId = '' }],
    ['cards[0].name.ko', file => { file.cards[0].name.ko = ' ' }],
    ['cards[0].currency', file => { file.cards[0].currency = 'EUR' }],
    ['cards[0].openedOn', file => { file.cards[0].openedOn = '2026-02-30' }],
    ['cards[0].fee.amountMinor', file => { file.cards[0].fee.amountMinor = -1 }],
    ['cards[0].fee.nextOn', file => { file.cards[0].fee.nextOn = '5/1/2027' }],
    ['cards[0].fee.basis', file => { file.cards[0].fee.basis = 'guess' }],
    ['cards[0].useFor.en', file => { delete file.cards[0].useFor.en }],
    ['cards[0].program', file => { file.cards[0].program = 'unlisted' }],
    ['cards[0].benefits[1].id', file => { file.cards[0].benefits[1].id = 'store-credit' }],
    ['cards[0].benefits[0].type', file => { file.cards[0].benefits[0].type = 'perk' }],
    ['cards[0].benefits[0].period', file => { file.cards[0].benefits[0].period = 'week' }],
    ['cards[0].benefits[0].amountMinor', file => { file.cards[0].benefits[0].amountMinor = 0 }],
    ['cards[0].benefits[0].detect', file => { file.cards[0].benefits[0].detect = [] }],
    ['cards[0].benefits[0].detect[0]', file => { file.cards[0].benefits[0].detect = ['x'.repeat(65)] }],
    ['cards[0].benefits[0].startsOn', file => { file.cards[0].benefits[0].startsOn = 'April' }],
    ['cards[0].benefits[0].enrolment', file => { file.cards[0].benefits[0].enrolment = 'monthly' }],
    ['cards[0].benefits[0].source.url', file => { file.cards[0].benefits[0].source.url = 'http://example.com' }],
    ['cards[0].benefits[0].source.checkedOn', file => { file.cards[0].benefits[0].source.checkedOn = 'today' }],
    ['cards[0].benefits[0].source.state', file => { file.cards[0].benefits[0].source.state = 'probably' }],
    ['cards[0].benefits[1].count', file => { file.cards[0].benefits[1].count = 0 }],
    ['cards[0].benefits[1].arrivesAfterFeeDays', file => { file.cards[0].benefits[1].arrivesAfterFeeDays = [60, 30] }],
    ['cards[0].benefits[1].validMonths', file => { file.cards[0].benefits[1].validMonths = 1.5 }],
    ['cards[0].downgradeTo.fee.amountMinor', file => { file.cards[0].downgradeTo.fee.amountMinor = 'free' }],
    ['cards[0].downgradeTo.benefits[0].id', file => { file.cards[0].downgradeTo.benefits = [{}] }],
    ['programs[0].name.en', file => { file.programs[0].name.en = '' }],
    ['$.cardz', file => { file.cardz = [] }],
    ['cards[0].opendOn', file => { file.cards[0].opendOn = '2026-01-01' }],
    ['cards[0].fee.next', file => { file.cards[0].fee.next = '2027-01-01' }],
    ['cards[0].benefits[0].enrollment', file => { file.cards[0].benefits[0].enrollment = 'yearly' }],
    ['cards[0].benefits[0].endOn', file => { file.cards[0].benefits[0].endOn = '2027-01-01' }],
    ['cards[0].benefits[0].source.checked', file => { file.cards[0].benefits[0].source.checked = '2026-01-01' }],
    ['cards[0].benefits[1].amountMinor', file => { file.cards[0].benefits[1].amountMinor = 100 }],
    ['cards[0].benefits[0].endsOn', file => { file.cards[0].benefits[0].endsOn = '2026-01-01' }],
  ]
  for (const [where, breakIt] of cases) {
    const file = example()
    breakIt(file)
    const result = parseCardFile(file)
    assert.equal(result.file, null, where)
    assert.ok(result.problems.some(problem => problem.startsWith(`${where}: `)), `${where}: ${result.problems.join('; ')}`)
  }
})

test('a missing, unparsable and valid benefit file are told apart', () => {
  const file = path.join(folder(), 'card-benefits.json')
  assert.equal(readCardFile(file).status, 'missing')
  fs.writeFileSync(file, '{ not json')
  assert.deepEqual(readCardFile(file), { status: 'invalid', problems: ['$: not valid JSON'] })
  fs.writeFileSync(file, JSON.stringify(example()))
  assert.equal(readCardFile(file).status, 'ok')
})

test('a status file is checked as strictly', () => {
  const cases: ((status: any) => void)[] = [
    status => { status.version = 2 },
    status => { status.marks[0].kind = 'spent' },
    status => { status.marks[0].date = '2026-13-01' },
    status => { status.marks[0].periodKey = 'November' },
    status => { status.marks[0].amountMinor = -5 },
    status => { status.marks[0].note = 'x'.repeat(201) },
    status => { status.marks = Array.from({ length: 2001 }, () => status.marks[0]) },
    status => { status.assignments = { row: 'soon' } },
  ]
  for (const breakIt of cases) {
    const status = exampleStatus()
    breakIt(status)
    assert.equal(parseStatusFile(status), null, breakIt.toString())
  }
})

test('a missing status file reads as empty', () => {
  assert.deepEqual(readStatusFile(path.join(folder(), 'card-status.json')),
    { status: 'ok', value: { version: 1, marks: [], assignments: {} }, fingerprint: '' })
})

test('a save round-trips with owner-only permissions and keeps marks of unknown benefits', () => {
  const file = path.join(folder(), 'nested', 'card-status.json')
  const next = parseStatusFile(exampleStatus())!
  next.marks.push({ id: 'old', cardId: 'closed-card', benefitId: 'renamed', kind: 'used', date: '2025-01-02' })
  assert.equal(saveStatusFile(next, '', file), 'saved')
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  const read = readStatusFile(file)
  assert.ok(read.status === 'ok')
  assert.deepEqual(read.value, next)
  assert.equal(read.fingerprint.length, 64)
})

test('a save against an older copy is refused and changes nothing', () => {
  const file = path.join(folder(), 'card-status.json')
  assert.equal(saveStatusFile({ version: 1, marks: [], assignments: {} }, '', file), 'saved')
  const before = fs.readFileSync(file)
  assert.equal(saveStatusFile(parseStatusFile(exampleStatus())!, '', file), 'conflict')
  assert.deepEqual(fs.readFileSync(file), before)
})

test('an unreadable status file is never overwritten', () => {
  const file = path.join(folder(), 'card-status.json')
  fs.writeFileSync(file, 'hand edit gone wrong')
  assert.equal(readStatusFile(file).status, 'invalid')
  assert.equal(saveStatusFile({ version: 1, marks: [], assignments: {} }, '', file), 'invalid')
  assert.equal(fs.readFileSync(file, 'utf8'), 'hand edit gone wrong')
})
