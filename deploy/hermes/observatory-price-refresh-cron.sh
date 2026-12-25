#!/usr/bin/env bash
# observatory-price-refresh-cron.sh — Hermes cron `--no-agent --script` entrypoint for
# `pnpm refresh:prices --if-market-open`: FX and the price fetches, the ingest and the history
# backfill, about 25 seconds, without the statement extractors, Toss or the sheet publishes
# that make up most of a full refresh.
#
# Schedule it every thirty minutes (`*/30 * * * *`, the host's local time). The script itself
# decides whether a tracked market is open, in each exchange's own time zone, so daylight
# saving needs no cron arithmetic and outside the Korean and US sessions a run is a no-op.
# The full refresh (observatory-refresh-cron.sh) is unchanged and still runs every six hours.
#
# Hermes delivers this script's STDOUT verbatim to Telegram, so stdout is the alert channel
# and silence is the success state. A price run that fails once is usually one transient
# error from a price provider, and the next run is thirty minutes away, so the wrapper speaks
# only when two runs in a row failed, once, and once more when a run succeeds again.
# The messages are Korean, as in observatory-refresh-cron.sh.

set -uo pipefail

REPO="${OBSERVATORY_REPO:-$HOME/workspace/code/core/jackhpark-stock-observatory}"
LOG="$REPO/logs/refresh-prices-cron.log"
STATE_FILE="${OBSERVATORY_PRICE_REFRESH_STATE:-$HOME/.config/stock-portfolio-observatory/price-refresh-cron-state}"
STAMP="$(date '+%Y-%m-%d %H:%M:%S')"

# Same PATH and interpreter handling as observatory-refresh-cron.sh: Hermes cron starts with
# a minimal PATH, and the app toolchain directory has to win so native modules load.
for _d in "$HOME/.local/bin" /opt/homebrew/bin /usr/local/bin "$HOME/.local/app-toolchain/bin"; do
  [ -d "$_d" ] && case ":$PATH:" in *":$_d:"*) ;; *) PATH="$_d:$PATH";; esac
done
export PATH="$PATH:/usr/bin:/bin:/usr/sbin:/sbin"
unset _d

if [ -z "${STOCK_PYTHON_BIN:-}" ] && [ -x "$REPO/.venv/bin/python" ]; then
  export STOCK_PYTHON_BIN="$REPO/.venv/bin/python"
fi

if [ ! -f "$REPO/package.json" ]; then
  echo "⚠️ Observatory 가격 갱신: ${REPO} 에 저장소가 없습니다"
  exit 1
fi
cd "$REPO" || { echo "⚠️ Observatory 가격 갱신: ${REPO} 로 이동하지 못했습니다"; exit 1; }

mkdir -p "$(dirname "$LOG")"

OUT="$(pnpm refresh:prices --if-market-open 2>&1)"
RC=$?

# A run that did nothing is not a result: no market was open, or a full refresh held the lock.
# Neither says anything about whether prices can be fetched, so neither touches the state
# or the log (a no-op every half hour overnight would only bury the runs that did something).
if printf '%s\n' "$OUT" | grep -qE 'skipping this price run|another refresh is already running'; then
  exit 0
fi

{
  echo "=== $STAMP price refresh (rc=$RC) ==="
  printf '%s\n' "$OUT"
} >> "$LOG"

# Keep the log from growing without bound: past 2 MB, keep the last 4000 lines.
if [ "$(wc -c < "$LOG" 2>/dev/null || echo 0)" -gt 2097152 ]; then
  tail -n 4000 "$LOG" > "$LOG".tmp-$$ && mv -f "$LOG".tmp-$$ "$LOG"
fi

# State is "ok" or "fail:<consecutive failures>:<alerted 0|1>".
PREV="ok"
[ -r "$STATE_FILE" ] && PREV="$(cat "$STATE_FILE" 2>/dev/null)"
NEXT="ok"
if [ "$RC" -eq 0 ]; then
  case "$PREV" in
    fail:*:1) echo "✅ Observatory 가격 갱신이 다시 정상입니다." ;;
  esac
else
  COUNT=1; ALERTED=0
  case "$PREV" in
    fail:*) COUNT="$(printf '%s' "$PREV" | cut -d: -f2)"; ALERTED="$(printf '%s' "$PREV" | cut -d: -f3)"; COUNT=$((COUNT + 1)) ;;
  esac
  if [ "$COUNT" -ge 2 ] && [ "$ALERTED" -ne 1 ]; then
    STEP="$(printf '%s\n' "$OUT" | grep -oE '^== [a-z:-]+ ==' | tail -1 | tr -d '= ')"
    # pnpm closes every failed run with its own ELIFECYCLE line, which names no cause.
    ERR="$(printf '%s\n' "$OUT" | grep -iE 'error|failed|refusing' | grep -v ELIFECYCLE | tail -1)"
    echo "⚠️ Observatory 가격 갱신이 두 번 연속 실패했습니다${STEP:+ (단계: ${STEP})} — ${ERR:-logs/refresh-prices-cron.log 를 확인하세요}
가격은 마지막으로 성공한 값을 유지합니다. 6시간마다 도는 전체 갱신은 그대로 실행됩니다."
    ALERTED=1
  fi
  NEXT="fail:$COUNT:$ALERTED"
fi

# A state file that cannot be written costs a repeat alert, not a missed one.
mkdir -p "$(dirname "$STATE_FILE")" 2>/dev/null || true
printf '%s\n' "$NEXT" > "$STATE_FILE".tmp-$$ 2>/dev/null &&
  mv -f "$STATE_FILE".tmp-$$ "$STATE_FILE" 2>/dev/null || true

exit 0
