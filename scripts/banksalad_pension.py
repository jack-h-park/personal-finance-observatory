"""Write a pension account's holdings snapshot from the monthly 뱅크샐러드 workbook.

A pension account whose broker offers no balance export was captured by hand from
its app. The 뱅크샐러드 export downloaded every month for the spending review
already lists the same figures, so the inbox run writes the snapshot from it. The
workbook itself is not filed here: it belongs to the spending review.

WHICH ACCOUNT. The workbook prints no account number and no account type, so
nothing in it says a row is a pension. The account map does: a `pensionAccounts`
entry with `"bankSaladCash": "<상품명>"` is read, and no other account ever is.
Funds are the 5.투자현황 rows under the entry's `institution`; cash is the one
3.재무현황 row with that 상품명, which prints no institution. A row that is not a
펀드 could belong to another account at the same institution, so it stops the
snapshot rather than being guessed into it.

WHAT DATE. The day the export was made, from the workbook's own properties in
local time. 뱅크샐러드 prints no valuation date, and an account it has stopped
refreshing keeps its old figures: figures identical to the newest earlier
snapshot are therefore not written again under a later date.
"""

import csv
import io
import os
import re
import unicodedata
import warnings
import zipfile
from datetime import datetime, timezone

STATUS_SHEET = "뱅샐현황"
HEADER = ["type", "name", "ticker", "quantity", "cost_krw", "value_krw"]
CASH_NAME = "원화현금"
SECTION_RE = re.compile(r"^\d+\.\S")
CREATED_RE = re.compile(rb"<dcterms:created[^>]*>\s*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?Z?\s*<")


def clean(value):
    return unicodedata.normalize("NFC", value).strip() if isinstance(value, str) else value


def status_rows(path):
    """Rows of the status sheet, or None when this is not a 뱅크샐러드 workbook."""
    if path.suffix.lower() != ".xlsx":
        return None
    try:
        import openpyxl

        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            book = openpyxl.load_workbook(path, read_only=True, data_only=True)
        try:
            if STATUS_SHEET not in [clean(name) for name in book.sheetnames]:
                return None
            sheet = next(s for s in book.worksheets if clean(s.title) == STATUS_SHEET)
            return [[clean(value) for value in row] for row in sheet.iter_rows(values_only=True)]
        finally:
            book.close()
    except Exception:  # encrypted, or not a workbook: some other detector's file
        return None


def exported_on(path):
    """The local day the workbook was made, or None.

    Read from the file rather than from openpyxl, which fills a missing creation
    time with the current one.
    """
    try:
        with zipfile.ZipFile(path) as archive:
            found = CREATED_RE.search(archive.read("docProps/core.xml"))
    except (KeyError, OSError, zipfile.BadZipFile):
        return None
    if not found:
        return None
    made = datetime.fromisoformat(found.group(1).decode()).replace(tzinfo=timezone.utc)
    return made.astimezone().date()


def section(rows, title, *labels):
    """The section's rows as tuples of the named columns, up to its total row."""
    start = next((i for i, row in enumerate(rows) if title in row), None)
    if start is None:
        raise ValueError(f"the workbook has no {title} section")
    columns, found = None, []
    for row in rows[start + 1:]:
        if any(isinstance(value, str) and SECTION_RE.match(value) for value in row):
            break
        if columns is None:
            if all(label in row for label in labels):
                columns = [row.index(label) for label in labels]
        elif any(value in ("총계", "총자산") for value in row):
            break
        else:
            found.append(tuple(row[c] if c < len(row) else None for c in columns))
    if columns is None:
        raise ValueError(f"{title} has no {' / '.join(labels)} header")
    return found


def won(value, what):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0:
        raise ValueError(f"{what} is not a usable amount")
    return round(value)


def snapshot_csv(rows, institution, cash_name):
    """The snapshot as CSV text. Raises ValueError with the reason when it cannot be complete."""
    products = []
    for kind, broker, name, cost, value in section(rows, "5.투자현황", "투자상품종류", "금융사", "상품명", "투자원금", "평가금액"):
        if broker != institution:
            continue
        if kind != "펀드":
            raise ValueError(f"a {institution} row is {kind}, not a 펀드, and the workbook does not say which account it is in")
        products.append(["FUND", name, "", "", won(cost, "a 투자원금"), won(value, "a 평가금액")])
    if not products:
        raise ValueError(f"5.투자현황 has no 펀드 row for {institution}")
    cash = [amount for name, amount in section(rows, "3.재무현황", "상품명", "금액") if name == cash_name]
    if len(cash) != 1:
        raise ValueError(f"3.재무현황 has {len(cash)} rows named {cash_name}, expected one")
    amount = won(cash[0], f"the {cash_name} 금액")
    products.append(["CASH", CASH_NAME, "", "", amount, amount])
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(HEADER)
    writer.writerows(products)
    return out.getvalue()


def write_snapshots(path, entries, directory, dry_run):
    """Output lines for one inbox file; empty when it is not a 뱅크샐러드 workbook or no account is marked."""
    marked = [e for e in entries if e.get("bankSaladCash") and e.get("token") and not e.get("retiredOn")]
    rows = status_rows(path) if marked else None
    if rows is None:
        return []
    made = exported_on(path)
    lines = []
    for entry in marked:
        token = entry["token"]
        try:
            if made is None:
                raise ValueError("the workbook does not say when it was exported")
            body = snapshot_csv(rows, entry.get("institution"), entry["bankSaladCash"])
        except ValueError as reason:
            lines.append(f"{path.name} — {token} snapshot NOT written: {reason}")
            continue
        name = f"{token}-holdings-{made:%Y%m%d}.csv"
        if (directory / name).exists():
            lines.append(f"{path.name} — {token} already has a snapshot for {made}, left alone")
            continue
        # The date is the only part after the token, so names sort by date.
        dated = re.compile(re.escape(token) + r"-holdings-\d{8}\.csv")
        earlier = sorted(p for p in directory.glob("*.csv") if dated.fullmatch(p.name) and p.name < name)
        if earlier and earlier[-1].read_text(encoding="utf-8-sig") == body:
            lines.append(f"{path.name} — {token} snapshot NOT written: the figures equal {earlier[-1].name}, "
                         "so 뱅크샐러드 has not refreshed the account since")
            continue
        if not dry_run:
            directory.mkdir(parents=True, exist_ok=True)
            temp = directory / f".{name}.part"
            temp.write_text(body, encoding="utf-8")
            os.replace(temp, directory / name)
        lines.append(f"{path.name} → pension/{name} (as of the export day; the workbook stays)")
    return lines
