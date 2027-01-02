#!/usr/bin/env bash
# ledger-mcp.sh — the stdio MCP server the finance-ops Hermes profile starts to read the
# household ledger. Read-only; see scripts/ledger-mcp.ts.
#
# Standard output belongs to the protocol, so every failure here goes to standard error.

set -uo pipefail

REPO="${OBSERVATORY_REPO:-$HOME/workspace/code/core/jackhpark-stock-observatory}"

# Same PATH rule as observatory-health-cron.sh: the app toolchain directory is
# listed last so its node wins.
for _d in "$HOME/.local/bin" /opt/homebrew/bin /usr/local/bin "$HOME/.local/app-toolchain/bin"; do
  [ -d "$_d" ] && case ":$PATH:" in *":$_d:"*) ;; *) PATH="$_d:$PATH";; esac
done
export PATH="$PATH:/usr/bin:/bin:/usr/sbin:/sbin"
unset _d

# The published ledger is read only in production mode.
export NODE_ENV=production

# cd into the repo so the script picks up .env.local, where the data root is set.
cd "$REPO" 2>/dev/null || { echo "ledger-mcp: cannot enter $REPO" >&2; exit 1; }
for _f in scripts/ledger-mcp.ts node_modules/.bin/tsx; do
  [ -f "$_f" ] || { echo "ledger-mcp: $REPO/$_f is missing" >&2; exit 1; }
done

exec node_modules/.bin/tsx scripts/ledger-mcp.ts "$@"
