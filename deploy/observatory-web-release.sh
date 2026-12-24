#!/usr/bin/env bash
set -euo pipefail
umask 077

label=com.jackpark.stock-observatory
system_target="system/$label"
plist="/Library/LaunchDaemons/$label.plist"
owner=https://finance.jackpark.me
loopback=http://127.0.0.1:3101
repository=https://api.github.com/repos/jack-h-park/personal-finance-observatory
routes=(/health /holdings /cash-flow /data-ops /taxes /tax-planning/annual)
bundle_parts=(.next node_modules)
keep_rollbacks=3

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

http_ok() {
  local url=$1 destination=$2 code
  code=$(curl --silent --show-error --fail --max-time 10 --output "$destination" --write-out '%{http_code}' "$url") &&
    [ "$code" = 200 ]
}

serves_build() {
  local url=$1 build=$2
  http_ok "$url/_next/static/$build/_buildManifest.js" "$receipt/served-manifest.js" &&
    cmp -s "$receipt/served-manifest.js" ".next/static/$build/_buildManifest.js"
}

web_supervisor() {
  local pid
  pid=$(launchctl print "$system_target" | awk '/^[[:blank:]]+pid = / && !seen++ { print $3 }') || return 1
  [[ "$pid" =~ ^[0-9]+$ ]] &&
    [ "$(ps -p "$pid" -o user= | tr -d ' ')" = runtime ] || return 1
  printf '%s\n' "$pid"
}

listener() {
  local pid supervisor
  pid=$(lsof -nP -tiTCP@127.0.0.1:3101 -sTCP:LISTEN 2>/dev/null) || return 1
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  supervisor=$(web_supervisor) || return 1
  [ "$(ps -p "$pid" -o user= | tr -d ' ')" = runtime ] &&
    [ "$(ps -p "$pid" -o ppid= | tr -d ' ')" = "$supervisor" ] || return 1
  printf '%s\n' "$pid"
}

restart_target() {
  # A failed startup may leave pnpm running before Next binds. In that case
  # restart the verified runtime LaunchDaemon process itself.
  listener || web_supervisor
}

wait_for_build() {
  local build=$1 attempt
  for ((attempt=0; attempt<25; attempt++)); do
    if listener >/dev/null && serves_build "$loopback" "$build" 2>/dev/null; then return 0; fi
    sleep 2
  done
  return 1
}

verify_serving() {
  local build=$1 route
  wait_for_build "$build" && serves_build "$owner" "$build" || return 1
  for route in "${routes[@]}"; do
    http_ok "$owner$route" /dev/null || return 1
  done
}

require_main_ci() {
  local commit=$1
  git fetch origin main
  git rev-list --first-parent origin/main | grep -Fx "$commit" >/dev/null ||
    fail 'The target must be a commit on the first-parent history of origin/main.'
  curl --silent --show-error --fail --max-time 15 \
    "$repository/actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=$commit&per_page=10" |
    node -e '
      const input = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
      const sha = process.argv[1];
      if (!input.workflow_runs?.some(run => run.head_sha === sha && run.head_branch === "main" &&
        run.event === "push" && run.status === "completed" && run.conclusion === "success"))
        process.exitCode = 1;
    ' "$commit" || fail "No successful main CI run verified for $commit."
}

require_held_profile_absent() {
  local result=0
  # #514 remains available at its isolated comparison revision. Refuse its
  # executable profile and schema on both deploy and rollback.
  git grep -qiE 'section-1291-reviewed|SECTION_1291_COMPOSITION_CONTRACT|section1291AdditionalTax' \
    "$1" -- app components lib schemas scripts || result=$?
  case "$result" in
    0) fail 'The target contains the Section 1291 profile held from operation (#514).' ;;
    1) ;;
    *) fail 'Could not verify the Section 1291 deployment hold.' ;;
  esac
}

restore_previous() {
  local part pid
  for part in "${bundle_parts[@]}"; do
    if [ -d "$receipt/previous/$part" ]; then
      if [ -e "$part" ]; then mv "$part" "$incoming/$part" || return 1; fi
      mv "$receipt/previous/$part" "$part" || return 1
    fi
  done
  git checkout --no-overwrite-ignore --detach "$previous_commit" || return 1
  if [ "$restart_requested" = yes ] || [ "$(listener || true)" != "$previous_pid" ]; then
    if pid=$(restart_target); then env kill -KILL "$pid" || return 1; fi
  fi
  verify_serving "$previous_build"
}

