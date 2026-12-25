#!/usr/bin/env bash
# observatory-refresh-cron.sh — Hermes cron `--no-agent --script` entrypoint for
# `pnpm refresh` (FX → KR prices → US PDF evidence → US prices → ingest).
#
# Hermes delivers this script's STDOUT verbatim to Telegram, so stdout is the
# alert channel and silence is the success state.
#
# SILENT ON SUCCESS on purpose: the positive signal already exists on /health,
# which shows exactly how fresh every snapshot is. A daily "refresh ok" message
# would be noise, and noise is how a real alert gets ignored.
#
# LOUD ON FAILURE — including the failures `pnpm refresh` itself treats as
# survivable. The ingest sets a non-zero exit only for ERROR-severity checks, so
# a warning-severity one (a brokerage export pattern matching nothing, prices or
# FX missing) would exit 0 and pass unnoticed. That is precisely the silent
# under-reporting this pipeline has been fixing, so the validation line is
# parsed and any shortfall is reported.
#
# The messages are Korean, like the other observatory and rebalance wrappers: every unprompted
# message from this profile is. Step names, check names, paths and error text stay as they are.

set -uo pipefail

REPO="${OBSERVATORY_REPO:-$HOME/workspace/code/core/jackhpark-stock-observatory}"
LOG="$REPO/logs/refresh-cron.log"
STAMP="$(date '+%Y-%m-%d %H:%M:%S')"

# Hermes cron runs with a minimal PATH and does not source a login shell; pnpm
# and node live in the user prefix on this host.
# Each directory is put in FRONT of PATH, so the LAST one listed wins. The app
# toolchain directory is last on purpose: where it exists it holds the node the
# app is built and tested against together with its pnpm, and it has to beat any
# other node that happens to sit in the user prefix (a newer runtime installed
# for another tool would otherwise be picked, and native modules built for the
# app's node refuse to load under it). Where the directory does not exist it is a
# no-op.
for _d in "$HOME/.local/bin" /opt/homebrew/bin /usr/local/bin "$HOME/.local/app-toolchain/bin"; do
  [ -d "$_d" ] && case ":$PATH:" in *":$_d:"*) ;; *) PATH="$_d:$PATH";; esac
done
export PATH="$PATH:/usr/bin:/bin:/usr/sbin:/sbin"
unset _d

# The extract steps import pdfplumber and openpyxl, and a bare python3 is whatever
# PATH finds first, which on a scheduler is not the interpreter that has them.
# Prefer the repo's own venv, built by `make python-env` from .python-version,
# pyproject.toml and uv.lock, so the interpreter is pinned in the repo rather
# than borrowed (it used to be a venv on the Hermes agent's own 3.11). An
# explicit STOCK_PYTHON_BIN in the environment still wins; the app's .env.local
# is read by the node scripts only for variables not already set, so this
# default beats it, and the wrapper is the only place a scheduled run can be
# steered.
if [ -z "${STOCK_PYTHON_BIN:-}" ] && [ -x "$REPO/.venv/bin/python" ]; then
  export STOCK_PYTHON_BIN="$REPO/.venv/bin/python"
fi

if [ ! -f "$REPO/package.json" ]; then
  echo "⚠️ Observatory 데이터 갱신: ${REPO} 에 저장소가 없습니다"
  exit 1
fi
cd "$REPO" || { echo "⚠️ Observatory 데이터 갱신: ${REPO} 로 이동하지 못했습니다"; exit 1; }

mkdir -p "$(dirname "$LOG")"

# Pull the Robinhood snapshot first, so the ingest and the holdings sheet it feeds
# see today's positions. The pull lives in stock-trading-skills, beside the
# read-only broker proxy and the token store it uses; this repo holds no broker
# credentials. It replaces data/robinhood-snapshot.json only with a pull that
# passes validation, so any failure here leaves the previous file and the refresh
# carries on with it. robinhood_snapshot_fresh still reports the file's age.
TRADING_REPO="${TRADING_REPO:-$HOME/workspace/ai-assets/jackhpark-stock-trading-skills}"
SNAP_PULL="$TRADING_REPO/scripts/robinhood_snapshot.py"
SNAP_RC=0
SNAP_OUT=""
if [ -f "$SNAP_PULL" ]; then
  SNAP_OUT="$(/usr/bin/python3 "$SNAP_PULL" --out "$REPO/data/robinhood-snapshot.json" 2>&1)"
  SNAP_RC=$?
fi

OUT="$(pnpm refresh 2>&1)"
RC=$?

{
  echo "=== $STAMP refresh (rc=$RC) ==="
  [ -n "$SNAP_OUT" ] && printf '[robinhood-snapshot] rc=%s\n%s\n' "$SNAP_RC" "$SNAP_OUT"
  printf '%s\n' "$OUT"
} >> "$LOG"

# "Validation: 13/13 checks passing" — the last one wins if ingest ran twice.
VALIDATION="$(printf '%s\n' "$OUT" | grep -oE 'Validation: [0-9]+/[0-9]+' | tail -1)"
PASSED="${VALIDATION##*: }"; PASSED="${PASSED%%/*}"
TOTAL="${VALIDATION##*/}"

# The most actionable warning: an expected brokerage export matched nothing.
MISSING="$(printf '%s\n' "$OUT" | grep -F '[source] MISSING' | sed 's/^\[source\] MISSING — //' | paste -sd'; ' -)"

