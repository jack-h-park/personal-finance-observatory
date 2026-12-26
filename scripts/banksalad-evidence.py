"""Attach reviewed BankSalad observations to existing KRW spending rows.

A source that opts in to BankSalad spending (its pointer carries `spendingFrom`) also turns the
account's BankSalad rows from that day on into ledger rows: there is no issuer file for it, so
BankSalad is the record. Rows on or before the last day of the account's one-time imports are
never inserted, so those are not repeated, and anything this cannot classify stays held.
"""
import argparse
from collections import defaultdict
from contextlib import closing
from datetime import date, datetime, timedelta
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import re
import sqlite3

reader_path = Path(__file__).with_name('read-spending-workbooks.py')
spec = importlib.util.spec_from_file_location('workbook_reader', reader_path)
reader = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reader)


def digest(data):
    return sha256(data).hexdigest()


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()


def checked(condition, reason):
    if not condition:
        raise ValueError(reason)


def read(path):
    return json.loads(path.read_bytes())


def observations(workbook, binding, start, end):
    records = {}
    with workbook.open('rb') as stream:
        book = reader.load_workbook(stream, read_only=True, data_only=True, keep_links=False)
        try:
            for number, values in reader.sheet(book, '가계부 내역', reader.BANKSALAD_COLUMNS):
                raw, _, kind, _, _, description, amount, currency, method, _ = values
                day = raw.date() if isinstance(raw, datetime) else raw
                checked(isinstance(day, date) and start <= day.isoformat() <= end, 'invalid_banksalad_period')
                if method == binding['bankSaladPaymentMethod'] and kind in ('지출', '이체') and currency == 'KRW':
                    checked(isinstance(description, str), 'invalid_banksalad_row')
                    amount = reader.integer(amount)
                    if amount and (kind == '지출' or amount < 0):
                        records[number] = dict(day=day.isoformat(), amount=amount, kind=kind, description=description)
        finally:
            book.close()
    return records


SPENDING_SOURCE = 'offline-banksalad-spending'
# How far BankSalad may move a row's date and still leave the same merchant and amount recognisable.
MOVED_DAYS = 3


def spending_rows(workbook, binding, start, end):
    """Every row of the account's payment label, with its type and category, for BankSalad spending."""
    rows = {}
    with workbook.open('rb') as stream:
        book = reader.load_workbook(stream, read_only=True, data_only=True, keep_links=False)
        try:
            for number, values in reader.sheet(book, '가계부 내역', reader.BANKSALAD_COLUMNS):
                raw, _, kind, category, _, description, amount, currency, method, _ = values
                day = raw.date() if isinstance(raw, datetime) else raw
                checked(isinstance(day, date) and start <= day.isoformat() <= end, 'invalid_banksalad_period')
                if method != binding['bankSaladPaymentMethod']:
                    continue
                rows[number] = dict(day=day.isoformat(), amount=reader.integer(amount or 0), kind=kind,
                                    category=category, currency=currency,
                                    description=description.strip() if isinstance(description, str) else '')
        finally:
            book.close()
    return rows


def classify(item):
    """The ledger kind for a BankSalad row, 'skip' for money in that is not spending, or a hold reason."""
    if item['currency'] != 'KRW':
        return 'held', 'unsupported_currency'
    if not item['amount'] or not item['description']:
        return 'held', 'unsupported_banksalad_row'
    if item['kind'] == '지출':
        if not reader.merchant_name(item['description']):
            return 'held', 'unsupported_banksalad_row'
        return ('purchase', None) if item['amount'] < 0 else ('refund', None)
    if item['kind'] == '이체':
        if item['category'] == '내계좌이체':
            return 'own_transfer', None
        if item['category'] == '카드대금':
            return 'card_payment', None
        # Money in from someone else is not spending; money out to someone may be.
        return ('skip', None) if item['amount'] > 0 else ('held', 'unclassified_transfer')
    if item['kind'] == '수입':
        return 'skip', None
    return 'held', 'unsupported_banksalad_row'


