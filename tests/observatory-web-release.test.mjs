import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = fileURLToPath(new URL('..', import.meta.url))
const label = 'com.jackpark.stock-observatory'

function fixture(t, { held = false } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'observatory-web-release-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const app = join(dir, 'app')
  const bin = join(dir, 'bin')
  mkdirSync(app)
  mkdirSync(bin)
  const env = {
    ...process.env, HOME: '/Users/runtime', PATH: `${bin}:${process.env.PATH}`,
    APP: app, FIXTURE: dir,
  }
  const run = (command, args, extra = {}) => spawnSync(command, args, {
    cwd: app, env: { ...env, ...extra }, encoding: 'utf8', timeout: 15000,
  })
  const git = (...args) => {
    const result = run('git', args)
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  const write = (file, content) => writeFileSync(join(app, file), content)
  const stub = (name, body) => writeFileSync(join(bin, name), `#!/bin/bash\nset -eu\n${body}\n`, { mode: 0o755 })
  stub('id', 'if [ "$1" = -un ]; then echo runtime; else echo 502; fi')
  stub('plutil', 'case "$2" in UserName) echo runtime;; WorkingDirectory) echo "$APP";; EnvironmentVariables.PATH) echo "$PATH";; KeepAlive.SuccessfulExit) echo false;; *) exit 1;; esac')
  stub('launchctl', `[[ "$*" = "print system/${label}" ]] && printf '  pid = 100\\n'`)
  stub('lsof', 'if [ "${NO_BIND:-0}" = 1 ] && [ "$(cat "$FIXTURE/serving")" = new-build ]; then exit 1; fi; cat "$FIXTURE/pid"')
  stub('sleep', 'exit 0')
  stub('rm', 'if [ "${FAIL_PRUNE:-0}" = 1 ] && [[ "$*" = */release.* ]] && [[ "$*" != *cache* ]]; then exit 1; fi; exec /bin/rm "$@"')
  stub('tar', 'if [ "${DROP_CANDIDATE:-0}" = 1 ]; then cat >/dev/null; rmdir "$4"; else exec /usr/bin/tar "$@"; fi')
  stub('ps', 'case "$*" in *user=*) echo runtime;; *ppid=*) echo 100;; *) exit 1;; esac')
  stub('kill', 'test "$1" = -KILL; if [ "$2" != "$(cat "$FIXTURE/pid")" ]; then test "$2" = 100 && test "${NO_BIND:-0}" = 1; fi; echo "$(($2 + 1))" > "$FIXTURE/pid"; cat "$APP/.next/BUILD_ID" > "$FIXTURE/serving"')
  stub('pnpm', `case "$1" in
    install) test "$2" = --frozen-lockfile; mkdir -p node_modules; echo candidate > node_modules/revision ;;
    exec) test "$2" = node ;;
    seed:sample) test "$FINANCE_MODE" = sample; test -z "\${FINANCE_RECORDS_DIR:-}" ;;
    build) test "$FINANCE_MODE" = sample; mkdir -p .next/static/new-build .next/cache/webpack; echo pack > .next/cache/webpack/0.pack; echo new-build > .next/BUILD_ID; echo new-manifest > .next/static/new-build/_buildManifest.js ;;
    *) exit 42 ;;
  esac`)
  stub('curl', `
    output=/dev/stdout
    url=
    write_code=no
    while (( $# )); do
      case "$1" in
        -o|--output) output=$2; shift ;;
        --write-out) write_code=yes; shift ;;
        https://*|http://*) url=$1 ;;
      esac
      shift
    done
    case "$url" in
      https://api.github.com/*)
        sha=\${url#*head_sha=}; sha=\${sha%%&*}
        printf '{"workflow_runs":[{"head_sha":"%s","head_branch":"main","event":"push","status":"completed","conclusion":"%s"}]}' "$sha" "\${CI_CONCLUSION:-success}"
        exit 0 ;;
    esac
    serving=$(cat "$FIXTURE/serving")
    if [[ "$url" = https://finance.jackpark.me/* && "$serving" = new-build && "\${FAIL_HTTPS:-0}" = 1 ]]; then exit 22; fi
    case "$url" in
      */_buildManifest.js) [[ "$url" = *"/$serving/_buildManifest.js" ]]; cat "$APP/.next/static/$serving/_buildManifest.js" > "$output" ;;
      */health|*/holdings|*/cash-flow|*/data-ops|*/taxes|*/tax-planning/annual) echo ok > "$output" ;;
      *) exit 43 ;;
    esac
    if [ "$write_code" = yes ]; then printf 200; fi
  `)
  writeFileSync(join(dir, 'serving'), 'old-build\n')
  writeFileSync(join(dir, 'pid'), '101\n')
  git('init', '-b', 'main')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'user.name', 'Test')
  mkdirSync(join(app, 'deploy'))
  cpSync(join(root, 'deploy', 'observatory-service.sh'), join(app, 'deploy/observatory-service.sh'))
  write('.gitignore', '.next/\nnode_modules\n')
  write('revision', 'old\n')
  git('add', '.')
  git('commit', '-m', 'Old production revision')
  const previous = git('rev-parse', 'HEAD')
  write('revision', 'new\n')
  if (held) {
    mkdirSync(join(app, 'lib'))
    write('lib/annual-contract.ts', "export const profile = 'section-1291-reviewed'\n")
  }
  git('add', '.')
  git('commit', '-m', 'Approved main revision')
  const approved = git('rev-parse', 'HEAD')
  const origin = join(dir, 'origin')
  assert.equal(run('git', ['clone', '--bare', '.', origin]).status, 0)
  git('remote', 'add', 'origin', origin)
  git('fetch', 'origin', 'main')
  git('branch', '--set-upstream-to=origin/main', 'main')
  git('reset', '--hard', previous)
  mkdirSync(join(app, '.next/static/old-build'), { recursive: true })
  mkdirSync(join(app, 'node_modules'))
  write('.next/BUILD_ID', 'old-build\n')
  write('.next/static/old-build/_buildManifest.js', 'old-manifest\n')
  write('node_modules/revision', 'old\n')
  const command = join(root, 'deploy/observatory-web-release.sh')
  const releases = join(app, '.git/observatory-web-releases')
  return {
    approved, previous, git, write, releases, deploy: extra => run('bash', [command, 'deploy', approved], extra),
    // Put one more approved commit on origin/main and release it.
    deployNext: (revision, extra) => {
      const serving = git('rev-parse', 'HEAD')
      git('checkout', 'main')
      write('revision', `${revision}\n`)
      git('commit', '-am', revision)
      const commit = git('rev-parse', 'HEAD')
      git('push', 'origin', 'main')
      git('reset', '--hard', 'HEAD~1')
      if (git('rev-parse', 'HEAD') !== serving) git('checkout', '--detach', serving)
      return { commit, result: run('bash', [command, 'deploy', commit], extra) }
    },
    kept: () => readdirSync(releases).sort(),
    seedReceipt: (name, status) => {
      mkdirSync(join(releases, name, 'previous'), { recursive: true })
      if (status) writeFileSync(join(releases, name, 'status'), `${status}\n`)
    },
    rollback: (receipt, extra) => run('bash', [command, 'rollback', receipt], extra),
    build: () => readFileSync(join(app, '.next/BUILD_ID'), 'utf8').trim(),
    dependencies: () => readFileSync(join(app, 'node_modules/revision'), 'utf8').trim(),
    listener: () => readFileSync(join(dir, 'serving'), 'utf8').trim(),
  }
}