# Decide the message first, then decide whether to say it.
#
# Every condition below persists until a person acts: three validation checks have
# been failing for weeks, and a brokerage export stays missing until the file
# arrives. Speaking on every run would put four identical messages a day in the
# channel, which is how the one that matters gets scrolled past. So the wrapper
# carries the same fingerprint/state contract as summary-health.mjs: report a state
# when it CHANGES, report the return to clean once, and otherwise stay quiet.
#
# The fingerprint deliberately excludes anything that moves on its own. Counts are
# in it because they are stable while the same checks fail — a fourth failure is a
# new fact and should speak — but no timestamps and no durations.
FINGERPRINT=""
MESSAGE=""
if [ "$RC" -ne 0 ] && printf '%s\n' "$OUT" | grep -qF '(ingest wrote the database but failed an ERROR check'; then
  # The ingest finished and replaced the database; only its ERROR checks failed.
  # Prices, the site and the summary are current, and only the sheet publishes
  # were held back. Saying "prices stop updating" here sent people looking for a
  # broken fetch that did not exist.
  CHECKS="$(printf '%s\n' "$OUT" | grep -oE '"name": "[a-z0-9_]+"' | sed -E 's/"name": "([^"]+)"/\1/' | sort -u | paste -sd', ' -)"
  FINGERPRINT="validation-error:${CHECKS:-unknown}"
  MESSAGE="⚠️ Observatory 데이터 갱신: 수집은 끝났지만 검증에 실패한 항목이 있습니다${CHECKS:+ (${CHECKS})}
데이터베이스와 가격은 최신이고, 시트 게시만 보류했습니다. 자세한 내용: /health"
elif [ "$RC" -ne 0 ]; then
  # pnpm closes every failed run with its own ELIFECYCLE line, which names no cause.
  ERR="$(printf '%s\n' "$OUT" | grep -iE 'error|failed|refusing' | grep -v ELIFECYCLE | tail -1)"
  # Keyed on the failing step, not the error text: the text carries paths and
  # temp-dir names that differ every run, which would re-alert forever.
  STEP="$(printf '%s\n' "$OUT" | grep -oE '^== [a-z:-]+ ==' | tail -1 | tr -d '= ')"
  FINGERPRINT="failed:${RC}:${STEP:-unknown}"
  MESSAGE="⚠️ Observatory 데이터 갱신 실패 (rc=${RC}${STEP:+, 단계: ${STEP}}) — ${ERR:-logs/refresh-cron.log 를 확인하세요}
가격 갱신이 여기서 멈췄습니다. 08:00 브리핑과 13:30 트레이딩 리뷰는 마지막으로 저장된 값을 씁니다."
elif [ -n "$VALIDATION" ] && [ "$PASSED" != "$TOTAL" ]; then
  FINGERPRINT="validation:${PASSED}/${TOTAL}:${MISSING}"
  MESSAGE="⚠️ Observatory 데이터 갱신은 끝났지만 검증 ${TOTAL}개 중 ${PASSED}개만 통과했습니다${MISSING:+ — 없는 자료: ${MISSING}}"
elif [ -n "$MISSING" ]; then
  FINGERPRINT="missing:${MISSING}"
  MESSAGE="⚠️ Observatory 데이터 갱신: 있어야 할 증권사 내보내기 파일이 없습니다 — ${MISSING}"
else
  FINGERPRINT="clean"
fi

# A refused or failed snapshot pull is its own fact, reported beside whatever the
# refresh did. Keyed on the exit code only: the reasons name symbols and counts
# that change from run to run, and would re-alert every six hours.
if [ "$SNAP_RC" -ne 0 ]; then
  SNAP_WHY="$(printf '%s\n' "$SNAP_OUT" | head -4)"
  SNAP_MSG="⚠️ Robinhood 스냅샷을 갱신하지 못해 이전 스냅샷을 썼습니다 (rc=${SNAP_RC}).
$SNAP_WHY"
  if [ "$FINGERPRINT" = "clean" ]; then
    FINGERPRINT="snapshot:$SNAP_RC"
    MESSAGE="$SNAP_MSG"
  else
    FINGERPRINT="$FINGERPRINT|snapshot:$SNAP_RC"
    MESSAGE="$MESSAGE
$SNAP_MSG"
  fi
fi

STATE_FILE="${OBSERVATORY_REFRESH_STATE:-$HOME/.config/stock-portfolio-observatory/refresh-cron-state}"
PREV=""
FIRST_RUN=1
if [ -r "$STATE_FILE" ]; then
  PREV="$(cat "$STATE_FILE" 2>/dev/null)"
  FIRST_RUN=0
fi

if [ "$FINGERPRINT" != "$PREV" ]; then
  if [ "$FINGERPRINT" = "clean" ]; then
    # Not on a first run: "back to clean" about a system nobody was told was broken
    # is a message that says nothing, delivered at install time.
    [ "$FIRST_RUN" -eq 0 ] && echo "✅ Observatory 데이터 갱신이 다시 정상입니다. 모든 검증을 통과했습니다."
  else
    printf '%s\n' "$MESSAGE"
  fi
fi

# A state file that cannot be written costs repeat alerts, not a missed one —
# failing here would turn a noise problem into a silence problem.
mkdir -p "$(dirname "$STATE_FILE")" 2>/dev/null || true
printf '%s\n' "$FINGERPRINT" > "$STATE_FILE".tmp-$$ 2>/dev/null &&
  mv -f "$STATE_FILE".tmp-$$ "$STATE_FILE" 2>/dev/null || true

exit 0