def issuer_fee_id(account, description):
    """(reference, source_id, transaction_id) when the description is a bank's remittance fee, else None."""
    ref = re.fullmatch(r'당발송금수수료\(Ref No: ([A-Za-z0-9]+)\)', description)
    if not ref:
        return None
    source_id = digest(encode([account, ref[1]]))
    return ref[1], source_id, digest(encode(['offline-banksalad-issuer-fee', account, source_id]))


def possibly_changed(item, missing):
    """Whether a row may be an edited copy of a `missing` ledger row."""
    name = reader.merchant_name(item['description'])
    for row in missing:
        same_day = row['day'] == item['day']
        if same_day and row['amount'] == item['amount']:
            return True
        if reader.merchant_name(row['description']) != name:
            continue
        apart = abs((date.fromisoformat(row['day']) - date.fromisoformat(item['day'])).days)
        if row['amount'] == item['amount'] and apart <= MOVED_DAYS:
            return True
        if same_day and (row['amount'] > 0) == (item['amount'] > 0):
            return True
    return False


def row_keys(rows, account):
    """Each row's (source_id, transaction_id). Identical rows are told apart by their order in the file."""
    occurrence = defaultdict(int)
    keys = {}
    for number in sorted(rows):
        item = rows[number]
        signature = (account, item['day'], item['amount'], reader.merchant_name(item['description']))
        occurrence[signature] += 1
        source_id = digest(encode([*signature, occurrence[signature]]))
        keys[number] = source_id, digest(encode([SPENDING_SOURCE, account, source_id]))
    return keys


def owner_exclusions(db, account):
    """What the owner excluded for the account: row ids, and (day, amount) of exclusions without one.

    An exclusion made before holds carried an observationKey names its row only by day and amount.
    """
    if not db.execute("SELECT 1 FROM sqlite_master WHERE name='spending_owner_exclusion'").fetchone():
        return set(), set()
    ids, unnamed = set(), set()
    for identity, decision in db.execute(
            'SELECT identity,decision FROM spending_owner_exclusion WHERE account_id=?', (account,)):
        ids.add(identity)
        hold = json.loads(decision)['hold']
        if hold.get('source') == 'banksalad' and not hold.get('observationKey'):
            unnamed.add((hold.get('date'), hold.get('amountMinor')))
    return ids, unnamed