test('an approved main commit switches the live build and retains a usable rollback', t => {
  const f = fixture(t)
  const release = f.deploy({ FINANCE_RECORDS_DIR: '/private-do-not-pass-to-build' })
  assert.equal(release.status, 0, release.stderr)
  assert.equal(f.git('rev-parse', 'HEAD'), f.approved)
  assert.equal(f.git('branch', '--show-current'), 'main')
  assert.equal(f.build(), 'new-build')
  assert.equal(f.dependencies(), 'candidate')
  assert.equal(f.listener(), 'new-build')
  const receipt = release.stdout.match(/^Receipt: (release\.[^\n]+)$/m)?.[1]
  assert.ok(receipt, release.stdout)
  const duplicate = f.deploy()
  assert.equal(duplicate.status, 0, duplicate.stderr)
  assert.match(duplicate.stdout, /already serving/)
  const rollback = f.rollback(receipt, { FAIL_HTTPS: '1' })
  assert.equal(rollback.status, 0, rollback.stderr)
  assert.equal(f.git('rev-parse', 'HEAD'), f.previous)
  assert.equal(f.build(), 'old-build')
  assert.equal(f.dependencies(), 'old')
  assert.equal(f.listener(), 'old-build')
})

test('a failed live HTTPS check restores the previous source, build and dependencies', t => {
  const f = fixture(t)
  const release = f.deploy({ FAIL_HTTPS: '1' })
  assert.notEqual(release.status, 0)
  assert.match(release.stderr, /did not pass loopback and owner HTTPS verification/)
  assert.match(release.stderr, /Restored.*old-build/)
  assert.equal(f.git('rev-parse', 'HEAD'), f.previous)
  assert.equal(f.build(), 'old-build')
  assert.equal(f.dependencies(), 'old')
  assert.equal(f.listener(), 'old-build')
})

test('an unverified main commit is rejected before changing the web checkout', t => {
  const f = fixture(t)
  const release = f.deploy({ CI_CONCLUSION: 'failure' })
  assert.notEqual(release.status, 0)
  assert.match(release.stderr, /successful main CI/)
  assert.equal(f.git('rev-parse', 'HEAD'), f.previous)
  assert.equal(f.listener(), 'old-build')
})


