#!/usr/bin/env python3
"""Hermes cron `--no-agent --script` entrypoint: is spending collection working?

Checks the SimpleFIN collector, the review runner's heartbeat and outcome per source, the
SnapTrade fallback captures, whether BankSalad still lists each account it feeds, and, when the
BankSalad mail step is on, whether the mailbox was read within 24 hours. Exits 1 with the failing
source names on stderr, 0 otherwise.
Prints operational names only, never financial data or paths.

A batch that waits for approval is not a fault, however long it waits. It is an owner to-do,
and ledger-monthly-inputs repeats it every week. Counting it here kept this check red for days
at a time, which hid whatever else it would have reported.

Installed into ~/.hermes/profiles/finance-ops/scripts/ by deploy/hermes/install-cron.sh.
"""
import json
import sys
import time
from datetime import date, datetime, time as clock_time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

PACIFIC = ZoneInfo("America/Los_Angeles")
MAX_PROVIDER_LAG_DAYS = 4
STUDIO_ROOT = (Path.home() / "workspace/data/financial-records/outputs"
               / "personal-finance-observatory/state/spending-pipeline/studio-v1")


def mail_unread(root, now):
    """Whether the mailbox was not read for 24 hours.

    They count from the last change to the configuration when that is later than the last read, so
    a step that was just turned on, for the first time or again, gets that long first.
    """
    changed = (root / "config.json").stat().st_mtime
    try:
        last = json.loads((root / "mail-intake.json").read_text())["lastSuccess"]
    except (OSError, ValueError, KeyError, TypeError, RecursionError):
        last = None
    if last is None:
        return now - changed > 24 * 3600
    try:
        read = datetime.fromisoformat(last.replace("Z", "+00:00")).timestamp()
    except (ValueError, TypeError, AttributeError, OverflowError):
        return True
    return read - now > 300 or now - max(read, changed) > 24 * 3600


def evaluate(root, now):
    failures = []
    try:
        config = json.loads((root / "config.json").read_text())
        sources = config["sources"]
        simplefin = [key for key, value in sources.items() if "simplefinConfig" in value]
        fallback = [key for key, value in sources.items() if value.get("kind") == "snaptrade-fallback"]
        if not simplefin:
            raise ValueError("no collector sources")
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return ["spending monitor configuration unavailable"]
    status_root = root / "bank/runtime/simplefin/live/status"
    for source in simplefin:
        try:
            status = json.loads((status_root / (source + ".json")).read_text())
            if status["status"] != "success":
                failures.append(source + ": collection failed")
                continue
            observed = datetime.fromisoformat(status["attemptedAt"].replace("Z", "+00:00"))
            age = now - observed.timestamp()
            if not -300 <= age <= 26 * 3600:
                failures.append(source + ": collection timestamp stale or invalid")
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            failures.append(source + ": collection status unavailable")

    review_path = root / "status.json"
    try:
        review = json.loads(review_path.read_text())
        if not -300 <= now - review_path.stat().st_mtime <= 90 * 60:
            failures.append("spending review: heartbeat stale")
        elif review["status"] == "published":
            # A tick that recovers an interrupted publication returns its receipt.
            pass
        elif review["status"] != "checked":
            failures.append("spending review: preview or publication failed")
        else:
            outcomes = review["sources"]
            for source in (*simplefin, *fallback):
                item = outcomes.get(source, {})
                outcome = item.get("status")
                if outcome not in ("awaiting_review", "already_published", "published",
                                   "already_applied", "no_posted_activity", "covered_by_primary"):
                    failures.append(source + ": spending review could not process source")
                if outcome == "awaiting_review":
                    try:
                        waiting = datetime.fromisoformat(item["awaitingSince"])
                        if now - waiting.timestamp() < -300:
                            failures.append(source + ": approval wait timestamp invalid")
                    except (KeyError, ValueError, TypeError):
                        failures.append(source + ": approval wait timestamp unavailable")

            local_now = datetime.fromtimestamp(now, PACIFIC)
            today = local_now.date()
            expected_capture = today if local_now.time() >= clock_time(11, 30) else today - timedelta(days=1)
            for source in fallback:
                capture = outcomes.get(source, {}).get("capture", {})
                try:
                    through = date.fromisoformat(capture["through"])
                    synced = date.fromisoformat(capture["providerSyncDay"])
                    if not expected_capture <= through <= today:
                        failures.append(source + ": fallback capture stale")
                    if not 0 <= (through - synced).days <= MAX_PROVIDER_LAG_DAYS:
                        failures.append(source + ": fallback provider data stale")
                except (KeyError, ValueError, TypeError):
                    failures.append(source + ": fallback status unavailable")
        # The runner closes such an export by itself, so nothing waits in the approval queue to show it.
        for source, item in (review.get("sources") or {}).items():
            if item.get("status") == "account_missing":
                failures.append(source + ": account missing from the BankSalad export")
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        failures.append("spending review: status unavailable")
    mail = config.get("mailIntake")
    if isinstance(mail, dict) and mail.get("enabled") is True and mail_unread(root, now):
        failures.append("banksalad mail: not read for 24 hours")
    return failures


if __name__ == "__main__":
    issues = evaluate(STUDIO_ROOT, time.time())
    if issues:
        print("Observatory health: " + "; ".join(issues), file=sys.stderr)
        sys.exit(1)
