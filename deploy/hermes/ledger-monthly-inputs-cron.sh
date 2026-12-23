#!/usr/bin/env bash
# ledger-monthly-inputs-cron.sh — Hermes cron `--no-agent --script` entrypoint.
#
# Which spending exports last month still needs, and how many batches wait for approval on
# Data Ops. Hermes delivers this script's STDOUT to Telegram; empty stdout is a week with
# nothing owed. Weekly and without a memory of having asked, for the reason
# observatory-coverage-cron.sh gives: a file nobody downloaded does not clear itself.
#
# Exit 1 only when the check could not be made (no checkout, an unreadable or stale input).
# Work owed is not a failure.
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
cd "$REPO" 2>/dev/null || { echo "⚠️ 가계부 월간 자료: $REPO 로 이동하지 못했습니다"; exit 1; }
for _f in scripts/ledger-monthly-inputs.ts node_modules/.bin/tsx; do
  [ -f "$_f" ] || { echo "⚠️ 가계부 월간 자료: $REPO/$_f 가 없습니다"; exit 1; }
done

# The script reports its own failures on stdout. A crash before it can speak must not be
# a silent exit, so an empty failure gets a line here.
OUT="$(node_modules/.bin/tsx scripts/ledger-monthly-inputs.ts 2>/dev/null)"
RC=$?
[ -n "$OUT" ] && printf '%s\n' "$OUT"
[ "$RC" -ne 0 ] && [ -z "$OUT" ] && echo "⚠️ 가계부 월간 자료: 확인 스크립트가 실행되지 않았습니다 (exit $RC)"
exit "$RC"
