#!/usr/bin/env bash
# card-reminders-cron.sh — Hermes cron `--no-agent --script` entrypoint.
#
# Card credits, yearly opt-ins and awards about to lapse. Hermes delivers this script's STDOUT to
# Telegram; empty stdout is a day with nothing due. Daily, because each item is sent on fixed days
# before its deadline and a day that does not run sends nothing for that day.
#
# Exit 1 only when the check could not be made (no checkout, an unreadable input).
# Something being due is not a failure.
#
# Installed into ~/.hermes/profiles/finance-ops/scripts/ by deploy/hermes/install-cron.sh.

set -uo pipefail

REPO="${OBSERVATORY_REPO:-$HOME/workspace/code/core/jackhpark-stock-observatory}"

# Same PATH rule as observatory-health-cron.sh: the app toolchain directory is
# listed last so its node wins.
for _d in "$HOME/.local/bin" /opt/homebrew/bin /usr/local/bin "$HOME/.local/app-toolchain/bin"; do
  [ -d "$_d" ] && case ":$PATH:" in *":$_d:"*) ;; *) PATH="$_d:$PATH";; esac
done
export PATH="$PATH:/usr/bin:/bin:/usr/sbin:/sbin"
unset _d

# cd into the repo so the script picks up .env.local, where the data root is set.
cd "$REPO" 2>/dev/null || { echo "⚠️ 카드 혜택 알림: $REPO 로 이동하지 못했습니다"; exit 1; }
for _f in scripts/card-reminders.ts node_modules/.bin/tsx; do
  [ -f "$_f" ] || { echo "⚠️ 카드 혜택 알림: $REPO/$_f 가 없습니다"; exit 1; }
done

# The script reports its own failures on stdout. A crash before it can speak must not be
# a silent exit, so an empty failure gets a line here.
OUT="$(node_modules/.bin/tsx scripts/card-reminders.ts 2>/dev/null)"
RC=$?
[ -n "$OUT" ] && printf '%s\n' "$OUT"
[ "$RC" -ne 0 ] && [ -z "$OUT" ] && echo "⚠️ 카드 혜택 알림: 확인 스크립트가 실행되지 않았습니다 (exit $RC)"
exit "$RC"
