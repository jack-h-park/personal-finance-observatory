// What the refresh wrapper and the summary checker say, run for real against a throwaway repo and
// summary. Each message has to be Korean and carry its facts, and the state fingerprints must not
// change with the wording: a changed fingerprint would announce an old condition again.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const ROOT = path.resolve(import.meta.dirname, '..')
const WRAPPER = path.join(ROOT, 'deploy/hermes/observatory-refresh-cron.sh')
const HEALTH_WRAPPER = path.join(ROOT, 'deploy/hermes/observatory-health-cron.sh')
const CHECKER = path.join(ROOT, 'scripts/summary-health.mjs')

/** English prose left in a message, once names, paths, commands and error text are taken out. */
function english(message: string, kept: string[]) {
  let rest = message
  for (const k of ['Observatory', 'Robinhood', 'schemaVersion', 'make refresh-status', ...kept]) rest = rest.split(k).join(' ')
  return rest.match(/[A-Za-z]{3,}/g) ?? []
}

function inTemp(run: (dir: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refresh-alerts-'))
  try {
    run(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

function refresh(dir: string, output: string, rc: number, { previous, snapshot }: { previous?: string; snapshot?: number } = {}) {
  const repo = path.join(dir, 'repo')
  const trading = path.join(dir, 'trading')
  const state = path.join(dir, 'state')
  fs.mkdirSync(repo, { recursive: true })
  fs.writeFileSync(path.join(dir, 'out'), `${output}\n`)
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'x', scripts: { refresh: `sh -c 'cat "${dir}/out"; exit ${rc}'` } }))
  fs.rmSync(trading, { recursive: true, force: true })
  if (snapshot !== undefined) {
    fs.mkdirSync(path.join(trading, 'scripts'), { recursive: true })
    fs.writeFileSync(path.join(trading, 'scripts/robinhood_snapshot.py'), `print("refused: 3 positions")\nraise SystemExit(${snapshot})\n`)
  }
  fs.rmSync(state, { force: true })
  if (previous !== undefined) fs.writeFileSync(state, `${previous}\n`)
  const got = spawnSync('bash', [WRAPPER], {
    encoding: 'utf8',
    // launchd gives a job no UTF-8 locale; the text must survive that.
    env: { ...process.env, LC_ALL: 'C', OBSERVATORY_REPO: repo, OBSERVATORY_REFRESH_STATE: state, TRADING_REPO: trading },
  })
  return { said: got.stdout.trim(), state: fs.readFileSync(state, 'utf8').trim() }
}

test('the refresh wrapper reports every outcome in Korean and keeps its fingerprints', () => {
  inTemp((dir) => {
    const short = refresh(dir, 'Validation: 70/73 checks passing', 0)
    assert.equal(short.said, '⚠️ Observatory 데이터 갱신은 끝났지만 검증 73개 중 70개만 통과했습니다')
    assert.equal(short.state, 'validation:70/73:')

    const missing = refresh(dir, '[source] MISSING — toss-export.csv\nValidation: 73/73 checks passing', 0)
    assert.equal(missing.said, '⚠️ Observatory 데이터 갱신: 있어야 할 증권사 내보내기 파일이 없습니다 — toss-export.csv')
    assert.equal(missing.state, 'missing:toss-export.csv')

    const failed = refresh(dir, '== fetch:us-prices ==\nerror: HTTP 500', 1)
    assert.match(failed.said, /^⚠️ Observatory 데이터 갱신 실패 \(rc=1, 단계: fetch:us-prices\) — error: HTTP 500\n/)
    assert.match(failed.said, /08:00 브리핑과 13:30 트레이딩 리뷰는 마지막으로 저장된 값을 씁니다/)
    assert.equal(failed.state, 'failed:1:fetch:us-prices')

    const check = refresh(dir, '(ingest wrote the database but failed an ERROR check)\n"name": "cash_nonnegative"', 1)
    assert.match(check.said, /검증에 실패한 항목이 있습니다 \(cash_nonnegative\)\n데이터베이스와 가격은 최신이고, 시트 게시만 보류했습니다/)
    assert.deepEqual(english(check.said, ['cash_nonnegative', '/health']), [])
    assert.equal(check.state, 'validation-error:cash_nonnegative')

    const snapshot = refresh(dir, 'Validation: 73/73 checks passing', 0, { snapshot: 4 })
    assert.equal(snapshot.said, '⚠️ Robinhood 스냅샷을 갱신하지 못해 이전 스냅샷을 썼습니다 (rc=4).\nrefused: 3 positions')
    assert.equal(snapshot.state, 'snapshot:4')
  })
})

test('the refresh wrapper announces a recovery once and never repeats a known state', () => {
  inTemp((dir) => {
    const clean = 'Validation: 73/73 checks passing'
    assert.equal(refresh(dir, clean, 0).said, '')
    assert.match(refresh(dir, clean, 0, { previous: 'validation:70/73:' }).said, /^✅ Observatory 데이터 갱신이 다시 정상입니다/)
    assert.equal(refresh(dir, 'Validation: 70/73 checks passing', 0, { previous: 'validation:70/73:' }).said, '')
  })
})

function health(dir: string, doc: unknown, previous?: string) {
  const summary = path.join(dir, 'summary.json')
  const state = path.join(dir, 'health-state.json')
  fs.rmSync(summary, { force: true })
  fs.rmSync(state, { force: true })
  if (doc !== undefined) fs.writeFileSync(summary, JSON.stringify(doc))
  if (previous) fs.writeFileSync(state, JSON.stringify({ fingerprint: previous }))
  const got = spawnSync(process.execPath, [CHECKER, '--summary', summary, '--state', state], { encoding: 'utf8', cwd: dir })
  assert.equal(got.status, 0, got.stderr)
  return { said: got.stdout.trim(), state: JSON.parse(fs.readFileSync(state, 'utf8')).fingerprint, summary }
}

test('the summary checker says every state in Korean and keeps its fingerprints', () => {
  inTemp((dir) => {
    const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()
    const good = { schemaVersion: 1, ingestedAt: ago(1), refresh: { status: 'success' }, pricesAsOf: { US: ago(1), KR: ago(2) }, health: { issues: [] } }
    const cases: [unknown, string, RegExp, string[]][] = [
      [undefined, 'unavailable', /요약 파일을 읽을 수 없습니다/, []],
      [{}, 'no-schema', /schemaVersion이 없습니다/, []],
      [{ schemaVersion: 9 }, 'schema-9', /schemaVersion은 9인데 이 확인 스크립트는 1까지만/, []],
      [{ schemaVersion: 1 }, 'no-timestamp', /쓸 수 있는 시각이 없습니다/, []],
      [{ ...good, ingestedAt: ago(20) }, 'stale', /20시간째 그대로입니다 \(한도 13시간\)/, ['success']],
      [{ ...good, refresh: { status: 'failed', failedStep: 'extract:fx-ledger' }, pricesAsOf: { US: ago(50) } },
        'refresh-failed-extract:fx-ledger-d2', /\(상태: failed, 단계: extract:fx-ledger\)\. 가격이 2일째 그대로입니다\. 미국 가격의 마지막 시각: /, ['failed', 'extract:fx-ledger']],
      [{ ...good, refresh: { status: 'failed' }, pricesAsOf: {} }, 'refresh-failed-unknown-unknown', /언제부터 멈췄는지는 알 수 없습니다/, ['failed']],
      [{ ...good, pricesAsOf: { US: ago(30) } }, 'prices-stale-d1', /성공으로 끝났지만 Observatory 가격이 1일째 그대로입니다/, []],
      [{ ...good, health: { issues: [{ key: 'b', label: 'cash_unexplained', status: 'fail' }, { key: 'a', label: 'statement_fresh', status: 'fail' }] } },
        'issues:a,b', /확인할 항목 2개 — cash_unexplained \(fail\), statement_fresh \(fail\)/, ['cash_unexplained', 'statement_fresh', 'fail', '/health']],
    ]
    for (const [doc, fingerprint, wording, kept] of cases) {
      const got = health(dir, doc)
      assert.equal(got.state, fingerprint)
      assert.match(got.said, wording)
      assert.deepEqual(english(got.said, [got.summary, ...kept]), [], got.said)
      assert.equal(health(dir, doc, fingerprint).said, '')
    }
    assert.equal(health(dir, good).said, '')
    assert.match(health(dir, good, 'stale').said, /^✅ Observatory가 다시 정상입니다/)
  })
})

test('a health wrapper that cannot run says so in Korean and exits 1', () => {
  inTemp((dir) => {
    const got = spawnSync('bash', [HEALTH_WRAPPER], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', OBSERVATORY_REPO: dir } })
    assert.equal(got.status, 1)
    assert.match(got.stdout, /^⚠️ Observatory 상태 확인: .*summary-health\.mjs 가 없습니다/)
  })
})
