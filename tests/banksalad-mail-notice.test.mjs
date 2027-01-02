// deploy/hermes/banksalad-mail-notice.py, run as the cron runs it: a real process whose home
// directory holds a synthetic mail state. Hermes sends its stdout to Telegram.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const script = fileURLToPath(new URL('../deploy/hermes/banksalad-mail-notice.py', import.meta.url))
const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString().replace('Z', '+00:00')
const pacificDay = (hoursAgo = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date(Date.now() - hoursAgo * 3_600_000))

const period = { start: '2026-11-01', end: '2026-12-26' }
const RECEIVED = '뱅크샐러드 받음: 2026-11-01~2026-12-26. 새 거래가 있으면 Data Ops에 표시됩니다.'
const DUPLICATE = '뱅크샐러드 자료가 이미 있습니다: 2026-11-01~2026-12-26.'
const PASSWORD = '뱅크샐러드 암호가 다릅니다. 같은 암호로 다시 내보내 주세요.'
const INVALID = '뱅크샐러드 첨부 파일을 읽지 못했습니다. 앱에서 다시 내보내 주세요.'
const UNVERIFIED = '뱅크샐러드 주소로 온 메일의 서명을 확인하지 못해 열지 않았습니다.'
const UNREADABLE = '⚠️ 뱅크샐러드 메일 기록을 읽지 못했습니다'

const digest = (letter) => letter.repeat(64)
const mail = (letter, outcome, hours = 1, extra = {}) =>
  ({ mail: digest(letter), receivedAt: hours === null ? null : ago(hours), outcome, ...extra })
const intake = (...records) => ({
  schemaVersion: 1, uidValidity: '1', lastAttempt: ago(0), lastSuccess: ago(0), error: null,
  mails: Object.fromEntries(records.map((record, index) => [String(index + 1), record])), faults: {}, unfinished: [],
})

/** A home directory with the pipeline state folder; `run` starts the script in it. */
function sandbox(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-notice-'))
  const root = path.join(home, 'workspace/data/financial-records/outputs/personal-finance-observatory/state/spending-pipeline/studio-v1')
  fs.mkdirSync(root, { recursive: true })
  t.after(() => {
    fs.chmodSync(root, 0o700)
    fs.rmSync(home, { recursive: true })
  })
  const file = (name) => path.join(root, name)
  const write = (name, value) => fs.writeFileSync(file(name), typeof value === 'string' ? value : JSON.stringify(value))
  return {
    root,
    file,
    write,
    memory: () => JSON.parse(fs.readFileSync(file('mail-notice.json'), 'utf8')),
    run(stdout = 'pipe') {
      const result = spawnSync('python3', [script], {
        encoding: 'utf8', env: { ...process.env, HOME: home }, stdio: ['ignore', stdout, 'pipe'],
      })
      return { status: result.status, stdout: result.stdout, stderr: result.stderr }
    },
  }
}

const said = (...lines) => ({ status: 0, stdout: lines.map((line) => `${line}\n`).join(''), stderr: '' })
const silent = said()

test('each outcome has its own line, oldest received first and unknown times last, once', (t) => {
  const box = sandbox(t)
  box.write('mail-intake.json', intake(
    mail('a', 'invalid_attachment', null),
    mail('b', 'unverified', 2),
    mail('c', 'password_rejected', 3),
    mail('d', 'duplicate', 4, period),
    mail('e', 'received', 5, { ...period, sha256: digest('f') }),
  ))
  assert.deepEqual(box.run(), said(RECEIVED, DUPLICATE, PASSWORD, UNVERIFIED, INVALID))
  assert.deepEqual(box.run(), silent)
  assert.equal(fs.statSync(box.file('mail-notice.json')).mode & 0o777, 0o600)
  assert.deepEqual(fs.readdirSync(box.root).sort(), ['mail-intake.json', 'mail-notice.json'])
})

test('nothing to announce says nothing', (t) => {
  const box = sandbox(t)
  assert.deepEqual(box.run(), silent)
  box.write('mail-intake.json', intake(mail('a', 'ignored'), mail('b', 'something_new')))
  assert.deepEqual(box.run(), silent)
  box.write('mail-intake.json', { ...intake(), error: 'mail_unavailable' })
  assert.deepEqual(box.run(), silent)
})

