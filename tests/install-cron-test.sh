#!/usr/bin/env bash
# Behaviour test for deploy/hermes/install-cron.sh.
#
# Runs the real installer against a throwaway $HOME whose Hermes interpreter is a
# stub that records every call and keeps a tiny job table, so nothing touches a real
# profile. It pins the four things the installer must do on any ops host:
#   1. gate on the ~/.hermes/role marker, never on the account name;
#   2. refuse to guess a delivery target;
#   3. create every job PAUSED, and notice when a pause did not take;
#   4. carry no private chat id in the tree.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALLER="$HERE/../deploy/hermes/install-cron.sh"
JOBS=(observatory-health observatory-refresh observatory-close-refresh rebalance-monthly rebalance-triggers rebalance-notify)
FINANCE_JOBS=(observatory-coverage ledger-monthly-inputs observatory-spending-health banksalad-mail-notice card-reminders)
FAIL=0
ACCOUNT="$(id -un)"   # expanded up front: a substitution inside a check's arguments would clobber $?

check() { # <description> <condition-exit-status>
  if [[ "$2" -eq 0 ]]; then echo "ok   - $1"; else echo "FAIL - $1"; FAIL=1; fi
}

new_home() {
  TEST_HOME="$(mktemp -d)"
  mkdir -p "$TEST_HOME/.hermes/hermes-agent/venv/bin"
  export FAKE_LOG="$TEST_HOME/calls.log" FAKE_STATE="$TEST_HOME/jobs.txt"
  : > "$FAKE_LOG"; : > "$FAKE_STATE"
  cat > "$TEST_HOME/.hermes/hermes-agent/venv/bin/python" <<'STUB'
#!/usr/bin/env bash
# stand-in for `python -m hermes_cli.main [--profile P] <args>`
shift 2
[[ "${1:-}" == "--profile" ]] && { echo "$2 $*" >> "$FAKE_LOG.profiles"; shift 2; }
echo "$*" >> "$FAKE_LOG"
case "${1:-} ${2:-}" in
  "cron list")
    while read -r name state; do
      printf '  0123abcd%s [%s]\n    Name:      %s\n    Schedule:  x\n\n' "${#name}" "$state" "$name"
    done < "$FAKE_STATE" ;;
  "cron create")
    name=""; prev=""
    for a in "$@"; do [[ "$prev" == "--name" ]] && name="$a"; prev="$a"; done
    echo "$name active" >> "$FAKE_STATE" ;;
  "cron pause")
    [[ -n "${FAKE_PAUSE_NOOP:-}" ]] || sed -i.bak "s/^$3 active/$3 paused/" "$FAKE_STATE" ;;
esac
exit 0
STUB
  chmod +x "$TEST_HOME/.hermes/hermes-agent/venv/bin/python"
}

run_installer() { HOME="$TEST_HOME" HERMES_REAL_HOME="" "$@" "$INSTALLER" ${ARGS[@]+"${ARGS[@]}"} >"$TEST_HOME/out.log" 2>&1; }

set_role() { mkdir -p "$TEST_HOME/.hermes"; printf '%s\n' "$1" > "$TEST_HOME/.hermes/role"; }
created() { grep -c '^cron create' "$FAKE_LOG"; }

unset TRADER_CRON_DELIVER FINANCE_OPS_CRON_DELIVER

# 1. the role marker gates the host, the account name does not
new_home; ARGS=(local)
run_installer env; rc=$?
[[ $rc -ne 0 && "$(created)" -eq 0 ]]; check "no role marker: refuses, creates nothing" $?
grep -q "ops-host-only" "$TEST_HOME/out.log"; check "no role marker: message names the marker" $?

new_home; ARGS=(local); set_role imac
run_installer env; rc=$?
[[ $rc -ne 0 && "$(created)" -eq 0 ]]; check "role other than ops: refuses" $?

new_home; ARGS=(local); set_role ops
run_installer env; rc=$?
[[ $rc -eq 0 && "$(created)" -eq "${#JOBS[@]}" ]]; check "role ops under account '$ACCOUNT': installs" $?

# 2. the delivery target is required, from an argument or the environment
new_home; ARGS=(); set_role ops
run_installer env; rc=$?
[[ $rc -ne 0 && "$(created)" -eq 0 ]]; check "no target: refuses, creates nothing" $?

new_home; ARGS=(); set_role ops
run_installer env TRADER_CRON_DELIVER=telegram:1:2; rc=$?
[[ $rc -eq 0 ]] && ! grep '^cron create' "$FAKE_LOG" | grep -Evq -- '--deliver telegram:1:2( |$)'
check "TRADER_CRON_DELIVER supplies the target" $?

new_home; ARGS=(local); set_role ops
run_installer env TRADER_CRON_DELIVER=telegram:1:2; rc=$?
[[ $rc -eq 0 ]] && ! grep '^cron create' "$FAKE_LOG" | grep -Evq -- '--deliver local( |$)'
check "an argument wins over TRADER_CRON_DELIVER" $?

# 3. every job ends paused; a pause that did not take is an error
new_home; ARGS=(local); set_role ops
run_installer env; rc=$?
[[ $rc -eq 0 ]] && ! grep -q ' active$' "$FAKE_STATE" && [[ "$(wc -l < "$FAKE_STATE")" -eq "${#JOBS[@]}" ]]
check "every job is left paused" $?