def plan_spending(db, rows, binding, since, links, fees, window):
    """New ledger rows from BankSalad alone, from `since` and after the account's one-time imports.

    Returns the rows to insert and the held rows. A hold carries its row's id, so a later export
    lists it once, or drops it once the row is decided.
    """
    account = binding['accountId']
    ledger = [{**json.loads(payload), 'id': key, 'source': source, 'sourceId': source_id, 'day': day, 'amount': amount}
              for key, source, source_id, day, amount, payload in db.execute(
                  "SELECT id,source,source_id,posted_date,amount_minor,payload FROM spending_transaction "
                  "WHERE account_id=? AND currency='KRW'", (account,))]
    # BankSalad's own inserts do not move the cutoff: a later export may add rows dated before them.
    latest = max((row['day'] for row in ledger
                  if row['source'] not in (SPENDING_SOURCE, 'offline-banksalad-issuer-fee')), default='')
    existing = {row['id']: row for row in ledger}
    keys = row_keys(rows, account)
    # Inserted earlier, dated inside this export and no longer in it: the export may hold an edited copy.
    # A row dated just before the export may have been moved into it.
    earliest = (date.fromisoformat(window[0]) - timedelta(days=MOVED_DAYS)).isoformat()
    present = {key for _, key in keys.values()} | set(links.values())
    missing = [row for row in ledger if row['source'] == SPENDING_SOURCE and row['id'] not in present
               and earliest <= row['day'] <= window[1]]
    purchases = [row for row in ledger if row['kind'] == 'purchase' and row['sourceId']]
    refunded = {row['relatedSourceId'] for row in ledger if row['kind'] == 'refund' and row.get('relatedSourceId')}
    excluded, excluded_unnamed = owner_exclusions(db, account)
    spend, holds = {}, []

    def hold(number, reason):
        item = rows[number]
        holds.append(held(number, item) | dict(reason=reason, observationKey=keys[number][1],
                                               description=item['description'][:240]))

    # Money out first within a day, so an export listing newest first still links a cancellation.
    for number in sorted(rows, key=lambda number: (rows[number]['day'], rows[number]['amount'] > 0, number)):
        item = rows[number]
        if number in links or number in fees or item['day'] < since:
            continue
        source_id, key = keys[number]
        if key in existing:
            # An earlier export already inserted it.
            links[number] = key
            continue
        fee = issuer_fee_id(account, item['description'])
        posted = fee and existing.get(fee[2])
        # A fee posted through an earlier review. Money the other way is a reversal, classified like any row.
        if posted and (item['amount'] > 0) == (posted['amount'] > 0):
            if (item['day'], item['amount']) == (posted['day'], posted['amount']):
                links[number] = fee[2]
            else:
                hold(number, 'possible_changed_row')
            continue
        kind, reason = classify(item)
        if kind == 'skip':
            continue
        if kind != 'held' and item['day'] <= latest:
            kind, reason = 'held', 'on_or_before_ledger_end'
        related = None
        if kind == 'refund':
            name = reader.merchant_name(item['description'])
            candidates = [row for row in purchases if row['amount'] == -item['amount'] and row['day'] <= item['day']
                          and reader.merchant_name(row['description']) == name and row['sourceId'] not in refunded]
            if len(candidates) == 1:
                related = candidates[0]['sourceId']
            else:
                kind, reason = 'held', 'unlinked_cancellation'
        if kind != 'held' and possibly_changed(item, missing):
            kind, reason = 'held', 'possible_changed_row'
        # Without a row id, every row of that day and amount may be the one the owner excluded.
        if kind != 'held' and (key in excluded or (item['day'], item['amount']) in excluded_unnamed):
            kind, reason = 'held', 'owner_excluded'
        if kind == 'held':
            hold(number, reason)
            continue
        txn = dict(accountId=account, postedDate=item['day'], transactionDate=item['day'],
                   description=item['description'][:1000], amountMinor=item['amount'], currency='KRW', kind=kind,
                   sourceId=source_id, originalCurrency=None, originalAmountMinor=None,
                   relatedSourceId=related, transferRef=None)
        spend[number] = key, txn
        if related:
            refunded.add(related)
        if kind == 'purchase':
            purchases.append(dict(id=key, **txn, day=item['day'], amount=item['amount']))
    return spend, holds


def exact_key(row):
    return (row['day'], row['amount'], reader.merchant_name(row['description']))


def held(row, record):
    return dict(workbook='banksalad', row=row, reason='unconfirmed_match',
                fingerprint=dict(postedDate=record['day'], amountMinor=record['amount']))


def plan(records, transactions, binding, review):
    links = {}
    used_targets = set()
    explicit = review.get('links', [])
    checked(isinstance(explicit, list) and len(explicit) <= len(records), 'invalid_banksalad_review')
    for item in explicit:
        target = item['transactionId']
        rows = item['rows']
        checked(target in transactions and target not in used_targets and isinstance(rows, list) and rows and
                len(set(rows)) == len(rows) and all(type(row) is int and row in records and row not in links for row in rows),
                'invalid_banksalad_review')
        txn = transactions[target]
        basis = item['basis']
        checked(sum(records[row]['amount'] for row in rows) == txn['amount'], 'banksalad_amount_mismatch')
        if basis == 'issuer_aggregate':
            checked(binding['product'] == 'card' and len(rows) > 1 and txn['amount'] < 0 and
                    all(records[row]['kind'] == '지출' and records[row]['amount'] < 0 for row in rows),
                    'invalid_banksalad_aggregate')
        else:
            checked(basis == 'issuer_row' and len(rows) == 1 and
                    records[rows[0]]['day'] == txn['day'], 'banksalad_date_mismatch')
        for row in rows:
            links[row] = target
        used_targets.add(target)

    if binding['matchExact']:
        by_merchant, by_ledger = defaultdict(list), defaultdict(list)
        reviewed_fees = {item['row'] for item in review.get('issuerFees', [])}
        for row, item in records.items():
            if item['kind'] == '지출' and row not in reviewed_fees:
                by_merchant[exact_key(item)].append(row)
        for target, item in transactions.items():
            by_ledger[exact_key(item)].append(target)
        for key, rows in by_merchant.items():
            if (len(rows) == len(by_ledger[key]) == 1 and key[2] and rows[0] not in links
                    and by_ledger[key][0] not in used_targets):
                links[rows[0]] = by_ledger[key][0]
    holds = [held(row, item) for row, item in records.items()
             if row not in links and item['kind'] == '지출' and binding['showUnmatched']]
    return links, holds