test('a duplicate of a mail already announced says nothing', (t) => {
  const box = sandbox(t)
  box.write('mail-intake.json', intake(mail('a', 'received', 2, period)))
  assert.deepEqual(box.run(), said(RECEIVED))
  box.write('mail-intake.json', intake(mail('a', 'duplicate', 2, period)))
  assert.deepEqual(box.run(), silent)
  assert.deepEqual(box.run(), silent)
})

test('a mail already announced as received or there is never announced as refused', (t) => {
  for (const [first, line] of [['received', RECEIVED], ['duplicate', DUPLICATE]]) {
    const box = sandbox(t)
    box.write('mail-intake.json', intake(mail('a', first, 2, period), mail('b', first, 1, period)))
    assert.deepEqual(box.run(), said(line, line))
    // Everything is judged again, under another ZIP password.
    box.write('mail-intake.json', intake(
      mail('a', 'password_rejected', 2, { credentials: 7 }), mail('b', 'invalid_attachment'), mail('c', 'password_rejected'),
    ))
    assert.deepEqual(box.run(), said(PASSWORD))
    assert.deepEqual(box.run(), silent)
  }
})

test('one mail found twice in a run is announced once, whatever the order', (t) => {
  for (const [outcomes, line] of [
    [['received', 'duplicate'], RECEIVED],
    [['received', 'password_rejected'], RECEIVED],
    [['received', 'invalid_attachment'], RECEIVED],
    [['duplicate', 'password_rejected'], PASSWORD],
    [['duplicate', 'invalid_attachment'], INVALID],
  ]) {
    for (const order of [outcomes, outcomes.toReversed()]) {
      const box = sandbox(t)
      box.write('mail-intake.json', intake(...order.map((outcome) =>
        mail('a', outcome, 2, ['received', 'duplicate'].includes(outcome) ? period : {}))))
      assert.deepEqual(box.run(), said(line), order.join())
      assert.deepEqual(box.run(), silent, order.join())
    }
  }
})

test('a wrong password is announced once for each stored password', (t) => {
  const box = sandbox(t)
  const rejected = (credentials) => box.write('mail-intake.json', intake(mail('a', 'password_rejected', 2, { credentials })))
  for (const credentials of [1_000, 1_001]) {
    rejected(credentials)
    assert.deepEqual(box.run(), said(PASSWORD))
    assert.deepEqual(box.run(), silent)
  }
  box.write('mail-intake.json', intake(mail('a', 'received', 2, period)))
  assert.deepEqual(box.run(), said(RECEIVED))
  rejected(1_002)
  assert.deepEqual(box.run(), silent)
})

test('an error in the state does not hold back the mails that were finished', (t) => {
  const box = sandbox(t)
  box.write('mail-intake.json', { ...intake(mail('a', 'received', 1, period), mail('b', 'ignored')), error: 'mail_unavailable' })
  assert.deepEqual(box.run(), said(RECEIVED))
  assert.deepEqual(box.run(), silent)
})

test('a rejected mail that is later received is announced again', (t) => {
  const box = sandbox(t)
  box.write('mail-intake.json', intake(mail('a', 'password_rejected')))
  assert.deepEqual(box.run(), said(PASSWORD))
  box.write('mail-intake.json', intake(mail('a', 'received', 1, period)))
  assert.deepEqual(box.run(), said(RECEIVED))
})

test('a period that is missing or not two ISO dates is left out', (t) => {
  const box = sandbox(t)
  box.write('mail-intake.json', intake(
    mail('a', 'received', 6),
    mail('b', 'duplicate', 5, { start: '2026-11-01' }),
    mail('c', 'received', 4, { start: '2026-11-01', end: '/private/path' }),
    mail('d', 'duplicate', 3, { start: '2026-13-40', end: '2026-12-26' }),
    mail('e', 'received', 2, { start: '2026-11-01\n', end: '2026-12-26' }),
  ))
  const got = '뱅크샐러드 받음. 새 거래가 있으면 Data Ops에 표시됩니다.'
  const have = '뱅크샐러드 자료가 이미 있습니다.'
  assert.deepEqual(box.run(), said(got, have, got, have, got))
})