test('main CI cannot clear the Section 1291 operating hold', t => {
  const f = fixture(t, { held: true })
  const release = f.deploy()
  assert.notEqual(release.status, 0)
  assert.match(release.stderr, /Section 1291 profile held from operation/)
  assert.equal(f.git('rev-parse', 'HEAD'), f.previous)
  assert.equal(f.listener(), 'old-build')
})


test('startup failure without a bound port restarts the web job on the prior build', t => {
  const f = fixture(t)
  const release = f.deploy({ NO_BIND: '1' })
  assert.notEqual(release.status, 0)
  assert.match(release.stderr, /Restored.*old-build/)
  assert.equal(f.git('rev-parse', 'HEAD'), f.previous)
  assert.equal(f.listener(), 'old-build')
})


test('a missing staging directory cannot install or build in the serving checkout', t => {
  const f = fixture(t)
  const release = f.deploy({ DROP_CANDIDATE: '1' })
  assert.notEqual(release.status, 0)
  assert.match(release.stderr, /Candidate build failed/)
  assert.equal(f.git('rev-parse', 'HEAD'), f.previous)
  assert.equal(f.build(), 'old-build')
  assert.equal(f.dependencies(), 'old')
  assert.equal(f.listener(), 'old-build')
})


const receiptOf = result => {
  assert.equal(result.status, 0, result.stderr)
  const receipt = result.stdout.match(/^Receipt: (release\.[^\n]+)$/m)?.[1]
  assert.ok(receipt, result.stdout)
  return receipt
}

test('a verified release keeps three working rollbacks and removes older ones', t => {
  const f = fixture(t)
  const commits = [f.approved]
  const receipts = [receiptOf(f.deploy())]
  for (const revision of ['second', 'third', 'fourth', 'fifth', 'sixth']) {
    const { commit, result } = f.deployNext(revision)
    commits.push(commit)
    receipts.push(receiptOf(result))
  }
  assert.deepEqual(f.kept(), receipts.slice(-4).sort())
  for (const index of [5, 4, 3]) {
    const rollback = f.rollback(receipts[index])
    assert.equal(rollback.status, 0, rollback.stderr)
    assert.equal(f.git('rev-parse', 'HEAD'), commits[index - 1])
    assert.equal(f.dependencies(), 'candidate')
  }
  // The next bundle was removed, so a fourth rollback is refused before switching.
  const refused = f.rollback(receipts[2])
  assert.notEqual(refused.status, 0)
  assert.match(refused.stderr, /Missing web bundle directory/)
  assert.equal(f.git('rev-parse', 'HEAD'), commits[2])
})

test('a release after a rollback keeps the bundles it can return to', t => {
  const f = fixture(t)
  const first = receiptOf(f.deploy())
  const second = f.deployNext('second')
  const third = f.deployNext('third')
  assert.equal(f.rollback(receiptOf(third.result)).status, 0)
  const fourth = f.deployNext('fourth')
  // The rolled-back release is newer than these, but no rollback leads to it.
  assert.deepEqual(f.kept(), [first, receiptOf(second.result), receiptOf(fourth.result)].sort())
  assert.equal(f.rollback(receiptOf(fourth.result)).status, 0)
  assert.equal(f.git('rev-parse', 'HEAD'), second.commit)
  assert.equal(f.rollback(receiptOf(second.result)).status, 0)
  assert.equal(f.git('rev-parse', 'HEAD'), f.approved)
})

test('cleanup keeps unfinished and unknown receipts and removes finished ones', t => {
  const f = fixture(t)
  for (const status of ['rejected', 'restored', 'already-serving', 'verified']) f.seedReceipt(`release.${status}`, status)
  for (const status of ['preparing', 'switching', 'recovery-required']) f.seedReceipt(`release.${status}`, status)
  f.seedReceipt('release.unknown')
  const receipt = receiptOf(f.deploy())
  assert.deepEqual(f.kept(), [receipt, 'release.preparing', 'release.recovery-required', 'release.switching', 'release.unknown'].sort())
})

test('a failed cleanup leaves the verified release serving', t => {
  const f = fixture(t)
  f.seedReceipt('release.old', 'verified')
  const release = f.deploy({ FAIL_PRUNE: '1' })
  const receipt = receiptOf(release)
  assert.match(release.stderr, /older releases could not be removed/)
  assert.equal(f.git('rev-parse', 'HEAD'), f.approved)
  assert.equal(f.listener(), 'new-build')
  assert.equal(readFileSync(join(f.releases, receipt, 'status'), 'utf8').trim(), 'verified')
  assert.equal(existsSync(join(f.releases, '.lock')), false)
})

test('a failed release removes no earlier receipt', t => {
  const f = fixture(t)
  f.seedReceipt('release.old', 'verified')
  assert.notEqual(f.deploy({ FAIL_HTTPS: '1' }).status, 0)
  assert.ok(f.kept().includes('release.old'))
})

test('the build cache is not kept with a release', t => {
  const f = fixture(t)
  receiptOf(f.deploy())
  assert.equal(existsSync(join(f.releases, '../../.next/cache')), false)
  assert.equal(f.build(), 'new-build')
})