def plan_fees(db, records, binding, review, links):
    """Require a separately reviewed bank-origin fee reference for any new expense."""
    fees = {}
    account = binding['accountId']
    for item in review.get('issuerFees', []):
        number = item['row']
        checked(type(number) is int and number in records and number not in fees and number not in links,
                'invalid_issuer_fee')
        row = records[number]
        fee = issuer_fee_id(account, row['description'])
        checked(binding['product'] == 'bank' and row['kind'] == '지출' and row['amount'] < 0 and fee and
                item == dict(row=number, date=row['day'], amountMinor=row['amount'], reference=fee[0]),
                'invalid_issuer_fee')
        _, source_id, key = fee
        txn = dict(accountId=account, postedDate=row['day'], transactionDate=row['day'],
                   description='Outbound remittance fee', amountMinor=row['amount'], currency='KRW',
                   kind='purchase', sourceId=source_id, originalCurrency=None, originalAmountMinor=None,
                   relatedSourceId=None, transferRef=None)
        checked(all(key != other[0] for other in fees.values()), 'duplicate_issuer_fee')
        candidates = db.execute("""SELECT id,payload FROM spending_transaction
            WHERE account_id=? AND posted_date=? AND currency='KRW' AND amount_minor=?""",
            (account, row['day'], row['amount'])).fetchall()
        if candidates:
            if len(candidates) == 1:
                prior_id, payload = candidates[0]
                prior = json.loads(payload)
                if ((prior_id == key and prior == txn) or (prior['kind'] == 'purchase' and
                        reader.merchant_name(prior['description']) == reader.merchant_name(row['description']))):
                    links[number] = prior_id
            # Competing transactions leave the workbook row held.
            continue
        if not db.execute('SELECT id FROM spending_transaction WHERE id=?', (key,)).fetchone():
            fees[number] = key, txn
    return fees


