"""Recognize Chase exports and reconcile them against a read-only spending ledger."""
from collections import Counter
from contextlib import closing
import csv
from datetime import datetime, timedelta
from decimal import Decimal
from io import BytesIO, StringIO
import re
import sqlite3

CHASE_HEADER = ['Transaction Date', 'Post Date', 'Description', 'Category', 'Type', 'Amount', 'Memo']


def cents(value):
    decimal = Decimal(value.replace(',', '')) * 100
    if not decimal.is_finite() or decimal != decimal.to_integral_value() or abs(decimal) > 2**53 - 1:
        raise ValueError('invalid_issuer_amount')
    return int(decimal)


def chase_csv(filename, data, accounts):
    name = re.fullmatch(r'Chase(\d{4})_Activity_\d{8}\.csv', filename, re.IGNORECASE) or \
        re.fullmatch(r'chase-card-activity-(\d{4})-\d{8}-\d{8}\.csv', filename, re.IGNORECASE)
    if not name or name[1] not in accounts:
        return None
    reader = csv.DictReader(StringIO(data.decode('utf-8-sig'), newline=''))
    if reader.fieldnames != CHASE_HEADER:
        raise ValueError('invalid_chase_csv')
    rows = []
    for index, row in enumerate(reader, 2):
        if None in row or not row['Description'] or not row['Type']:
            raise ValueError('invalid_chase_csv')
        posted = datetime.strptime(row['Post Date'], '%m/%d/%Y').date()
        activity = datetime.strptime(row['Transaction Date'], '%m/%d/%Y').date()
        if activity > posted:
            raise ValueError('invalid_chase_csv_dates')
        rows.append(dict(row=index, postedDate=posted.isoformat(), transactionDate=activity.isoformat(),
                         description=row['Description'].strip(), kind=row['Type'], amountMinor=cents(row['Amount'])))
    return accounts[name[1]], rows


def chase_summary(text, accounts):
    suffixes = set(re.findall(r'(?:X{4}\s+){3}(\d{4})\b', text))
    if len(suffixes) != 1 or not suffixes <= accounts.keys():
        return None
    window = re.search(r'^Opening/Closing Date (\d\d/\d\d/\d\d) - (\d\d/\d\d/\d\d)$', text, re.M)
    if not window:
        return None
    start, end = [datetime.strptime(x, '%m/%d/%y').date() for x in window.groups()]
    if start > end or (end - start).days > 62:
        raise ValueError('invalid_statement_window')
    def amount(label):
        [match] = re.findall(r'^' + re.escape(label) + r' ([+-]?)\$([\d,]+\.\d{2})$', text, re.M)
        return cents(''.join(match))
    initial, final = amount('Previous Balance'), amount('New Balance')
    purchases = amount('Purchases')
    movements = purchases + sum(amount(label) for label in ('Payment, Credits', 'Cash Advances', 'Balance Transfers',
                                                               'Fees Charged', 'Interest Charged'))
    if purchases < 0 or initial + movements != final:
        raise ValueError('statement_totals_do_not_balance')
    return dict(accountId=accounts[next(iter(suffixes))], start=start.isoformat(), end=end.isoformat(),
                purchasesMinor=purchases)


def reconcile(path, filename, ledger, accounts):
    with closing(sqlite3.connect(ledger.as_uri()+'?mode=ro', uri=True)) as db:
        if path.suffix == '.csv':
            parsed = chase_csv(filename, path.read_bytes(), accounts)
            if not parsed:
                return None
            account, rows = parsed
            landed = db.execute("""SELECT posted_date, amount_minor, json_extract(payload,'$.description')
                FROM spending_transaction WHERE account_id=? AND currency='USD'""", (account,)).fetchall()
            def key(day, amount, desc):
                return day, amount, ' '.join(desc.casefold().split())
            known = Counter(key(*r) for r in landed)
            source = Counter(key(r['postedDate'],r['amountMinor'],r['description']) for r in rows)
            unmatched = [r for r in rows if known[key(r['postedDate'],r['amountMinor'],r['description'])]
                         != source[key(r['postedDate'],r['amountMinor'],r['description'])]]
            return dict(kind='chase_csv', accountId=account, matched=len(rows)-len(unmatched), review=unmatched)
        if path.suffix == '.pdf':
            import pdfplumber
            from pdfminer.pdfdocument import PDFPasswordIncorrect
            from pdfminer.pdfparser import PDFSyntaxError
            try:
                with pdfplumber.open(BytesIO(path.read_bytes())) as pdf:
                    if not pdf.pages or len(pdf.pages) > 20:
                        return None
                    summary = chase_summary(pdf.pages[0].extract_text() or '', accounts)
            except (PDFPasswordIncorrect, PDFSyntaxError) as error:
                raise ValueError('unsupported_statement') from error
            if summary:
                day = datetime.fromisoformat(summary['start']).date() - timedelta(days=1)
                [total] = db.execute("""SELECT coalesce(-sum(amount_minor),0) FROM spending_transaction
                    WHERE account_id=? AND currency='USD' AND posted_date>? AND posted_date<=?
                    AND json_extract(payload,'$.kind')='purchase'""",
                    (summary['accountId'],day.isoformat(),summary['end'])).fetchone()
                return dict(kind='chase_pdf', **summary, ledgerPurchasesMinor=total,
                            differenceMinor=summary['purchasesMinor']-total)
    return None