prune_releases() {
  # Each receipt links to the release its rollback returns to. Follow those links
  # from the live release: after a rollback, dates do not show what is needed.
  local release=$receipt keep=' ' next i failed=0
  for ((i=0; i<=keep_rollbacks; i++)); do
    keep+="${release##*/} "
    next=$(readlink "$release/previous/node_modules") || break
    case "$next" in
      "$releases"/release.*/candidate/node_modules) release=${next%/candidate/node_modules} ;;
      *) break ;;
    esac
  done
  for release in "$releases"/release.*; do
    [ -d "$release" ] && [ ! -L "$release" ] || continue
    case "$keep" in *" ${release##*/} "*) continue ;; esac
    # An interrupted release can hold the only copy of a bundle. Keep any receipt
    # that did not reach a final status.
    case "$(cat "$release/status" 2>/dev/null)" in
      verified|restored|rejected|already-serving) rm -rf -- "$release" || failed=1 ;;
    esac
  done
  return "$failed"
}

finish() {
  local result=$?
  trap - EXIT
  # Let recovery finish on a second interrupt.
  trap '' INT TERM HUP
  if [ "$result" -ne 0 ] && [ "$switch_started" = yes ]; then
    if restore_previous; then
      printf 'restored\n' > "$receipt/status"
      printf 'Release failed. Restored %s (%s) and verified owner HTTPS.\n' "$previous_commit" "$previous_build" >&2
    else
      printf 'recovery-required\n' > "$receipt/status"
      printf 'Automatic recovery could not verify the previous release. Inspect %s and the web LaunchDaemon.\n' "$receipt" >&2
      result=2
    fi
  elif [ "$result" -ne 0 ] && [ -n "${receipt:-}" ]; then
    printf 'rejected\n' > "$receipt/status"
  elif [ "$prune_after" = yes ]; then
    # The release is verified and signals are ignored here, so cleanup can
    # neither fail it nor trigger a restore.
    prune_releases || printf 'Release verified, but some older releases could not be removed from %s.\n' "$releases" >&2
  fi
  rmdir "$lock"
  exit "$result"
}

action=${1:-}
argument=${2:-}
case "$action" in
  deploy) [[ "$argument" =~ ^[a-f0-9]{40}$ ]] || fail 'Supply the full approved main commit SHA.' ;;
  rollback) [[ "$argument" =~ ^release\.[a-zA-Z0-9]+$ ]] || fail 'Supply the receipt ID printed by deploy-web.' ;;
  *) fail 'Usage: observatory-web-release.sh deploy COMMIT | rollback RECEIPT' ;;
esac
bash deploy/observatory-service.sh require-runtime-system web-release
[ "$(plutil -extract KeepAlive.SuccessfulExit raw -o - "$plist")" = false ] ||
  fail 'The registered web LaunchDaemon must restart after an unsuccessful exit.'
export PATH="$(plutil -extract EnvironmentVariables.PATH raw -o - "$plist")"
[ -n "$PATH" ] || fail 'The web LaunchDaemon must define its runtime toolchain PATH.'
[ -z "$(git status --porcelain)" ] || fail 'The serving checkout must be clean.'
previous_commit=$(git rev-parse HEAD)
previous_build=$(cat .next/BUILD_ID)
if [ "$action" = deploy ]; then
  previous_pid=$(listener) || fail 'No loopback listener owned by the registered web LaunchDaemon.'
else
  previous_pid=$(restart_target) || fail 'No running process owned by the registered web LaunchDaemon.'
fi

releases="$(git rev-parse --absolute-git-dir)/observatory-web-releases"
mkdir -p "$releases"
node -e '
  const fs = require("node:fs");
  if (fs.statSync(".").dev !== fs.statSync(process.argv[1]).dev) process.exitCode = 1;