def run(ledger, directory, binding_path, apply_token):
    pointer = read(directory / 'pointer.json')
    binding = read(binding_path)
    checked(set(binding) == {'accountId', 'bankSaladPaymentMethod', 'product', 'matchExact', 'showUnmatched'}
            and re.fullmatch(r'[A-Za-z][A-Za-z0-9_-]{0,79}', binding['accountId'])
            and isinstance(binding['bankSaladPaymentMethod'], str) and binding['bankSaladPaymentMethod']
            and binding['product'] in ('card', 'bank') and type(binding['matchExact']) is bool
            and type(binding['showUnmatched']) is bool, 'invalid_banksalad_binding')
    since = pointer.get('spendingFrom')
    checked(since is None or (isinstance(since, str) and date.fromisoformat(since).isoformat() == since),
            'invalid_spending_from')
    # BankSalad spending is the one case with no issuer original: BankSalad is the record.
    checked(pointer.get('issuerFile') in ('issuer.xlsx', 'issuer.xls', 'issuer.pdf') or
            (pointer.get('issuerFile') is None and since is not None and 'issuerSha256' not in pointer),
            'invalid_issuer_file')
    inputs = [(binding_path, 'bindingSha256'), (directory / 'banksalad.xlsx', 'bankSaladSha256')]
    if pointer.get('issuerFile'):
        inputs.append((directory / pointer['issuerFile'], 'issuerSha256'))
    for name, checksum in inputs:
        checked(digest(name.read_bytes()) == pointer[checksum], 'workbook_input_changed')
    review_path = directory / 'decisions.json'
    review = read(review_path) if review_path.is_file() else {'links': []}
    checked(set(review) <= {'links', 'issuerFees', 'bankSaladSha256', 'issuerSha256'} and
            (not review_path.is_file() or all(review.get(k) == pointer.get(k) for k in ('bankSaladSha256', 'issuerSha256'))),
            'banksalad_review_input_changed')
    records = observations(directory / 'banksalad.xlsx', binding, pointer['from'], pointer['to'])
    db_uri = ledger.as_uri() + ('?mode=rw' if apply_token else '?mode=ro')
    with closing(sqlite3.connect(db_uri, uri=True)) as db, db:
        db.execute('PRAGMA foreign_keys=ON')
        if apply_token:
            db.execute('BEGIN IMMEDIATE')
        checked(db.execute("SELECT 1 FROM spending_transaction WHERE account_id=? AND currency='KRW' LIMIT 1",
                           (binding['accountId'],)).fetchone(), 'unknown_account')
        generation = db.execute('SELECT count(*) FROM spending_batch').fetchone()[0]
        transactions = {key: dict(day=day, amount=amount, description=json.loads(payload)['description'])
                        for key, day, amount, payload in db.execute('''
                            SELECT id,posted_date,amount_minor,payload FROM spending_transaction
                            WHERE account_id=? AND currency='KRW'
                              AND json_extract(payload,'$.kind') IN ('purchase', 'refund')
                              AND posted_date BETWEEN ? AND ?
                        ''', (binding['accountId'], pointer['from'], pointer['to']))}
        links, holds = plan(records, transactions, binding, review)
        fees = plan_fees(db, records, binding, review, links)
        rows = {} if since is None else spending_rows(directory / 'banksalad.xlsx', binding,
                                                      pointer['from'], pointer['to'])
        keys = row_keys(rows, binding['accountId'])
        if since is not None:
            # The same identity a BankSalad spending hold carries, so a later export lists the row once.
            holds = [item | dict(observationKey=keys[item['row']][1], description=rows[item['row']]['description'][:240])
                     for item in holds]
        spend, spend_holds = ({}, []) if since is None else plan_spending(
            db, rows, binding, since, links, fees, (pointer['from'], pointer['to']))
        # A row BankSalad spending inserted or held is no longer an unmatched observation.
        decided = set(fees) | set(links) | set(spend) | {item['row'] for item in spend_holds}
        holds = [item for item in holds if item['row'] not in decided] + spend_holds
        holds.sort(key=lambda item: item['row'])
        added = {**fees, **spend}
        batch = digest(encode([pointer, review]))
        token = digest(encode([str(ledger), generation, batch, sorted(transactions.items()), links, holds, fees,
                               sorted(spend.items())]))
        totals = [dict(currency='KRW', addedPurchaseMinor=str(sum(
            -row['amountMinor'] for _, row in added.values() if row['kind'] in ('purchase', 'fee', 'refund'))))]
        result = dict(status='preview', reviewToken=token, inserted=len(added), matched=len(set(links.values())),
                      evidenceLinked=len(links), issues=[], held=holds, totals=totals)
        if since is not None:
            # Every row that nothing holds is decided, so an earlier hold on it no longer waits.
            waiting = {item['row'] for item in holds}
            result['resolvedKeys'] = [key for number, (_, key) in keys.items() if number not in waiting]
            result['accountListed'] = bool(rows)
            # No row carries the payment label although the ledger has BankSalad rows on these days:
            # the label was probably renamed, or the account is no longer connected.
            result['accountMissing'] = not rows and db.execute(
                "SELECT 1 FROM spending_transaction WHERE account_id=? AND source=? AND posted_date BETWEEN ? AND ? LIMIT 1",
                (binding['accountId'], SPENDING_SOURCE, pointer['from'], pointer['to'])).fetchone() is not None
        if spend:
            result['reviewRows'] = [dict(date=row['postedDate'], amount=row['amountMinor'],
                                         description=row['description'][:240], kind=row['kind'])
                                    for _, (_, row) in sorted(spend.items())]
        exists = db.execute("SELECT 1 FROM sqlite_master WHERE name='spending_banksalad_batch'").fetchone()
        if exists and db.execute('SELECT 1 FROM spending_banksalad_batch WHERE id=?', (batch,)).fetchone():
            return {**result, 'status': 'already_applied', 'inserted': 0, 'matched': 0, 'evidenceLinked': 0,
                    'held': [], 'totals': []}
        if not apply_token:
            return result
        checked(token == apply_token, 'stale_preview')
        db.execute('''CREATE TABLE IF NOT EXISTS spending_banksalad_batch (
            id TEXT PRIMARY KEY, account_id TEXT NOT NULL, pointer TEXT NOT NULL, review TEXT NOT NULL)''')
        db.execute('''CREATE TABLE IF NOT EXISTS spending_banksalad_evidence (
            batch_id TEXT NOT NULL REFERENCES spending_banksalad_batch(id), row_number INTEGER NOT NULL,
            transaction_id TEXT REFERENCES spending_transaction(id), reason TEXT,
            CHECK ((transaction_id IS NULL) <> (reason IS NULL)),
            PRIMARY KEY (batch_id,row_number))''')
        db.execute('INSERT INTO spending_banksalad_batch VALUES (?,?,?,?)',
                   (batch, binding['accountId'], encode(pointer).decode(), encode(review).decode()))
        source = SPENDING_SOURCE if spend else 'offline-banksalad-issuer-fee' if fees else 'offline-banksalad-evidence'
        evidence = encode(dict(pointer=pointer, review=review))
        record_hash = digest(evidence)
        archive = ledger.parent.parent / 'records/spending'
        archive.mkdir(parents=True, exist_ok=True)
        record = archive / (record_hash + '.json')
        if record.exists():
            checked(record.read_bytes() == evidence, 'archived_evidence_changed')
        else:
            with record.open('xb') as stream:
                stream.write(evidence)
        db.execute('INSERT INTO spending_batch VALUES (?,?,?,?,?,?,?,?,?)',
                   (batch, source, pointer['from'], pointer['to'], record_hash, record.name,
                   'banksalad-spending-v1' if spend else 'banksalad-reviewed-evidence-v1',
                   len(added) + len(links), datetime.now().isoformat()))
        for row, (key, item) in sorted(added.items()):
            db.execute('INSERT INTO spending_transaction VALUES (?,?,?,?,?,?,?,?)',
                       (key, SPENDING_SOURCE if row in spend else 'offline-banksalad-issuer-fee', item['accountId'],
                        item['postedDate'], 'KRW', item['amountMinor'], item['sourceId'], encode(item).decode()))
        db.executemany('INSERT INTO spending_observation VALUES (?,?,?)',
                       [(batch, row, target) for row, target in links.items()] +
                       [(batch, row, key) for row, (key, _) in added.items()])
        db.executemany('INSERT INTO spending_banksalad_evidence VALUES (?,?,?,?)',
                       [(batch, row, target, None) for row, target in links.items()] +
                       [(batch, row, key, None) for row, (key, _) in added.items()] +
                       [(batch, item['row'], None, item['reason']) for item in holds])
        return {**result, 'status': 'applied'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('ledger', type=Path)
    parser.add_argument('directory', type=Path)
    parser.add_argument('binding', type=Path)
    parser.add_argument('--apply-token')
    args = parser.parse_args()
    print(json.dumps(run(args.ledger, args.directory, args.binding, args.apply_token), ensure_ascii=False))