run_installer env; rc=$?
[[ $rc -eq 0 && "$(created)" -eq "${#JOBS[@]}" ]]; check "second run: paused jobs are found, not created again" $?

new_home; ARGS=(local); set_role ops
run_installer env FAKE_PAUSE_NOOP=1; rc=$?
[[ $rc -ne 0 ]] && grep -q "not paused" "$TEST_HOME/out.log"; check "a pause that exits 0 without effect fails the run" $?

# the refresh runs every six hours, matching the live job and the README
new_home; ARGS=(local); set_role ops
run_installer env
grep '^cron create' "$FAKE_LOG" | grep -- '--name observatory-refresh' | grep -Fq -- '0 */6 * * *'
check "observatory-refresh is created on the six-hourly schedule" $?

grep '^cron create' "$FAKE_LOG" | grep -- '--name observatory-close-refresh ' | grep -Fq -- '10 13 * * 1-5'
check "observatory-close-refresh is created weekdays at 13:10, before the 13:30 review" $?

# the rebalance jobs carry their schedules, and the helper they source is installed beside them
grep '^cron create' "$FAKE_LOG" | grep -- '--name rebalance-monthly' | grep -Fq -- '30 9 1-7 * 1'
check "rebalance-monthly is created on the first-week Monday schedule" $?
grep '^cron create' "$FAKE_LOG" | grep -- '--name rebalance-triggers' | grep -Fq -- '15 10 * * *'
check "rebalance-triggers is created daily at 10:15" $?
grep '^cron create' "$FAKE_LOG" | grep -- '--name rebalance-notify' | grep -Fq -- '*/30 * * * *'
check "rebalance-notify is created every 30 minutes" $?
[[ -f "$TEST_HOME/.hermes/profiles/trader/scripts/rebalance-lib.sh" ]]
check "rebalance-lib.sh is installed beside the wrappers" $?

# the finance-ops jobs: skipped out loud until the profile and its target exist, and the
# installer never creates the profile itself
[[ ! -e "$TEST_HOME/.hermes/profiles/finance-ops" && "$(grep -c '^skipped job' "$TEST_HOME/out.log")" -eq "${#FINANCE_JOBS[@]}" ]]
check "no finance-ops profile: its jobs are skipped and the profile is not created" $?

new_home; ARGS=(local); set_role ops; mkdir -p "$TEST_HOME/.hermes/profiles/finance-ops"
run_installer env; rc=$?
[[ $rc -eq 0 && "$(created)" -eq "${#JOBS[@]}" ]] && grep -q "FINANCE_OPS_CRON_DELIVER is not set" "$TEST_HOME/out.log"
check "finance-ops profile without a target: its jobs are skipped with the reason" $?

new_home; ARGS=(telegram:1:2); set_role ops; mkdir -p "$TEST_HOME/.hermes/profiles/finance-ops"
run_installer env FINANCE_OPS_CRON_DELIVER=telegram:3:4; rc=$?
[[ $rc -eq 0 && "$(created)" -eq $(( ${#JOBS[@]} + ${#FINANCE_JOBS[@]} )) ]] && ! grep -q ' active$' "$FAKE_STATE"
check "finance-ops profile with a target: its jobs are created, paused" $?
OK=0
for job in "${FINANCE_JOBS[@]}"; do
  grep -q "^finance-ops .*cron create --name $job " "$FAKE_LOG.profiles" || OK=1
  grep -q "^trader .*cron create --name $job " "$FAKE_LOG.profiles" && OK=1
done
check "each finance-ops job is created under finance-ops and not under trader" $OK
grep -- '--name ledger-monthly-inputs ' "$FAKE_LOG" | grep -F -- '5 10 * * 6' | grep -q -- '--deliver telegram:3:4 '
check "ledger-monthly-inputs is weekly and uses the finance-ops target" $?
grep -- '--name card-reminders ' "$FAKE_LOG" | grep -F -- '0 8 * * *' | grep -q -- '--deliver telegram:3:4 '
check "card-reminders is daily at 08:00 and uses the finance-ops target" $?
grep -- '--name observatory-spending-health ' "$FAKE_LOG" | grep -q -- '--deliver local '
check "observatory-spending-health delivers locally" $?
grep -- '--name banksalad-mail-notice ' "$FAKE_LOG" | grep -F -- '*/30 * * * *' | grep -q -- '--deliver telegram:3:4 '
check "banksalad-mail-notice runs every 30 minutes and uses the finance-ops target" $?
[[ -f "$TEST_HOME/.hermes/profiles/finance-ops/scripts/banksalad-mail-notice.py" ]]
check "banksalad-mail-notice.py is installed in the finance-ops scripts" $?
grep -- '--name observatory-refresh ' "$FAKE_LOG" | grep -q -- '--deliver telegram:1:2 '
check "trader jobs keep the trader target" $?

# 4. no chat id in the tree
! grep -rEq 'telegram:-?[0-9]{6,}' "$INSTALLER"; check "installer carries no chat id" $?

exit "$FAIL"