' "$releases" || fail 'The checkout and release backups must share a filesystem.'
lock="$releases/.lock"
mkdir "$lock" 2>/dev/null || fail "Another release holds $lock. See the runbook for recovery."
switch_started=no
restart_requested=no
prune_after=no
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP
receipt=$(mktemp -d "$releases/release.XXXXXXXX")
printf 'Receipt: %s\n' "${receipt##*/}"
printf 'preparing\n' > "$receipt/status"
mkdir "$receipt/previous"
if [ "$action" = deploy ]; then
  target_commit=$argument
  require_main_ci "$target_commit"
  require_held_profile_absent "$target_commit"
  serves_build "$loopback" "$previous_build" && serves_build "$owner" "$previous_build" && http_ok "$owner/health" /dev/null ||
    fail 'The current build must be verified on loopback and owner HTTPS before switching.'
  if [ "$target_commit" = "$previous_commit" ]; then
    verify_serving "$previous_build" || fail 'The requested build is installed but its live verification failed.'
    printf 'already-serving\n' > "$receipt/status"
    printf 'Verified %s (%s) is already serving.\n' "$previous_commit" "$previous_build"
    exit 0
  fi
  git merge-base --is-ancestor refs/heads/main "$target_commit" ||
    fail 'The local main branch cannot fast-forward to the approved commit.'
  [ "$(git for-each-ref --format='%(upstream:short)' refs/heads/main)" = origin/main ] ||
    fail 'The local main branch must track origin/main.'
  incoming="$receipt/candidate"
  mkdir "$incoming"
  git archive "$target_commit" | tar -xf - -C "$incoming"
  (
    cd "$incoming" || exit 1
    env -i HOME="$HOME" PATH="$PATH" CI=1 NEXT_TELEMETRY_DISABLED=1 \
      FINANCE_MODE=sample STOCK_ALLOW_NO_ACCOUNT_MAP=1 /bin/bash -ec '
        pnpm install --frozen-lockfile
        pnpm exec node -e "new (require(\"better-sqlite3\"))(\":memory:\").close()"
        pnpm seed:sample
        pnpm build
      '
  ) </dev/null > "$receipt/build.log" 2>&1 || fail "Candidate build failed. See $receipt/build.log."
  # pnpm includes absolute paths in its bin shims. Keep its installation where
  # it was built, and make the web checkout point there for this release.
  mkdir "$receipt/staged"
  # Every build starts in a new checkout, so its cache is never read again.
  rm -rf "$incoming/.next/cache"
  mv "$incoming/.next" "$receipt/staged/.next"
  ln -s "$incoming/node_modules" "$receipt/staged/node_modules"
  incoming="$receipt/staged"
else
  original="$releases/$argument"
  [ "$(cat "$original/status")" = verified ] &&
    [ "$(cat "$original/active-commit")" = "$previous_commit" ] &&
    [ "$(cat "$original/active-build")" = "$previous_build" ] ||
    fail 'That receipt does not match the currently verified release.'
  target_commit=$(cat "$original/previous-commit")
  incoming="$original/previous"
  require_held_profile_absent "$target_commit"
fi
target_build=$(cat "$incoming/.next/BUILD_ID")
for part in "${bundle_parts[@]}"; do
  [ -d "$incoming/$part" ] && [ -d "$part" ] || fail "Missing web bundle directory: $part"
done

test "$(git rev-parse HEAD)" = "$previous_commit"
test -z "$(git status --porcelain)"
test "$(cat .next/BUILD_ID)" = "$previous_build"
test "$(restart_target)" = "$previous_pid"
printf '%s\n' "$previous_commit" > "$receipt/previous-commit"
printf '%s\n' "$previous_build" > "$receipt/previous-build"
printf '%s\n' "$target_commit" > "$receipt/active-commit"
printf '%s\n' "$target_build" > "$receipt/active-build"
printf 'switching\n' > "$receipt/status"
switch_started=yes

if [ "$action" = deploy ]; then
  git checkout --no-overwrite-ignore --detach "$previous_commit"
  git fetch --no-tags . "$target_commit:refs/heads/main"
  git checkout --no-overwrite-ignore main
else
  git checkout --no-overwrite-ignore --detach "$target_commit"
fi
test "$(git rev-parse HEAD)" = "$target_commit"
for part in "${bundle_parts[@]}"; do
  mv "$part" "$receipt/previous/$part"
  mv "$incoming/$part" "$part"
done
test "$(restart_target)" = "$previous_pid"
# A nonzero exit lets the existing KeepAlive policy restart just this web job.
restart_requested=yes
env kill -KILL "$previous_pid"
verify_serving "$target_build" || fail 'The target did not pass loopback and owner HTTPS verification.'
test "$(listener)" != "$previous_pid"
test "$(git rev-parse HEAD)" = "$target_commit"
test -z "$(git status --porcelain)"
printf 'verified\n' > "$receipt/status"
printf 'Verified web source %s and build %s on %s.\n' "$target_commit" "$target_build" "$owner"
if [ "$action" = deploy ]; then prune_after=yes; fi
