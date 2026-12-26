#!/usr/bin/env python3
"""Hermes cron `--no-agent --script` entrypoint: say once what happened to each BankSalad mail.

Reads the record scripts/banksalad-mail.py keeps and prints one line per mail outcome not yet
announced. Hermes delivers stdout to Telegram and empty stdout is silence. The lines are fixed
text: only the export's period varies, and nothing else of a mail or this machine is printed.
What was said is kept in mail-notice.json beside the record.

Exits 1 in the run that says the record is unreadable, and whenever that memory cannot be used.
Later runs with the same unreadable record are silent: the mail step rewrites it. While that step
is enabled, the spending health check reports a mailbox that was not read for 24 hours, and an
unreadable record at once when config.json is older than that. It reports nothing while the step
is off.

Installed into ~/.hermes/profiles/finance-ops/scripts/ by deploy/hermes/install-cron.sh.
"""
import json
import os
import sys
import tempfile
import time
from datetime import date, datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

PACIFIC = ZoneInfo("America/Los_Angeles")
STUDIO_ROOT = (Path.home() / "workspace/data/financial-records/outputs"
               / "personal-finance-observatory/state/spending-pipeline/studio-v1")
DAY = 24 * 3600
KEEP_DAYS = 90

RECEIVED = "뱅크샐러드 받음{period}. 새 거래가 있으면 Data Ops에 표시됩니다."
DUPLICATE = "뱅크샐러드 자료가 이미 있습니다{period}."
LINES = {
    "received": RECEIVED,
    "duplicate": DUPLICATE,
    "password_rejected": "뱅크샐러드 암호가 다릅니다. 같은 암호로 다시 내보내 주세요.",
    "invalid_attachment": "뱅크샐러드 첨부 파일을 읽지 못했습니다. 앱에서 다시 내보내 주세요.",
    "unverified": "뱅크샐러드 주소로 온 메일의 서명을 확인하지 못해 열지 않았습니다.",
}
UNREADABLE = "⚠️ 뱅크샐러드 메일 기록을 읽지 못했습니다"


def seconds(stamp):
    return datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp()


def period_of(record):
    """': start~end' when both are ISO dates, otherwise nothing."""
    try:
        start, end = record["start"], record["end"]
        if any(date.fromisoformat(day).isoformat() != day for day in (start, end)):
            return ""
    except (KeyError, TypeError, ValueError):
        return ""
    return f": {start}~{end}"


def load_memory(path):
    """What was said before. `recentOnly` marks a memory lost to damage."""
    try:
        memory = json.loads(path.read_bytes())
        if not isinstance(memory["announced"], dict):
            raise ValueError
        return memory
    except FileNotFoundError:
        return {"announced": {}, "unverifiedDay": None}
    except (OSError, ValueError, KeyError, TypeError):
        return {"announced": {}, "unverifiedDay": None, "recentOnly": True}


def save_memory(path, memory):
    """Complete or absent, and for its owner alone."""
    # The prefix is one the mail step removes when a killed run leaves the file behind.
    with tempfile.NamedTemporaryFile("w", prefix=".banksalad-mail-", dir=path.parent, delete=False) as temp:
        pending = Path(temp.name)
        try:
            json.dump(memory, temp)
            temp.flush()
            os.fsync(temp.fileno())
            os.replace(pending, path)
        finally:
            pending.unlink(missing_ok=True)


def read_records(path):
    """The mail records; None when there is no state yet. Raises when it cannot be read."""
    try:
        state = json.loads(path.read_bytes())
    except FileNotFoundError:
        return None
    if state["schemaVersion"] != 1:
        raise ValueError
    return list(state["mails"].values())


def notice_key(mail, outcome, record):
    """What a line is remembered by. A wrong password counts once for each password that was stored."""
    stored = record.get("credentials") if outcome == "password_rejected" else None
    return f"{mail}:{outcome}" if stored is None else f"{mail}:{outcome}:{stored}"


def announce(records, memory, now):
    """The lines to print, marking in `memory` what they and the silent cases cover."""
    announced = memory["announced"]
    recent_only = memory.pop("recentOnly", False)
    stamp = datetime.fromtimestamp(now, timezone.utc).isoformat(timespec="seconds")
    today = datetime.fromtimestamp(now, PACIFIC).date().isoformat()

    usable = []
    for record in records:
        try:
            received = None if record.get("receivedAt") is None else seconds(record["receivedAt"])
            mail, outcome = record["mail"], record["outcome"]
            if isinstance(mail, str) and outcome in LINES:
                usable.append((received, mail, outcome, record))
        except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
            continue
    usable.sort(key=lambda item: (item[0] is None, item[0] or 0))

    # One mail can be found twice, or judged again under another password. Both are settled from what was
    # said before this run and what this run found, so the order of the records does not matter.
    before = {}
    for key in announced:
        mail, _, rest = key.partition(":")
        before.setdefault(mail, set()).add(rest.split(":")[0])
    found = {}
    for _, mail, outcome, _ in usable:
        found.setdefault(mail, set()).add(outcome)

    lines = []
    for received, mail, outcome, record in usable:
        key = notice_key(mail, outcome, record)
        if key in announced:
            continue
        said_before = before.get(mail, set())
        if outcome == "duplicate":
            known = bool(said_before or found[mail] - {"duplicate"})
        elif outcome in ("password_rejected", "invalid_attachment"):
            # Its workbook is here, so it must not be asked for again.
            known = bool(said_before & {"received", "duplicate"}) or "received" in found[mail]
        else:
            known = False
        announced[key] = stamp
        if known or recent_only and (received is None or now - received > DAY):
            continue
        if outcome == "unverified":
            if memory.get("unverifiedDay") == today:
                continue
            memory["unverifiedDay"] = today
        lines.append(LINES[outcome].format(period=period_of(record)))

    held = {record["mail"] for record in records
            if isinstance(record, dict) and isinstance(record.get("mail"), str)}
    for key, said in list(announced.items()):
        try:
            expired = now - seconds(said) > KEEP_DAYS * DAY
        except (AttributeError, TypeError, ValueError, OverflowError):
            expired = True
        if expired and key.partition(":")[0] not in held:
            del announced[key]
    return lines


def run(root, now):
    """The lines to print and the exit code. The memory is saved before this returns."""
    path = root / "mail-notice.json"
    memory = load_memory(path)
    before = json.dumps(memory)
    try:
        records = read_records(root / "mail-intake.json")
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        if memory.get("unreadable"):
            return [], 0
        save_memory(path, {**memory, "unreadable": True})
        return [UNREADABLE], 1
    if records is None:
        return [], 0
    memory.pop("unreadable", None)
    lines = announce(records, memory, now)
    if json.dumps(memory) != before:
        save_memory(path, memory)
    return lines, 0


def main():
    """The exit code. No error's own text is shown: Hermes would send it, paths and all."""
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        lines, code = run(STUDIO_ROOT, time.time())
        for line in lines:
            print(line, flush=True)
        return code
    except Exception:
        return 1


if __name__ == "__main__":
    code = main()
    # Not sys.exit: flushing a stdout that already failed would print a traceback.
    sys.stderr.flush()
    os._exit(code)