test('one unverified line per Los Angeles day, and a suppressed mail stays quiet', (t) => {
  const box = sandbox(t)
  box.write('mail-intake.json', intake(mail('a', 'unverified', 2), mail('b', 'unverified', 1)))
  assert.deepEqual(box.run(), said(UNVERIFIED))
  assert.equal(box.memory().unverifiedDay, pacificDay())
  box.write('mail-intake.json', intake(mail('c', 'unverified')))
  assert.deepEqual(box.run(), silent)
  box.write('mail-notice.json', { ...box.memory(), unverifiedDay: pacificDay(48) })
  assert.deepEqual(box.run(), silent)
  box.write('mail-intake.json', intake(mail('d', 'unverified')))
  assert.deepEqual(box.run(), said(UNVERIFIED))
})

test('a malformed record is skipped and the others are announced', (t) => {
  const box = sandbox(t)
  box.write('mail-intake.json', intake(
    'text', null, { outcome: 'received' }, { mail: 7, outcome: 'received' },
    { mail: digest('a'), outcome: ['received'] }, { mail: digest('b'), outcome: 'received', receivedAt: 'never' },
    mail('c', 'password_rejected'),
  ))
  assert.deepEqual(box.run(), said(PASSWORD))
})

test('an unreadable state is said once, and again after it was readable', (t) => {
  const box = sandbox(t)
  const failed = (stdout) => ({ status: 1, stdout, stderr: '' })
  for (const broken of ['{', '[]', { schemaVersion: 2, mails: {} }, { schemaVersion: 1, mails: [] }]) {
    box.write('mail-intake.json', intake())
    assert.deepEqual(box.run(), silent)
    box.write('mail-intake.json', broken)
    assert.deepEqual(box.run(), failed(`${UNREADABLE}\n`))
    assert.deepEqual(box.run(), silent)
  }
})

test('a damaged memory announces only the last 24 hours and marks the rest', (t) => {
  for (const damaged of ['{', '[]', '{"announced": []}']) {
    const box = sandbox(t)
    box.write('mail-notice.json', damaged)
    box.write('mail-intake.json', intake(
      mail('a', 'received', 25, period), mail('b', 'password_rejected', null), mail('c', 'invalid_attachment', 23),
    ))
    assert.deepEqual(box.run(), said(INVALID))
    assert.deepEqual(box.run(), silent)
    assert.equal(Object.keys(box.memory().announced).length, 3)
  }
})

test('a damaged memory stays careful when the state is unreadable too', (t) => {
  const box = sandbox(t)
  box.write('mail-notice.json', '{')
  box.write('mail-intake.json', '{')
  assert.deepEqual(box.run(), { status: 1, stdout: `${UNREADABLE}\n`, stderr: '' })
  assert.deepEqual(box.run(), silent)
  box.write('mail-intake.json', intake(mail('a', 'received', 25, period)))
  assert.deepEqual(box.run(), silent)
})

test('entries older than 90 days are dropped unless the state still holds the mail', (t) => {
  const box = sandbox(t)
  const announced = {
    [`${digest('a')}:received`]: ago(24 * 91),
    [`${digest('b')}:received`]: ago(24 * 91),
    [`${digest('c')}:received`]: ago(24 * 89),
    [`${digest('a')}:password_rejected:7`]: ago(24 * 91),
    [`${digest('b')}:password_rejected:7`]: ago(24 * 91),
  }
  box.write('mail-notice.json', { announced, unverifiedDay: null })
  box.write('mail-intake.json', intake(mail('a', 'received', 24 * 91, period)))
  assert.deepEqual(box.run(), silent)
  assert.deepEqual(Object.keys(box.memory().announced).sort(), [
    `${digest('a')}:password_rejected:7`, `${digest('a')}:received`, `${digest('c')}:received`])
})

test('nothing is printed when the notice cannot be remembered', (t) => {
  const box = sandbox(t)
  box.write('mail-intake.json', intake(mail('a', 'received', 1, period)))
  fs.chmodSync(box.root, 0o500)
  assert.deepEqual(box.run(), { status: 1, stdout: '', stderr: '' })
})

test('the memory is written before anything is printed', (t) => {
  const box = sandbox(t)
  box.write('mail-intake.json', intake(mail('a', 'received', 1, period)))
  // A read-only descriptor as stdout: every write to it fails.
  const sink = fs.openSync(box.file('mail-intake.json'), 'r')
  t.after(() => fs.closeSync(sink))
  assert.equal(box.run(sink).status, 1)
  assert.ok(box.memory().announced[`${digest('a')}:received`])
})
