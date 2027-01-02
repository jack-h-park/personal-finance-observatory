#!/usr/bin/env python3
"""Review saved SimpleFIN runs and publish approved spending snapshots."""
import argparse
from collections import Counter
from decimal import Decimal
from contextlib import closing, contextmanager
from datetime import date, datetime, timedelta
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from urllib.parse import urlencode
import urllib.request
from zoneinfo import ZoneInfo

STORAGE = Path('private-data/personal-finance-offline/state/spending.sqlite')
HEX = re.compile(r'[0-9a-f]{64}')
RUN_ID = re.compile(r'[A-Za-z0-9][A-Za-z0-9_-]{0,100}')
# The outcomes scripts/banksalad-mail.py counts, and the errors it names.
MAIL_OUTCOMES = ('received', 'duplicate', 'ignored', 'unverified', 'password_rejected', 'invalid_attachment')
MAIL_ERRORS = ('mail_unavailable', 'invalid_credentials_file')
# Card debits that are not purchases: issuer charges and cash. They wait for review under any policy.
NOT_A_PURCHASE = re.compile(r'\b(INTEREST|FEES?|FINANCE CHARGE|CASH ADVANCE|BALANCE TRANSFER|LATE PAYMENT|ANNUAL MEMBERSHIP|'
                            r'ADJUSTMENT|PAYMENT)\b', re.IGNORECASE)


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode(value):
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':')) + '\n').encode()


def read(path):
    return json.loads(path.read_bytes())


def atomic(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
        stage = Path(handle.name)
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    try:
        os.replace(stage, path)
    finally:
        stage.unlink(missing_ok=True)


@contextmanager
def locked(path):
    with path.open('a') as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        yield


def db_at(path):
    return sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)


def clone(source, target):
    with tempfile.TemporaryDirectory(dir=target.parent) as directory:
        staged = Path(directory) / 'ledger.sqlite'
        with closing(db_at(source)) as old, closing(sqlite3.connect(staged)) as new:
            old.backup(new)
        os.replace(staged, target)


def published_hold(hold, account, currency, ingest_source):
    """A held row of a preview in the form the operating snapshot lists it."""
    fingerprint = hold.get('fingerprint', {})
    source = {'issuer': 'samsung', 'banksalad': 'banksalad'}.get(hold.get('workbook'), hold.get('source', 'simplefin'))
    item = dict(accountId=account, source=source, row=hold['row'], reason=hold['reason'],
                date=fingerprint.get('postedDate'), amountMinor=fingerprint.get('amountMinor'),
                currency=currency, ingestSource=ingest_source)
    for field in ('observationKey', 'description'):
        if hold.get(field):
            item[field] = hold[field]
    return item


def projection(before, after, published, account, expected_inserts, labels=None, currency='USD',
               source_key=None, reviewed_holds=None, resolved_keys=()):
    packet = json.loads(published)
    view = packet['snapshot']
    previous_holds = list(view['holds'])
    if source_key and reviewed_holds is not None:
        view['holds'] = [dict(hold) if isinstance(hold, dict) else hold for hold in previous_holds
                         if not isinstance(hold, dict) or
                         (hold.get('ingestSource') != source_key and hold.get('observationKey') not in resolved_keys)]
        for hold in reviewed_holds:
            item = published_hold(hold, account, currency, source_key)
            # Older reviewed snapshots may already surface this exact archived observation.
            identity = ('accountId', 'source', 'row', 'date', 'amountMinor', 'currency')
            existing = next((old for old in view['holds'] if item['date'] is not None and isinstance(old, dict) and
                (old['observationKey'] == item['observationKey'] if old.get('observationKey') and item.get('observationKey')
                 else all(old.get(k) == item[k] for k in identity))), None)
            if existing is None:
                view['holds'].append(item)
            elif item.get('observationKey'):
                existing.setdefault('observationKey', item['observationKey'])
    with closing(db_at(before)) as baseline, closing(db_at(after)) as staged:
        require(staged.execute('PRAGMA integrity_check').fetchone() == ('ok',), 'invalid_staged_ledger')
        require(not staged.execute('PRAGMA foreign_key_check').fetchall(), 'invalid_staged_references')
        old = dict(baseline.execute('SELECT id,payload FROM spending_transaction'))
        current = dict(staged.execute('SELECT id,payload FROM spending_transaction'))
        ids = {row['id'] for row in view['rows']}
        require(len(ids) == len(view['rows']) and ids == old.keys(), 'ledger_snapshot_diverged')
        for row in view['rows']:
            event = json.loads(old[row['id']])
            require(all(row[key] == event[key] for key in ('accountId', 'postedDate', 'currency', 'amountMinor', 'kind')),
                    'ledger_snapshot_diverged')
        require(all(current.get(tx) == payload for tx, payload in old.items()), 'existing_ledger_row_changed')
        added = sorted(current.keys() - old.keys())
        require(len(added) == expected_inserts, 'unexpected_insert_count')
        if not added and previous_holds == view['holds']:
            return published
        for tx in added:
            row = json.loads(current[tx])
            require(row['accountId'] == account and row['currency'] == currency, 'unexpected_insert_scope')
            view['rows'].append(dict(id=tx, accountId=account, postedDate=row['postedDate'],
                activityDate=(row.get('transactionDate') or row['postedDate']) if row['kind'] == 'purchase' else row['postedDate'],
                currency=currency, amountMinor=row['amountMinor'], kind=row['kind'], description=row['description']))
        view['coverage'] = [dict(zip(('accountId', 'currency', 'first', 'last', 'count'), row))
            for row in staged.execute('SELECT account_id,currency,min(posted_date),max(posted_date),count(*) '
                                      'FROM spending_transaction GROUP BY account_id,currency ORDER BY currency DESC,account_id')]
    for language, label in (labels or {}).items():
        require(language in ('en', 'ko') and isinstance(label, str) and label.strip(), 'invalid_account_label')
        packet['accounts'].setdefault(language, {}).setdefault(account, dict(label=label))
    packet['asOf'] = datetime.now(ZoneInfo('America/Los_Angeles')).date().isoformat()
    return encode(packet)


def no_posted_activity(result):
    return ('pendingIgnored' in result and result['status'] == 'preview' and not result['issues'] and
            not result['held'] and result['inserted'] == result['matched'] == 0)


def can_keep_holds(result):
    """Whether a batch may be approved with its held rows kept out of spending.

    A batch must add or link something, unless its source closes the exports that change nothing.
    There a waiting batch always changes the published holds, and refusing it would block the
    account's later exports for good.
    """
    return bool(result['inserted'] or result['matched'] or result.get('evidenceLinked') or
                result.get('approvableWithoutRows'))


def approve(root, run, token, keep_holds=False):
    require(RUN_ID.fullmatch(run) and HEX.fullmatch(token), 'invalid_approval')
    directory = root / 'runs' / run
    require(not (directory / 'rejected.json').is_file(), 'workbook_rejected')
    result = read(directory / 'preview.json')
    require(result['status'] == 'preview' and result['reviewToken'] == token, 'stale_review_token')
    require(not no_posted_activity(result), 'no_posted_activity')
    require(not result['issues'] and (not result['held'] or (
        keep_holds and result.get('keepHoldsAllowed') and can_keep_holds(result))), 'unresolved_review')
    receipt = dict(reviewToken=token)
    if result['held']:
        receipt['keptHolds'] = result['held']
    atomic(directory / 'approval.json', encode(receipt))


def cli(config, directory, apply_token=None):
    helper = {'banksalad-evidence': 'banksalad-evidence.py', 'us-evidence': 'spending-us-evidence.py'}.get(config.get('kind'))
    if helper:
        command = [config['workbookPython'], str(Path(config['checkout']) / 'scripts' / helper),
                   str(directory / STORAGE), str(directory), config['binding']]
        if config.get('kind') == 'us-evidence':
            command.append(config['accounts'])
        if apply_token:
            command.extend(['--apply-token', apply_token])
        result = subprocess.run(command, cwd=config['checkout'], capture_output=True, timeout=120)
        require(result.returncode == 0, 'reviewed_evidence_failed')
        return json.loads(result.stdout)
    command = [config['node'], config['tsx'], str(Path(config['checkout']) / 'scripts/import-spending.ts'),
               '--workspace', str(directory), '--accounts', config['accounts'], '--binding', config['binding']]
    if config.get('kind') == 'snaptrade-fallback':
        pointer = read(directory / 'pointer.json')
        provider = directory / 'provider.json'
        require(digest(Path(config['binding']).read_bytes()) == pointer['bindingSha256'] and
                digest(provider.read_bytes()) == pointer['providerSha256'], 'us_evidence_input_changed')
        command.extend(['--input', str(provider), '--snaptrade-fallback'])
        decisions = directory / 'snaptrade-decisions.json'
        if decisions.is_file():
            command.extend(['--snaptrade-decisions', str(decisions)])
    elif config.get('kind') == 'snaptrade-card':
        pointer = read(directory / 'pointer.json')
        for path, key in ((Path(config['binding']), 'bindingSha256'), (directory / 'provider.json', 'providerSha256'),
                          (directory / 'issuer.csv', 'issuerSha256')):
            require(digest(path.read_bytes()) == pointer[key], 'us_evidence_input_changed')
        command.extend(['--input', str(directory / 'provider.json'), '--chase-csv', str(directory / 'issuer.csv'),
                        '--from', pointer['from'], '--to', pointer['to']])
    elif config.get('kind') == 'workbook':
        pointer = read(directory / 'pointer.json')
        require(digest(Path(config['binding']).read_bytes()) == pointer['bindingSha256'], 'workbook_binding_changed')
        for name, key in (('issuer.xlsx', 'issuerSha256'), ('banksalad.xlsx', 'bankSaladSha256')):
            require(digest((directory / name).read_bytes()) == pointer[key], 'workbook_input_changed')
        command.extend(['--input', str(directory / 'issuer.xlsx'), '--banksalad', str(directory / 'banksalad.xlsx'),
                        '--from', pointer['from'], '--to', pointer['to']])
        if pointer.get('issuerWindow') is True:
            command.append('--issuer-window')
    else:
        command.extend(['--input', str(directory / 'pointer.json'), '--simplefin-config', config['simplefinConfig'],
                        '--connector-repo', config['connectorRepo']])
        decisions = directory / 'decisions.json'
        if not decisions.is_file():
            decisions = directory / 'carried-decisions.json'
        if decisions.is_file():
            command.extend(['--decisions', str(decisions)])
    if apply_token:
        command.extend(['--apply', '--review-token', apply_token])
    env = os.environ.copy()
    if config.get('workbookPython'):
        env['STOCK_PYTHON_BIN'] = config['workbookPython']
    result = subprocess.run(command, cwd=config['checkout'], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            timeout=120, env=env)
    require(result.returncode == 0, 'spending_cli_failed')
    return json.loads(result.stdout)


def public_check(url, candidate, previous):
    def verify(url_to_check, marker):
        request = urllib.request.Request(url_to_check, headers={
            'User-Agent': 'spending-publication-check', 'Cookie': 'jhp_lang=en',
        })
        with urllib.request.urlopen(request, timeout=15) as response:
            require(response.status == 200 and 'no-store' in response.headers.get('Cache-Control', ''),
                    'live_route_unavailable')
            require(marker in response.read(), 'live_spending_data_missing')

    verify(url, b'id="spending-lead"')
    rows = json.loads(candidate)['snapshot']['rows']
    earlier = {row['id'] for row in json.loads(previous)['snapshot']['rows']}
    added = [row for row in rows if row['id'] not in earlier]
    probes = added or [max(rows, key=lambda row: row['activityDate'])]
    for row in probes:
        query = urlencode(dict(view='transactions', account=row['accountId'], transaction=row['id'],
                               month=row['activityDate'][:7], kinds='all', period='24'))
        verify(url + '?' + query, b'Selected transaction')


def receive(snapshot, expected, body, check):
    require(HEX.fullmatch(expected), 'invalid_previous_hash')
    candidate = json.loads(body)
    require(candidate['version'] == 1 and isinstance(candidate['snapshot']['rows'], list), 'invalid_publication')
    journal_path = snapshot.parent / '.daily-publish.pending.json'
    backup_path = snapshot.parent / '.daily-publish.previous'
    with locked(snapshot.parent / '.daily-publish.lock'):
        prior = snapshot.read_bytes()
        if journal_path.is_file():
            journal = read(journal_path)
            backup = backup_path.read_bytes()
            require(digest(backup) == journal['parent'], 'receiver_backup_changed')
            if digest(prior) == journal['candidate']:
                try:
                    verify_publication(snapshot, prior, backup, check)
                except Exception:
                    if snapshot.read_bytes() == backup:
                        journal_path.unlink()
                    raise
            else:
                require(digest(prior) == journal['parent'], 'operating_snapshot_changed')
            journal_path.unlink()
        if prior == body:
            check(body, prior)
            require(snapshot.read_bytes() == body, 'operating_snapshot_changed')
            return dict(snapshotSha256=digest(body), unchanged=True)
        require(digest(prior) == expected, 'operating_snapshot_changed')
        atomic(backup_path, prior)
        atomic(journal_path, encode(dict(parent=expected, candidate=digest(body))))
        require(snapshot.read_bytes() == prior, 'operating_snapshot_changed')
        atomic(snapshot, body)
        try:
            verify_publication(snapshot, body, prior, check)
        except Exception:
            if snapshot.read_bytes() == prior:
                journal_path.unlink()
            raise
        journal_path.unlink()
        return dict(snapshotSha256=digest(body), unchanged=False)


def verify_publication(snapshot, candidate, prior, check):
    try:
        check(candidate, prior)
        require(snapshot.read_bytes() == candidate, 'operating_snapshot_changed')
    except Exception:
        if snapshot.read_bytes() == candidate:
            atomic(snapshot, prior)
        raise


def publish(config, expected, candidate):
    result = subprocess.run([*config['publishCommand'], expected], input=candidate,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=240)
    require(result.returncode == 0, 'operating_publication_failed')
    receipt = json.loads(result.stdout)
    require(receipt['snapshotSha256'] == digest(candidate), 'operating_receipt_mismatch')
    return receipt


def finish(root, config, run, pending):
    directory = root / 'runs' / run
    candidate = (directory / 'snapshot.json').read_bytes()
    require(digest(candidate) == pending['snapshotSha256'], 'prepared_snapshot_changed')
    require(digest((directory / STORAGE).read_bytes()) == pending['ledgerSha256'], 'prepared_ledger_changed')
    with closing(db_at(directory / STORAGE)) as ledger:
        require(ledger.execute('PRAGMA integrity_check').fetchone() == ('ok',), 'invalid_prepared_ledger')
    if 'evidenceSha256' in pending:
        applied_evidence(directory, pending['evidenceSha256'])
    receipt = publish(config, pending['parentSnapshotSha256'], candidate)
    atomic(root / 'current.json', encode(dict(run=run)))
    atomic(directory / 'published.json', encode({**pending, **receipt}))
    return dict(status='published', run=run, **receipt)


def recover(root, config, runs, active):
    for directory in sorted(runs.iterdir()):
        journal = directory / 'prepared.json'
        if journal.is_file() and not (directory / 'published.json').is_file():
            pending = read(journal)
            require(active in (directory.name, pending['parentRun']), 'prepared_parent_changed')
            return finish(root, config, directory.name, pending)
    return None


def collect_snaptrade_fallback(config, runs, key):
    now = datetime.now(ZoneInfo('America/Los_Angeles'))
    pointer = Path(config['pointer'])
    status_path = pointer.with_suffix('.capture.json')
    capture = config['fallbackCapture']
    prior = read(status_path) if status_path.is_file() else {}
    through = now.date()
    if prior.get('through') == through.isoformat():
        return prior
    if now.hour < 10 or (now.hour == 10 and now.minute < 15):
        return prior
    previous = date.fromisoformat(prior['through']) if prior else through
    start = max(date.fromisoformat(capture['from']), min(through, previous) - timedelta(days=30))
    result = subprocess.run([config['node'], '--env-file', capture['credentials'],
                             str(Path(config['checkout']) / 'scripts/collect-spending-snaptrade.mjs'),
                             config['connectorRepo'], config['binding'], start.isoformat(), through.isoformat()],
                            capture_output=True, timeout=120)
    require(result.returncode == 0, 'snaptrade_card_collection_failed')
    snapshot = json.loads(result.stdout)
    require(snapshot['through'] == through.isoformat() and snapshot['from'] == start.isoformat(),
            'snaptrade_card_collection_window_changed')
    status = dict(through=through.isoformat(), posted=len(snapshot['data']), pending=snapshot['pending'],
                  providerSyncDay=snapshot['providerSyncDay'])
    if snapshot['data']:
        # Compare economic content across captures. A repeated capture leaves
        # approvals and the pinned batch intact.
        binding_hash = digest(Path(config['binding']).read_bytes())
        identity = digest(encode([binding_hash, snapshot['account']['id'], snapshot['data']]))
        run = 'snaptrade-' + key + '-' + identity[:32]
        require(RUN_ID.fullmatch(run), 'invalid_run_id')
        directory = runs / run
        directory.mkdir(exist_ok=True)
        provider = directory / 'provider.json'
        if not provider.is_file():
            atomic(provider, encode(snapshot))
        atomic(pointer, encode(dict(runId=run, connectionKey=key, bindingSha256=binding_hash,
                                    providerSha256=digest(provider.read_bytes()))))
    atomic(status_path, encode(status))
    return status


def tick_mail_intake(root, config):
    """Place the workbooks BankSalad mailed where the inbox scan finds them.

    Never raises: a passing network fault must not raise an alert every tick, and the health check
    reports a lasting one. Only known names and counts of the step's output reach the report.
    """
    outcomes = {}
    try:
        result = subprocess.run([config['workbookPython'], str(Path(config['checkout']) / 'scripts/banksalad-mail.py'),
                                 'run', str(root / 'config.json')], capture_output=True, timeout=60)
        packet = json.loads(result.stdout)
        error, counts = packet['error'], packet['outcomes']
        require(error is None or error in MAIL_ERRORS, 'invalid_mail_output')
        require(isinstance(counts, dict) and all(name in MAIL_OUTCOMES and type(count) is int and count >= 0
                                                 for name, count in counts.items()), 'invalid_mail_output')
        outcomes = counts
        if result.returncode == 0 and error is None:
            return dict(status='checked', outcomes=outcomes)
        reason = error or 'mail_step_failed'
    except subprocess.TimeoutExpired:
        reason = 'mail_step_timeout'
    except Exception:
        reason = 'mail_step_failed'
    return dict(status='failed', outcomes=outcomes, reason=reason)


def unfinished_publication(root):
    """Whether a run was prepared but not published. Nothing else may be staged until it is recovered."""
    return any((item / 'prepared.json').is_file() and not (item / 'published.json').is_file()
               for item in (root / 'runs').iterdir())


def tick_workbook_inbox(root, config):
    inbox = config['workbookInbox']
    stage = root / 'intake'
    binding = Path(inbox['binding'])
    cards = inbox.get('additionalCards', [])
    result = subprocess.run([config['workbookPython'], str(Path(config['checkout']) / 'scripts/spending-inbox.py'),
                             inbox['folder'], str(stage), str(binding),
                             str(root / 'runs' / active_run(root) / STORAGE),
                             json.dumps(inbox.get('chaseDocuments', {})),
                             json.dumps([card['binding'] for card in cards])], capture_output=True, timeout=120)
    require(result.returncode == 0, 'spending_inbox_scan_failed')
    packet = json.loads(result.stdout)
    reviews = []
    # The main card first, then each further card the same issuer workbook lists.
    work = [(pair, None) for pair in packet['pairs']]
    work += [(pair, card) for card, issuers in zip(cards, packet.get('cardIssuers', []))
             for pair in packet['pairs'] if pair['issuer'] in issuers]
    for pair, card in work:
        named = pair if card is None else {**pair, 'accountId': card['accountId']}
        try:
            reviews.append({**named, **tick_workbook_pair(root, config, stage, pair, card)})
        except Exception as error:
            if unfinished_publication(root):
                raise
            reviews.append({**named, 'status': 'failed', 'reason': safe_reason(error)})
    report = {'files': packet['files'], 'pairs': reviews, 'documents': packet.get('documents', [])}
    failed = next((review for review in reviews if review['status'] == 'failed'), None)
    if failed:
        # Readers of a failed inbox look at these two, not at the pairs.
        report.update(status='failed', reason=failed['reason'])
    return report


def holds_in_shared_days(stage, pair, held):
    """The held rows on days both files cover. A row whose day is unknown counts as one of them."""
    marker = stage / 'index' / (pair['issuer'] + '.json')
    if not marker.is_file():
        return held
    issuer = read(marker)
    start, end = max(pair['start'], issuer['start']), min(pair['end'], issuer['end'])
    days = [hold.get('fingerprint', {}).get('postedDate') for hold in held]
    return [hold for hold, day in zip(held, days) if day is None or start <= day <= end]


def new_holds(root, active, account, held):
    """The held rows that the snapshot does not list yet for this account and the owner did not exclude.

    A refund of last month's purchase is usually listed: Samsung dates it on the day of the purchase, so
    the pair with that month's file posted the refund and published the BankSalad row as held.
    """
    listed = {hold['observationKey'] for hold in snapshot_holds(root, active) if hold.get('accountId') == account}
    named = [hold for hold in held if hold.get('observationKey')]
    # Without a key only the row number would name the row, and that means nothing in another file.
    unnamed = [hold for hold in held if not hold.get('observationKey')]
    return unnamed + holds_not_in(root, active, account, named, listed)


def closed_without_activity(directory):
    receipt = directory / 'rejected.json'
    return receipt.is_file() and read(receipt).get('reason') == 'no_card_activity'


def tick_workbook_pair(root, config, stage, pair, card):
    """Review one card's rows of one pair, and publish them when nothing needs a person."""
    bank, issuer = pair['bank'], pair['issuer']
    require(HEX.fullmatch(bank) and HEX.fullmatch(issuer), 'invalid_inbox_checksum')
    key = 'inbox-' + digest(encode(pair if card is None else {**pair, 'card': card['accountId']}))
    scoped = {**config, 'kind': 'workbook', 'sourceKey': key, 'issuerWindow': True,
              'binding': str(config['workbookInbox']['binding'] if card is None else card['binding']),
              'pointer': str(stage / 'pairs' / (key + '.json'))}
    if card is not None:
        scoped['accountLabels'] = card['accountLabels']
    combined = {**config, 'sources': {key: scoped}}
    existing = Path(scoped['pointer'])
    if existing.is_file():
        queued = read(existing)
        run = queued['runId']
        require(RUN_ID.fullmatch(run), 'invalid_run_id')
        if (root / 'runs' / run / 'published.json').is_file():
            return dict(run=run, status='already_published')
        # A corrected binding may name the card the rows belong to, so it reads the pair again.
        if closed_without_activity(root / 'runs' / run) and \
                queued['bindingSha256'] == digest(Path(scoped['binding']).read_bytes()):
            return dict(run=run, status='no_card_activity')
    queued = enqueue_workbook(root, combined, key, stage / 'originals' / (bank + '.xlsx'),
                              stage / 'originals' / (issuer + '.xlsx'), pair['start'], pair['end'],
                              inbox=True)
    run = queued['run']
    directory = root / 'runs' / run
    if closed_without_activity(directory):
        return dict(run=run, status='no_card_activity')
    if (directory / 'published.json').is_file():
        return dict(run=run, status='already_published')
    active = active_run(root)
    review = preview(root, scoped, active, directory)
    info = dict(run=run, status=review['status'], inserted=review['inserted'],
                matched=review['matched'], held=len(review['held']))
    if review['status'] == 'preview':
        if not review['issues'] and (review['inserted'] or review['matched'] or review.get('evidenceLinked')):
            approve(root, run, review['reviewToken'], keep_holds=bool(review['held']))
            info['status'] = apply(root, scoped, active, directory, review)['status']
        elif not review['issues'] and not new_holds(root, active, read(Path(scoped['binding']))['accountId'],
                                                    holds_in_shared_days(stage, pair, review['held'])):
            # The days both files cover have nothing to add, and neither file changes. Rows on other days
            # belong to another Samsung file, or to one the monthly reminder asks for.
            atomic(directory / 'rejected.json', encode(dict(run=run, source=key, reason='no_card_activity')))
            info['status'] = 'no_card_activity'
        else:
            info['status'] = 'awaiting_review'
    return info


def banksalad_spending_sources(config):
    """The BankSalad evidence sources whose BankSalad rows become spending, checked for a shared label.

    BankSalad names an account only by its payment label. When two sources share one, a row could
    belong to either, so a source may take the label only when its config says it owns it, and two
    spending sources never share one.
    """
    sources = {key: source for key, source in (config.get('sources') or {}).items()
               if isinstance(source, dict) and 'banksaladSpending' in source}
    if not sources:
        return {}
    labels = {}
    for key, source in (config.get('sources') or {}).items():
        if isinstance(source, dict) and source.get('kind') == 'banksalad-evidence':
            labels.setdefault(read(Path(source['binding']))['bankSaladPaymentMethod'], []).append(key)
    for key, source in sources.items():
        spending = source['banksaladSpending']
        require(source.get('kind') == 'banksalad-evidence' and isinstance(spending, dict) and
                spending.keys() <= {'from', 'sharedLabel'} and isinstance(spending.get('from'), str) and
                date.fromisoformat(spending['from']).isoformat() == spending['from'] and
                spending.get('sharedLabel', False) in (True, False), 'invalid_banksalad_spending')
        # The first month goes through the Data Ops queue; no approval rule applies to these rows.
        require(not {'autoCardPolicy', 'autoBankPolicy', 'autoFallbackPolicy'} & source.keys(), 'invalid_banksalad_spending')
        owners = labels[read(Path(source['binding']))['bankSaladPaymentMethod']]
        require(len(owners) == 1 or (spending.get('sharedLabel') is True and
                                     sum(1 for other in owners if other in sources) == 1), 'shared_banksalad_label')
    return sources


def next_banksalad_export(exports, through):
    """The export to queue after one that ended on `through`, or after none.

    That is the newest, unless it starts after `through`: a batch that waited for weeks may leave
    days that only an export between the two lists, so the one reaching furthest from there is first.
    """
    newest = max(exports)
    if through is None or newest[2] <= through:
        return newest
    return max((item for item in exports if item[2] <= through < item[0]), default=newest)


def tick_banksalad_spending(root, config):
    """Queue the next BankSalad export the inbox archived for each BankSalad spending source."""
    stage = root / 'intake'
    exports = []
    for marker in sorted((stage / 'index').glob('*.json')) if (stage / 'index').is_dir() else []:
        item = read(marker)
        if item.get('status') == 'archived' and item.get('kind') == 'banksalad' and HEX.fullmatch(marker.stem):
            # Of the exports that end on the same day, the file modified last is the newest. Markers
            # written before the scan kept that time have only their own.
            exports.append((item['end'], item.get('modifiedNs') or marker.stat().st_mtime_ns, item['start'], marker.stem))
    results = {}
    for key, source in banksalad_spending_sources(config).items():
        since = source['banksaladSpending']['from']
        usable = [item for item in exports if item[0] >= since]
        if not usable:
            results[key] = dict(status='awaiting_export')
            continue
        pointer = Path(source['pointer'])
        last = read(pointer) if pointer.is_file() else {}
        # The pointer keeps the end its export's index marker gave.
        through = last.get('to')
        while key not in results:
            export = next_banksalad_export(usable, through)
            end, _, start, bank = export
            if last.get('bankSaladSha256') == bank:
                results[key] = dict(status='queued', run=last['runId'], end=end)
                break
            try:
                queued = enqueue_workbook(root, config, key,
                                          stage / 'originals' / (bank + '.xlsx'), None, start, end)
                results[key] = dict(status='queued', run=queued['run'], end=end)
            except ValueError as error:
                # A batch still waiting for a decision keeps its place; the export waits for the next tick.
                reason = str(error)
                if reason not in ('workbook_review_pending', 'workbook_rejected'):
                    raise
                if reason == 'workbook_rejected' and export != max(usable):
                    # Closed before: go on from its end, so it never blocks a later export.
                    through = end
                    continue
                results[key] = dict(status='review_pending' if reason == 'workbook_review_pending' else 'rejected', end=end)
    return results


def owner_hold_key(hold):
    fields = ('accountId', 'source', 'row', 'date', 'currency', 'amountMinor', 'reason')
    return digest(json.dumps([hold.get(k) for k in fields], ensure_ascii=False, separators=(',', ':')).encode())


def owner_exclusions(ledger):
    """The (identity, account) pairs the owner excluded from spending."""
    with closing(db_at(ledger)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='spending_owner_exclusion'").fetchone():
            return set()
        return set(db.execute('SELECT identity, account_id FROM spending_owner_exclusion'))


def owner_excluded(hold, exclusions):
    # Exclusions made before a hold had an observationKey are stored under its owner key.
    return any((key, hold.get('accountId')) in exclusions
               for key in (hold.get('observationKey'), owner_hold_key(hold)))


def keep_unresolved_owner_holds(ledger, packet):
    exclusions = owner_exclusions(ledger)
    holds = packet['snapshot']['holds']
    holds[:] = [h for h in holds if not isinstance(h, dict) or not owner_excluded(h, exclusions)]


def closing_reason(root, config, active, directory, result):
    """Why a BankSalad spending export closes without an approval, or None when it waits for one.

    Closing is permanent, so a run with recorded decisions always waits: a row link in them may
    settle a published hold that no preview field names. So does an evidence batch queued before
    the source opted in to BankSalad spending: its preview says nothing about either reason.
    """
    if (directory / 'decisions.json').is_file() or 'accountMissing' not in result:
        return None
    # A missing account stays missing until an export lists it again: a later export may cover no
    # day of the account's ledger rows, and would read as an account without activity.
    if result['accountMissing'] or (
            not result['accountListed'] and last_closing_reason(root, config['sourceKey']) == 'account_missing'):
        return 'account_missing'
    if changes_nothing(root, active, read(Path(config['binding']))['accountId'], result):
        return 'nothing_new'
    return None


def last_closing_reason(root, key):
    """Why the source's most recently closed run closed, or None when it was published or rejected by hand."""
    closed = []
    for directory in (root / 'runs').iterdir():
        if not has_source(directory, key) or read(directory / 'pointer.json')['runId'] != directory.name:
            continue
        for receipt in (directory / 'published.json', directory / 'rejected.json'):
            if receipt.is_file():
                closed.append((receipt.stat().st_mtime_ns, read(receipt).get('reason')))
    return max(closed, key=lambda item: item[0])[1] if closed else None


def changes_nothing(root, active, account, result):
    """Whether a BankSalad spending export adds no row, holds nothing new and releases no hold."""
    if result['issues'] or result['inserted']:
        return False
    listed = {hold['observationKey'] for hold in snapshot_holds(root, active)}
    if listed & set(result['resolvedKeys']):
        return False
    return not holds_not_in(root, active, account, result['held'], listed)


def snapshot_holds(root, active):
    """The holds of the active snapshot that name their row."""
    return [hold for hold in read(root / 'runs' / active / 'snapshot.json')['snapshot']['holds']
            if isinstance(hold, dict) and hold.get('observationKey')]


def holds_not_in(root, active, account, held, listed):
    """The held rows whose key is not in `listed` and that the owner did not exclude from spending."""
    exclusions = owner_exclusions(root / 'runs' / active / STORAGE)
    return [hold for hold in held if hold.get('observationKey') not in listed and
            not owner_excluded(published_hold(hold, account, 'KRW', None), exclusions)]


def apply_owner_exclusions(root, config, active, before, exclusions):
    parent = root / 'runs' / active
    name = 'owner-exclude-' + digest(encode([active, exclusions]))
    directory = root / 'runs' / name
    ledger = directory / STORAGE
    ledger.parent.mkdir(parents=True, exist_ok=True)
    clone(parent / STORAGE, ledger)
    copy_evidence(parent / STORAGE, ledger)
    with closing(sqlite3.connect(ledger)) as db, db:
        db.execute("""CREATE TABLE IF NOT EXISTS spending_owner_exclusion (
            identity TEXT NOT NULL, account_id TEXT NOT NULL, decision TEXT NOT NULL,
            PRIMARY KEY(identity, account_id)
        )""")
        for choice in exclusions:
            hold = choice['hold']
            db.execute('INSERT OR IGNORE INTO spending_owner_exclusion VALUES (?,?,?)',
                       (hold.get('observationKey') or choice['key'], hold['accountId'], encode(choice).decode()))
    candidate = json.loads(before)
    keep_unresolved_owner_holds(ledger, candidate)
    result = encode(candidate)
    atomic(directory / 'snapshot.json', result)
    journal = dict(parentRun=active, parentSnapshotSha256=digest(before), snapshotSha256=digest(result),
                   ledgerSha256=digest(ledger.read_bytes()), inserted=0, matched=0)
    atomic(directory / 'prepared.json', encode(journal))
    finish(root, config, name, journal)


def reviewed_capture_name(name, run):
    return name in (run, f'review-{run}') or bool(re.fullmatch(r'review-' + re.escape(run) + r'-[0-9a-f]{12}', name))


# What each decision saved on Data Ops records for a held row. The page offers only those that fit its direction.
OWNER_KINDS = dict(personal_expense='purchase', fee='fee', refund='refund', tax='tax', card_payment='card_payment',
                   own_transfer='own_transfer', other='other')


def published_capture(root, active, key):
    """The source's capture that the active ledger last published, and its applied evidence, or None."""
    runs = root / 'runs'
    ancestor = active
    while ancestor:
        item = runs / ancestor
        receipt = item / 'published.json'
        if not receipt.is_file():
            return None
        published = read(receipt)
        if published.get('evidenceSha256') and has_source(item, key):
            return item, applied_evidence(item, published['evidenceSha256'])
        ancestor = published['parentRun']
    return None


def replay_auto_card_policies(root, config):
    """Apply each card's automatic policy to the holds its last published capture kept.

    A policy reaches a capture only while that capture waits for review. A capture approved before the
    policy was set, or before it was widened, keeps its qualifying debits held until a later capture
    arrives, and none arrives while collection fails. This re-reviews the published capture with the
    policy's choices added, the way an owner classification on Data Ops does, and posts only when the
    preview inserts exactly those rows.
    """
    result = {}
    for key, source in (config.get('sources') or {}).items():
        if not isinstance(source, dict) or 'autoCardPolicy' not in source or not source.get('carryDecisions') \
                or 'simplefinConfig' not in source:
            continue
        try:
            outcome = replay_auto_card_policy(root, config, key, source)
        except Exception as error:
            outcome = dict(status='failed', reason=safe_reason(error))
        if outcome:
            result[key] = outcome
    return result


def replay_auto_card_policy(root, config, key, source):
    policy = source['autoCardPolicy']
    binding = read(Path(source['binding']))
    active = active_run(root)
    found = published_capture(root, active, key) if binding.get('accountKind') == 'credit_card' else None
    if found is None:
        return None
    item, evidence = found
    held = read(item / 'preview.json')['held']
    run = read(item / 'pointer.json')['runId']
    all_debits = policy.get('allDebits') is True
    collector = read(Path(source['simplefinConfig']))
    normalized = Path(collector['recordsDir']) / 'simplefin/live/runs' / run / 'normalized/transactions.json'
    if not held or not normalized.is_file():
        return None
    with closing(db_at(root / 'runs' / active / STORAGE)) as db:
        existing = set(db.execute("SELECT posted_date, amount_minor FROM spending_transaction WHERE account_id=? AND currency='USD'",
                                  (binding['accountId'],)))
    choices = auto_card_choices(read(normalized), held, policy.get('merchants', []), existing,
                                date.fromisoformat(policy['from']), all_debits=all_debits)
    if not choices:
        return None
    directory = root / 'runs' / ('review-' + run + '-' + digest(encode([policy, choices]))[:12])
    if directory.exists():
        # Tried once already: a refusal is recorded there and is not retried.
        return None
    directory.mkdir()
    atomic(directory / 'pointer.json', (item / 'pointer.json').read_bytes())
    decisions = {x['sourceId']: x for x in (*evidence['decisions'], *choices)}
    atomic(directory / 'decisions.json', encode(dict(schemaVersion=1, decisions=list(decisions.values()))))
    scoped = {**config, **source, 'sourceKey': key, 'keepHeld': True}
    result = preview(root, scoped, active, directory)
    chosen = {x['sourceId'] for x in choices}
    if result['issues'] or result['inserted'] != len(choices) or \
            any(x.get('fingerprint', {}).get('sourceId') in chosen for x in result['held']):
        atomic(directory / 'rejected.json', encode(dict(run=run, source=key, reason='auto_policy_replay_mismatch')))
        return dict(status='refused', run=directory.name, inserted=result['inserted'], chosen=len(choices))
    approve(root, directory.name, result['reviewToken'], keep_holds=bool(result['held']))
    apply(root, scoped, active, directory, result)
    return dict(status='posted', run=directory.name, inserted=result['inserted'], held=len(result['held']))


def apply_owner_classification(root, config, choice):
    hold = choice['hold']
    kind = OWNER_KINDS[choice['outcome']]
    key = hold.get('ingestSource')
    source = config.get('sources', {}).get(key, {})
    if (hold.get('source') != 'simplefin' or hold.get('currency') != 'USD' or
            type(hold.get('amountMinor')) is not int or not hold.get('date') or
            kind not in (OUTFLOW_KINDS if hold['amountMinor'] < 0 else INFLOW_KINDS) or
            'simplefinConfig' not in source or not source.get('carryDecisions')):
        return False
    runs = root / 'runs'
    active = active_run(root)
    found = published_capture(root, active, key)
    if found is None:
        return False
    item, evidence = found
    rows = read(item / 'preview.json')['held']
    matches = [row['fingerprint'] for row in rows if row['row'] == hold['row'] and
               row['reason'] == 'unreviewed_transaction' and row.get('fingerprint', {}).get('postedDate') == hold['date'] and
               row['fingerprint']['amountMinor'] == hold['amountMinor']]
    if len(matches) != 1 or read(Path(source['binding']))['accountId'] != hold['accountId']:
        return False
    with closing(db_at(runs / active / STORAGE)) as db:
        if db.execute("""SELECT 1 FROM spending_transaction WHERE account_id=? AND currency='USD' AND amount_minor=?
                         AND abs(julianday(posted_date)-julianday(?))<=3 LIMIT 1""",
                      (hold['accountId'], hold['amountMinor'], hold['date'])).fetchone():
            return False
    pointer = read(item / 'pointer.json')
    directory = runs / ('review-' + pointer['runId'] + '-' + digest(encode(choice))[:12])
    directory.mkdir(exist_ok=True)
    atomic(directory / 'pointer.json', encode(pointer))
    atomic(directory / 'owner-decision.json', encode(choice))
    atomic(directory / 'decisions.json', encode(dict(schemaVersion=1, decisions=[
        *evidence['decisions'], {**matches[0], 'kind': kind,
                                'basis': 'Owner classified this exact posted observation on Data Ops.'}
    ])))
    scoped = {**config, **source, 'sourceKey': key, 'keepHeld': True}
    result = preview(root, scoped, active, directory)
    if result['issues'] or result['inserted'] != 1 or any(x.get('fingerprint') == matches[0] for x in result['held']):
        return False
    approve(root, directory.name, result['reviewToken'], keep_holds=bool(result['held']))
    apply(root, scoped, active, directory, result)
    return True


def apply_owner_decisions(root, config):
    folder = Path(config['publishCommand'][-2]).parent / 'owner-review'
    result = dict(excluded=0, posted=0, awaiting_evidence=0, stale=0)
    if not (folder / '.enabled').is_file():
        return result
    active = active_run(root)
    before = (root / 'runs' / active / 'snapshot.json').read_bytes()
    current = {}
    for hold in json.loads(before)['snapshot']['holds']:
        if isinstance(hold, dict):
            current.setdefault(owner_hold_key(hold), []).append(hold)
    exclusions, classified = [], []
    for received in sorted(folder.glob('*.json')):
        if not HEX.fullmatch(received.stem) or received.is_symlink() or received.stat().st_size > 8192:
            continue
        try:
            choice = read(received)
            if choice['key'] != received.stem or current.get(received.stem) != [choice['hold']] or not choice['note']:
                result['stale'] += 1
                continue
            if choice['outcome'] == 'exclude':
                exclusions.append(choice)
            elif choice['outcome'] in OWNER_KINDS:
                classified.append(choice)
            else:
                result['awaiting_evidence'] += 1
        except (ValueError, KeyError, TypeError):
            result['stale'] += 1
    if exclusions:
        apply_owner_exclusions(root, config, active, before, exclusions)
        result['excluded'] = len(exclusions)
    for choice in classified:
        if apply_owner_classification(root, config, choice):
            result['posted'] += 1
        else:
            result['awaiting_evidence'] += 1
    return result


def tick(root, config):
    runs = root / 'runs'
    runs.mkdir(exist_ok=True)
    active = active_run(root)
    recovered = recover(root, config, runs, active)
    if recovered:
        return recovered
    owner_result = apply_owner_decisions(root, config) if config.get('ownerReview') is True else None
    replayed = replay_auto_card_policies(root, config)
    sources = config.get('sources')
    if sources is None:
        return tick_source(root, config, runs, active)
    require(isinstance(sources, dict) and bool(sources), 'invalid_review_sources')
    previous = last_sources(root)
    checked_at = datetime.now(ZoneInfo('UTC')).isoformat()
    results = {}
    for key, source in sources.items():
        require(RUN_ID.fullmatch(key) and isinstance(source, dict) and
                source.keys() <= {'pointer', 'binding', 'simplefinConfig', 'accountLabels', 'carryDecisions', 'kind', 'keepHeld', 'fallbackCapture', 'autoCardPolicy',
                                 'autoBankPolicy', 'autoFallbackPolicy', 'banksaladSpending'},
                'invalid_review_source')
        try:
            scoped = {**config, **source, 'sourceKey': key}
            if source.get('kind') == 'snaptrade-fallback':
                capture = collect_snaptrade_fallback(scoped, runs, key)
                results[key] = tick_source(root, scoped, runs, active_run(root), key)
                if capture:
                    results[key]['capture'] = capture
                    if results[key]['status'] == 'awaiting_source' and not capture['posted']:
                        results[key]['status'] = 'no_posted_activity'
            else:
                results[key] = tick_source(root, scoped, runs, active_run(root), key)
        except Exception as error:
            results[key] = dict(status='failed', reason=safe_reason(error))
            # Finish an interrupted publication before any later source stages changes.
            if unfinished_publication(root):
                break
    for key, result in results.items():
        if result['status'] == 'awaiting_review':
            result['awaitingSince'] = previous.get(key, {}).get('awaitingSince', checked_at)
    try:
        queue = publish_review_queue(root, config, results)
    except Exception as error:
        queue = dict(status='failed', reason=safe_reason(error))
    failures = collection_failures(config)
    report = dict(status='attention_required' if any(item['status'] == 'failed' for item in results.values())
                  or (queue or {}).get('status') == 'failed' or (queue or {}).get('unreadable') or failures else 'checked', sources=results)
    if failures:
        # The pointers keep the last good capture, so a failed collection otherwise reads as already published.
        report['collectionFailed'] = failures
    if queue is not None:
        report['reviewQueue'] = queue
    if owner_result is not None:
        report['ownerReview'] = owner_result
    if replayed:
        report['autoCardReplay'] = replayed
        if any(x['status'] == 'failed' for x in replayed.values()):
            report['status'] = 'attention_required'
    mail = config.get('mailIntake')
    # Runs even while an unfinished publication holds the inbox: it only places files.
    if isinstance(mail, dict) and mail.get('enabled') is True:
        report['mail'] = tick_mail_intake(root, config)
    if 'workbookInbox' in config and not unfinished_publication(root):
        try:
            report['inbox'] = tick_workbook_inbox(root, config)
        except Exception as error:
            report['inbox'] = {'status': 'failed', 'reason': safe_reason(error)}
        else:
            # Runs also after a failed pair: the workbooks are archived all the same.
            if any('banksaladSpending' in source for source in sources.values()):
                try:
                    report['inbox']['spending'] = tick_banksalad_spending(root, config)
                except Exception as error:
                    report['status'] = 'attention_required'
                    report['inbox']['spending'] = {'status': 'failed', 'reason': safe_reason(error)}
        if report['inbox'].get('status') == 'failed':
            report['status'] = 'attention_required'
        atomic(root / 'intake-status.json', encode(report['inbox']))
    try:
        summary = publish_automation_summary(root, config, results, report)
    except Exception as error:
        summary = dict(status='failed', reason=safe_reason(error))
    if summary is not None:
        report['automationSummary'] = summary
    return report


# How each source's files reach the runner: a collector it does not run (SimpleFIN), a capture the
# runner makes itself (the SnapTrade fallback), or a file someone enqueues by hand.
MANUAL_KINDS = ('snaptrade-card', 'us-evidence', 'workbook', 'banksalad-evidence')
ONE_TIME_SOURCE = re.compile(r'(owner-)?reviewed-')


def received_at(path):
    try:
        return datetime.fromtimestamp(Path(path).stat().st_mtime, ZoneInfo('UTC')).isoformat()
    except (OSError, TypeError):
        return None


def source_policies(source):
    """Which approval rules are on, as names and counts only: merchants and descriptions stay private."""
    policies = {}
    card = source.get('autoCardPolicy')
    if isinstance(card, dict):
        policies['card'] = dict(mode='allDebits' if card.get('allDebits') is True else 'merchants',
                                merchants=len(card.get('merchants') or []), since=card.get('from'))
    bank = source.get('autoBankPolicy')
    if isinstance(bank, dict):
        policies['bank'] = dict(moneyIn=bank.get('moneyIn', True) is True,
                                descriptions=len(bank.get('descriptions') or {}), since=bank.get('from'))
    fallback = source.get('autoFallbackPolicy')
    if isinstance(fallback, dict):
        policies['fallback'] = dict(primary=fallback.get('primary'))
    return policies


def summary_account(binding):
    try:
        account = read(Path(binding))['accountId']
        return [account] if isinstance(account, str) and account else []
    except (OSError, ValueError, KeyError, TypeError):
        return []


def ledger_sources(root):
    """Per account, which ledger sources its rows came from: one-time imports carry a reviewed- name."""
    with closing(db_at(root / 'runs' / active_run(root) / STORAGE)) as db:
        rows = db.execute('SELECT account_id, source, count(*), max(posted_date) FROM spending_transaction '
                          'GROUP BY account_id, source ORDER BY account_id, source').fetchall()
    return [dict(account=account, source=source, count=count, last=last,
                 oneTime=bool(ONE_TIME_SOURCE.match(source))) for account, source, count, last in rows]


def local_day(stamp):
    """The Los Angeles day of an ISO timestamp, the day the ledger's postings use for US accounts."""
    return datetime.fromisoformat(stamp.replace('Z', '+00:00')).astimezone(ZoneInfo('America/Los_Angeles')).date().isoformat()


def collector_received(source):
    """How far a SimpleFIN source's last good capture reaches, and how its last collection attempt went.

    The collector keeps `latest-good/<key>.json` (the pointer) beside `status/<key>.json`. The capture's
    balances carry the bank's own as-of time, the best date the data is known to be current through;
    the fetch time stands in when no balance has one. Everything here is a date or a status code.
    """
    received = {}
    pointer = Path(source['pointer'])
    try:
        attempt = read(pointer.parent.parent / 'status' / pointer.name)
        if attempt.get('status') in ('success', 'failed') and isinstance(attempt.get('attemptedAt'), str):
            received['lastAttempt'] = dict(status=attempt['status'], at=attempt['attemptedAt'],
                                           **({'code': attempt['errorCode']} if isinstance(attempt.get('errorCode'), str) else {}))
    except (OSError, ValueError, TypeError):
        pass
    try:
        run = read(pointer)['runId']
        require(RUN_ID.fullmatch(run), 'invalid_run_id')
        capture = Path(read(Path(source['simplefinConfig']))['recordsDir']) / 'simplefin/live/runs' / run
        stamps = [item['asOf'] for item in read(capture / 'normalized/balances.json')
                  if isinstance(item, dict) and isinstance(item.get('asOf'), str)]
        stamp = min(stamps) if stamps else read(capture / 'manifest.json')['fetchedAt']
        received['dataThrough'] = local_day(stamp)
    except (OSError, ValueError, TypeError, KeyError):
        pass
    return received


def export_received(root, source):
    """The period of the BankSalad export a BankSalad spending source last queued."""
    try:
        checksum = read(Path(source['pointer']))['bankSaladSha256']
        require(HEX.fullmatch(checksum), 'invalid_checksum')
        item = read(root / 'intake' / 'index' / (checksum + '.json'))
    except (OSError, ValueError, TypeError, KeyError):
        return {}
    start, end = item.get('start'), item.get('end')
    return dict(dataFrom=start, dataThrough=end) if isinstance(start, str) and isinstance(end, str) else {}


def collection_failures(config):
    """SimpleFIN sources whose last collection attempt failed: the runner cannot see this in its pointers."""
    failed = []
    for key, source in (config.get('sources') or {}).items():
        if isinstance(source, dict) and 'simplefinConfig' in source and 'pointer' in source:
            if collector_received(source).get('lastAttempt', {}).get('status') == 'failed':
                failed.append(key)
    return failed


def inbox_summary(root, config, report):
    inbox = config['workbookInbox']
    result = report.get('inbox') or {}
    through, periods = {}, []
    index = root / 'intake' / 'index'
    for marker in sorted(index.glob('*.json')) if index.is_dir() else []:
        try:
            item = read(marker)
        except (OSError, ValueError):
            continue
        kind, end = item.get('kind'), item.get('end')
        if item.get('status') == 'archived' and kind in ('banksalad', 'samsung') and isinstance(end, str):
            through[kind] = max(through.get(kind, end), end)
            if kind == 'samsung' and isinstance(item.get('start'), str):
                periods.append((item['start'], end))
    cards = inbox.get('additionalCards') or []
    documents = inbox.get('chaseDocuments') or {}
    return dict(
        accounts=summary_account(inbox['binding']) + [card['accountId'] for card in cards if isinstance(card.get('accountId'), str)],
        documentAccounts=sorted(set(documents.values())) if isinstance(documents, dict) else [],
        # No inbox result this tick (a publication was still pending) is unknown, not a clean check.
        status='failed' if result.get('status') == 'failed' else 'checked' if result else 'unknown',
        reason=result.get('reason'),
        waiting=sum(1 for pair in result.get('pairs', []) if pair.get('status') == 'awaiting_review'),
        through=through,
        # The latest end alone would hide a month no Samsung workbook covers.
        samsungPeriods=[dict(start=start, end=end) for start, end in sorted(set(periods))])


def publish_automation_summary(root, config, results, report):
    """Write how each source arrives next to the batch queue, so the app never reads this config."""
    folder = batch_review_folder(config)
    if folder is None:
        return None
    sources = []
    for key, source in config['sources'].items():
        kind = source.get('kind') or ('simplefin' if 'simplefinConfig' in source else 'unknown')
        result = results.get(key, {})
        spending = source.get('banksaladSpending') if kind == 'banksalad-evidence' else None
        item = dict(key=key, kind=kind, accounts=summary_account(source.get('binding')),
                    # A BankSalad spending source is fed by the export dropped in the inbox.
                    collection='inbox' if isinstance(spending, dict) else 'manual' if kind in MANUAL_KINDS else (
                        'automatic' if kind == 'simplefin' or 'fallbackCapture' in source else 'unknown'),
                    policies=source_policies(source), status=result.get('status', 'unknown'),
                    receivedAt=received_at(source.get('pointer')))
        if isinstance(spending, dict):
            item['spending'] = dict(since=spending.get('from'))
            item.update(export_received(root, source))
        elif 'simplefinConfig' in source and 'pointer' in source:
            item.update(collector_received(source))
        for field in ('reason', 'awaitingSince'):
            if result.get(field):
                item[field] = result[field]
        sources.append(item)
    try:
        ledger = ledger_sources(root)
    except Exception:
        ledger = None
    packet = dict(schemaVersion=1, checkedAt=datetime.now(ZoneInfo('UTC')).isoformat(),
                  status=report['status'], sources=sources, ledger=ledger,
                  inbox=inbox_summary(root, config, report) if 'workbookInbox' in config else None)
    if 'mail' in report:
        packet['mail'] = report['mail']
    atomic(folder / 'automation-summary.json', encode(packet))
    return dict(sources=len(sources), ledger=ledger is not None)


def active_run(root):
    active = read(root / 'current.json')['run']
    require(RUN_ID.fullmatch(active), 'invalid_active_run')
    return active


def has_source(directory, key):
    pointer = directory / 'pointer.json'
    return pointer.is_file() and read(pointer).get('connectionKey') == key


def applied_evidence(directory, evidence_hash):
    require(isinstance(evidence_hash, str) and HEX.fullmatch(evidence_hash), 'invalid_applied_evidence')
    stored = (directory / STORAGE).parent.parent / 'records/spending' / (evidence_hash + '.json')
    body = stored.read_bytes()
    require(digest(body) == evidence_hash, 'applied_evidence_changed')
    evidence = json.loads(body)
    pointer = read(directory / 'pointer.json')
    run = pointer['runId']
    # An explicit evidence review may reuse a published provider capture.
    require(RUN_ID.fullmatch(run) and reviewed_capture_name(directory.name, run) and
            evidence['manifestSha256'] == pointer['manifestSha256'] and
            evidence['run']['manifest']['runId'] == run and
            isinstance(evidence['decisions'], list), 'invalid_applied_evidence')
    return evidence


def carry_decisions(runs, directory, key, active):
    if (directory / 'decisions.json').is_file():
        return
    carried = directory / 'carried-decisions.json'
    seen = set()
    while active:
        require(RUN_ID.fullmatch(active) and active not in seen, 'invalid_publication_history')
        seen.add(active)
        item = runs / active
        receipt = item / 'published.json'
        if not receipt.is_file():
            break
        published = read(receipt)
        evidence_hash = published.get('evidenceSha256')
        if evidence_hash and has_source(item, key):
            evidence = applied_evidence(item, evidence_hash)
            atomic(carried, encode(dict(schemaVersion=1, decisions=evidence['decisions'])))
            return
        active = published['parentRun']
    carried.unlink(missing_ok=True)


def enqueue_workbook(root, config, key, banksalad, issuer, start, end, us=False, inbox=False):
    """Queue the files as the source's next run. `inbox` marks a pair the scan found, which has a source of its own."""
    require(RUN_ID.fullmatch(key) and key in config.get('sources', {}), 'invalid_workbook_source')
    source = config['sources'][key]
    allowed = ('us-evidence', 'snaptrade-card') if us else ('workbook', 'banksalad-evidence')
    require(source.get('kind') in allowed, 'invalid_workbook_source')
    require(date.fromisoformat(start).isoformat() == start and date.fromisoformat(end).isoformat() == end
            and start <= end, 'invalid_workbook_period')
    def load(path, suffixes):
        require(path.is_file() and path.suffix.lower() in suffixes and 0 < path.stat().st_size <= 16 * 1024 * 1024,
                'invalid_workbook_file')
        return path.read_bytes()
    if us:
        bank = load(banksalad, ('.json',))
        card = load(issuer, ('.csv',))
        input_name, issuer_name, field, prefix = 'provider.json', 'issuer.csv', 'providerSha256', 'us-'
    else:
        bank = load(banksalad, ('.xlsx',))
        spending = banksalad_spending_sources(config).get(key) if source['kind'] == 'banksalad-evidence' else None
        # Only a BankSalad spending source may come without an issuer original.
        require(issuer is not None or spending is not None, 'invalid_workbook_file')
        card = None if issuer is None else load(issuer, ('.xlsx', '.xls', '.pdf') if source['kind'] == 'banksalad-evidence' else ('.xlsx',))
        input_name, issuer_name, field, prefix = 'banksalad.xlsx', None if issuer is None else 'issuer' + issuer.suffix.lower(), 'bankSaladSha256', 'workbook-'
    metadata = {'connectionKey': key, field: digest(bank),
                'from': start, 'to': end, 'bindingSha256': digest(Path(source['binding']).read_bytes())}
    if card is not None:
        metadata['issuerSha256'] = digest(card)
    if source['kind'] == 'banksalad-evidence':
        metadata['issuerFile'] = issuer_name
        if spending is not None:
            metadata['spendingFrom'] = spending['banksaladSpending']['from']
    if source.get('issuerWindow') is True and source['kind'] == 'workbook':
        metadata['issuerWindow'] = True
    metadata['runId'] = prefix + digest(encode(metadata))
    pointer = Path(source['pointer'])
    if pointer.is_file():
        previous = read(pointer)['runId']
        require(RUN_ID.fullmatch(previous), 'invalid_run_id')
        open_run = root / 'runs' / previous
        open_preview = open_run / 'preview.json'
        # The key of an inbox pair names its files, so only the binding can differ here.
        require(previous == metadata['runId'] or (open_run / 'published.json').is_file() or
                (inbox and not (open_run / 'prepared.json').is_file()) or
                (open_run / 'rejected.json').is_file() or (open_preview.is_file() and read(open_preview)['status'] == 'already_applied'), 'workbook_review_pending')
    directory = root / 'runs' / metadata['runId']
    # The binding may be one the pair was already closed under: its run is found again, not refused.
    require(not (directory / 'rejected.json').is_file() or inbox and closed_without_activity(directory), 'workbook_rejected')
    directory.mkdir(parents=True, exist_ok=True)
    for name, body in ((input_name, bank), (issuer_name, card), ('pointer.json', encode(metadata))):
        if body is None:
            continue
        target = directory / name
        if target.is_file():
            require(target.read_bytes() == body, 'workbook_input_changed')
        else:
            atomic(target, body)
    pointer.parent.mkdir(parents=True, exist_ok=True)
    atomic(pointer, encode(metadata))
    return dict(status='queued', run=metadata['runId'])


def reject_workbook(root, config, key, run):
    require(RUN_ID.fullmatch(key) and RUN_ID.fullmatch(run), 'invalid_run_id')
    source = config.get('sources', {}).get(key, {})
    require(source.get('kind') in ('workbook', 'banksalad-evidence', 'us-evidence', 'snaptrade-card', 'snaptrade-fallback'), 'invalid_workbook_source')
    pointer = read(Path(source['pointer']))
    require(pointer['connectionKey'] == key and pointer['runId'] == run, 'workbook_pointer_changed')
    directory = root / 'runs' / run
    require(not any((directory / item).is_file()
                    for item in ('approval.json', 'prepared.json', 'published.json')), 'workbook_already_reviewed')
    atomic(directory / 'rejected.json', encode(dict(run=run, source=key)))
    return dict(status='rejected', run=run)


def auto_card_choices(rows, held, merchants, existing, earliest, all_debits=False):
    """Purchases the policy may approve: each a unique posted USD debit with no same-amount ledger row within three days.

    With `all_debits` every such debit qualifies unless its description reads as an issuer charge or cash
    (`NOT_A_PURCHASE`); otherwise only exact descriptions in `merchants` do. Credits never qualify.
    """
    # Held fingerprints carry the account's local posting day, which can differ from the UTC timestamp.
    local = {item['fingerprint']['sourceId']: item['fingerprint']['postedDate'] for item in held if item.get('fingerprint')}
    postings = Counter((local.get(row['providerTransactionId'], row['postedAt'][:10]), int(Decimal(row['amount']) * 100))
                       for row in rows if row['state'] == 'posted')
    indexed = {row['providerTransactionId']: row for row in rows}
    basis = ('Posted card debit approved as a purchase by the account-specific all-debits policy.' if all_debits
             else 'Exact merchant approved in the account-specific auto-review policy.')
    choices = []
    for item in held:
        fp = item.get('fingerprint')
        if item['reason'] != 'unreviewed_transaction' or not fp:
            continue
        row = indexed.get(fp['sourceId'])
        day, amount = fp['postedDate'], fp['amountMinor']
        if not row or amount >= 0 or day < earliest.isoformat():
            continue
        if (NOT_A_PURCHASE.search(row['description']) if all_debits else row['description'] not in merchants):
            continue
        if (row['state'] != 'posted' or row['currency'] != 'USD' or
                Decimal(row['amount']) * 100 != amount or digest(row['description'].encode()) != fp['descriptionSha256'] or
                postings[day, amount] != 1):
            continue
        if any(value == amount and abs((date.fromisoformat(posted) - date.fromisoformat(day)).days) <= 3
               for posted, value in existing):
            continue
        choices.append({**fp, 'kind': 'purchase', 'basis': basis})
    return choices


def apply_auto_card_policy(root, config, active, directory, result):
    policy = config['autoCardPolicy']
    binding = read(Path(config['binding']))
    if binding.get('accountKind') != 'credit_card' or (directory / 'decisions.json').is_file() or result['issues']:
        return result
    all_debits = policy.get('allDebits') is True
    require(isinstance(policy, dict) and policy.keys() <= {'from', 'merchants', 'allDebits'} and (
        all_debits and 'merchants' not in policy or
        'allDebits' not in policy and isinstance(policy.get('merchants'), list) and
        all(isinstance(x, str) and x for x in policy['merchants'])), 'invalid_auto_card_policy')
    source = read(Path(config['simplefinConfig']))
    normalized = Path(source['recordsDir']) / 'simplefin/live/runs' / directory.name / 'normalized/transactions.json'
    with closing(db_at(root / 'runs' / active / STORAGE)) as db:
        existing = set(db.execute("SELECT posted_date, amount_minor FROM spending_transaction WHERE account_id=? AND currency='USD'",
                                  (binding['accountId'],)))
    decisions = auto_card_choices(read(normalized), result['held'], policy.get('merchants', []), existing,
                                  date.fromisoformat(policy['from']), all_debits=all_debits)
    # All debits: credits, issuer charges and anything else unresolved stay held and out of spending, and the
    # purchases are approved without them, as the batch review's "approve confirmed rows" does.
    scoped = {**config, 'keepHeld': True} if all_debits else config
    if decisions:
        carried = directory / 'carried-decisions.json'
        prior = read(carried)['decisions'] if carried.is_file() else []
        new = {x['sourceId']: x for x in (*prior, *decisions)}
        atomic(directory / 'decisions.json', encode(dict(schemaVersion=1, decisions=list(new.values()))))
        result = preview(root, scoped, active, directory)
    elif all_debits:
        result = {**result, 'keepHoldsAllowed': True}
        atomic(directory / 'preview.json', encode(result))
    if not result['issues'] and (result['inserted'] or result['matched']) and (
            not result['held'] or result.get('keepHoldsAllowed')):
        approve(root, directory.name, result['reviewToken'], keep_holds=bool(result['held']))
    return result
    require(isinstance(policy['merchants'], list) and all(isinstance(x, str) and x for x in policy['merchants']),
            'invalid_auto_card_policy')
    source = read(Path(config['simplefinConfig']))
    normalized = Path(source['recordsDir']) / 'simplefin/live/runs' / directory.name / 'normalized/transactions.json'
    with closing(db_at(root / 'runs' / active / STORAGE)) as db:
        existing = set(db.execute("SELECT posted_date, amount_minor FROM spending_transaction WHERE account_id=? AND currency='USD'",
                                  (binding['accountId'],)))
    decisions = auto_card_choices(read(normalized), result['held'], policy['merchants'], existing,
                                  date.fromisoformat(policy['from']))
    if decisions:
        carried = directory / 'carried-decisions.json'
        prior = read(carried)['decisions'] if carried.is_file() else []
        new = {x['sourceId']: x for x in (*prior, *decisions)}
        atomic(directory / 'decisions.json', encode(dict(schemaVersion=1, decisions=list(new.values()))))
        result = preview(root, config, active, directory)
    if not result['issues'] and (result['inserted'] or result['matched']) and (
            not result['held'] or result.get('keepHoldsAllowed')):
        approve(root, directory.name, result['reviewToken'], keep_holds=bool(result['held']))
    return result



OUTFLOW_KINDS = ('purchase', 'fee', 'tax', 'card_payment', 'own_transfer', 'other')
INFLOW_KINDS = ('refund', 'tax', 'card_payment', 'own_transfer', 'other')


def auto_bank_choices(rows, held, policy):
    """Decisions the bank policy makes: money in is outside spending, and listed exact descriptions get their kind.

    Money in whose description starts with a `reviewMoneyIn` prefix stays for review: a deposit from an
    employer can repay spending (a refund) or be income (other), and only the owner knows which.
    Nothing else is decided, so a row the policy does not know stays in the review queue.
    """
    indexed = {row['providerTransactionId']: row for row in rows}
    named = policy.get('descriptions', {})
    review = tuple(policy.get('reviewMoneyIn', []))
    choices = []
    for item in held:
        fp = item.get('fingerprint')
        if item['reason'] != 'unreviewed_transaction' or not fp or fp['postedDate'] < policy['from']:
            continue
        row = indexed.get(fp['sourceId'])
        # The fingerprint's date is the account's local posting day, which can differ from the UTC timestamp.
        if (not row or row['state'] != 'posted' or row['currency'] != 'USD' or
                Decimal(row['amount']) * 100 != fp['amountMinor'] or digest(row['description'].encode()) != fp['descriptionSha256']):
            continue
        amount = fp['amountMinor']
        kind = named.get(row['description'])
        if kind is not None:
            if kind not in (OUTFLOW_KINDS if amount < 0 else INFLOW_KINDS):
                continue
            basis = 'Exact description listed in the account-specific bank auto-review policy.'
        elif amount > 0 and policy.get('moneyIn') is True and not row['description'].startswith(review):
            kind, basis = 'other', 'Money into a bank account is outside spending under the bank auto-review policy.'
        else:
            continue
        choices.append({**fp, 'kind': kind, 'basis': basis})
    return choices


def apply_auto_bank_policy(root, config, active, directory, result):
    policy = config['autoBankPolicy']
    require(isinstance(policy, dict) and policy.keys() <= {'from', 'moneyIn', 'descriptions', 'reviewMoneyIn'} and
            isinstance(policy.get('reviewMoneyIn', []), list) and
            all(isinstance(item, str) and item.strip() for item in policy.get('reviewMoneyIn', [])) and
            isinstance(policy.get('from'), str) and date.fromisoformat(policy['from']).isoformat() == policy['from'] and
            policy.get('moneyIn', True) in (True, False) and isinstance(policy.get('descriptions', {}), dict) and
            all(isinstance(k, str) and k and v in OUTFLOW_KINDS + INFLOW_KINDS
                for k, v in policy.get('descriptions', {}).items()), 'invalid_auto_bank_policy')
    binding = read(Path(config['binding']))
    if binding.get('accountKind') == 'credit_card' or (directory / 'decisions.json').is_file() or result['issues']:
        return result
    source = read(Path(config['simplefinConfig']))
    normalized = Path(source['recordsDir']) / 'simplefin/live/runs' / directory.name / 'normalized/transactions.json'
    decisions = auto_bank_choices(read(normalized), result['held'], policy)
    if not decisions:
        return result
    carried = directory / 'carried-decisions.json'
    prior = read(carried)['decisions'] if carried.is_file() else []
    merged = {x['sourceId']: x for x in (*prior, *decisions)}
    atomic(directory / 'decisions.json', encode(dict(schemaVersion=1, decisions=list(merged.values()))))
    result = preview(root, config, active, directory)
    # Only a batch the policy fully resolves is approved. Anything left stays in the queue, alone.
    if not result['issues'] and not result['held'] and (result['inserted'] or result['matched']):
        approve(root, directory.name, result['reviewToken'])
    return result


def fallback_covered(root, config, directory):
    """True when every row of a SnapTrade fallback capture is already in the primary SimpleFIN capture."""
    policy = config['autoFallbackPolicy']
    sources = config['sources']
    require(isinstance(policy, dict) and policy.keys() == {'primary'} and policy['primary'] in sources and
            'simplefinConfig' in sources[policy['primary']], 'invalid_auto_fallback_policy')
    primary = sources[policy['primary']]
    require(read(Path(primary['binding']))['accountId'] == read(Path(config['binding']))['accountId'],
            'invalid_auto_fallback_policy')
    pointer = Path(primary['pointer'])
    if not pointer.is_file():
        return False
    run = read(pointer)['runId']
    require(RUN_ID.fullmatch(run), 'invalid_run_id')
    capture = Path(read(Path(primary['simplefinConfig']))['recordsDir']) / 'simplefin/live/runs' / run / 'normalized/transactions.json'
    if not capture.is_file():
        return False
    provider = (directory / 'provider.json').read_bytes()
    require(digest(provider) == read(directory / 'pointer.json')['providerSha256'], 'us_evidence_input_changed')
    rows = json.loads(provider)['data']
    seen = [(date.fromisoformat(row['postedAt'][:10]), int(Decimal(row['amount']) * 100), row['providerTransactionId'])
            for row in read(capture) if row['state'] == 'posted' and row['currency'] == 'USD']
    used = set()
    for row in rows:
        day, amount = date.fromisoformat(row['settlement_date'][:10]), int(Decimal(str(row['amount'])) * 100)
        match = next((key for posted, value, key in sorted(seen, key=lambda x: abs((x[0] - day).days))
                      if key not in used and value == amount and abs((posted - day).days) <= 3), None)
        if match is None:
            return False
        used.add(match)
    return bool(rows)


def batch_review_rows(config, directory, result):
    """Return only the reviewable USD rows from the pinned provider capture."""
    held = result['held']
    if not held:
        return []
    pointer = read(directory / 'pointer.json')
    if config.get('kind') == 'snaptrade-fallback':
        provider = (directory / 'provider.json').read_bytes()
        require(digest(provider) == pointer['providerSha256'], 'us_evidence_input_changed')
        raw = json.loads(provider)['data']
        rows = []
        for item in held:
            row = item['row']
            value = raw[row - 1]
            amount = int(Decimal(str(value['amount'])) * 100)
            kinds = ['purchase', 'fee', 'tax'] if amount < 0 else ['refund', 'tax', 'card_payment', 'other']
            rows.append(dict(row=row, sourceId=value['id'], day=value['settlement_date'][:10],
                             amount=amount, description=value['description'][:240], reason=item['reason'],
                             kinds=kinds if item['reason'] == 'unreviewed_transaction' else []))
        return rows
    if 'simplefinConfig' not in config or config.get('kind') is not None:
        return []
    source = read(Path(config['simplefinConfig']))
    raw = Path(source['recordsDir']) / 'simplefin/live/runs' / pointer['runId'] / 'normalized/transactions.json'
    indexed = {row['providerTransactionId']: row for row in read(raw)}
    rows = []
    for item in held:
        fp = item.get('fingerprint')
        if not fp:
            rows.append(dict(row=item['row'], reason=item['reason'], kinds=[]))
            continue
        value = indexed[fp['sourceId']]
        require(digest(value['description'].encode()) == fp['descriptionSha256'], 'provider_description_changed')
        amount = fp['amountMinor']
        kinds = list(OUTFLOW_KINDS if amount < 0 else INFLOW_KINDS)
        rows.append(dict(row=item['row'], sourceId=fp['sourceId'], day=fp['postedDate'],
                         amount=amount, description=value['description'][:240], reason=item['reason'],
                         kinds=kinds if item['reason'] == 'unreviewed_transaction' else []))
    return rows


def describe_holds(config, directory, held):
    """Held provider rows with their description and an identity that survives the next capture.

    A capture numbers its rows afresh, so a decision keyed by row alone would not outlive the day.
    """
    rows = {row['row']: row for row in batch_review_rows(config, directory, dict(held=held)) if row.get('sourceId')}
    return [{**item, 'description': rows[item['row']]['description'],
             'observationKey': item.get('observationKey') or
             digest(encode([config['sourceKey'], rows[item['row']]['sourceId']]))}
            if item['row'] in rows else item for item in held]


def batch_review_folder(config):
    if config.get('ownerReview') is True and config.get('publishCommand'):
        folder = Path(config['publishCommand'][-2]).parent / 'owner-review'
        if (folder / '.enabled').is_file():
            return folder


def batch_review_key(source, run, token):
    return digest(encode([source, run, token]))


# Sources whose batches the Data Ops queue lists. Korean workbooks have no per-row choices there:
# approving keeps their unconfirmed rows held and out of spending.
QUEUE_KINDS = (None, 'snaptrade-fallback', 'workbook', 'banksalad-evidence')


def apply_batch_review(root, config, active, directory, result):
    folder = batch_review_folder(config)
    if folder is None or result['issues']:
        return result
    if config.get('kind') not in QUEUE_KINDS:
        return result
    key = batch_review_key(config['sourceKey'], directory.name, result['reviewToken'])
    request = folder / ('batch-' + key + '.json')
    if not request.is_file() or request.is_symlink() or request.stat().st_size > 16384:
        return result
    request_data = read(request)
    picked = request_data['choices']
    require(request_data['key'] == key and isinstance(picked, dict), 'invalid_batch_approval')
    if not picked and not can_keep_holds(result):
        return result
    # Validate the choices before anything is moved, so a refused request leaves the run as it was.
    rows = {str(row['row']): row for row in batch_review_rows(config, directory, result)} if picked else {}
    require(all(number in rows and kind in rows[number]['kinds'] for number, kind in picked.items()),
            'invalid_batch_approval')
    approval = directory / 'approval.json'
    if approval.is_file():
        previous = approval.read_bytes()
        atomic(directory / ('previous-approval-' + digest(previous) + '.json'), previous)
        approval.unlink()
    if not picked:
        result = {**result, 'keepHoldsAllowed': True}
        atomic(directory / 'preview.json', encode(result))
        approve(root, directory.name, result['reviewToken'], keep_holds=bool(result['held']))
        return result
    selected = {rows[number]['sourceId']: kind for number, kind in picked.items()}
    basis = 'Owner classified the exact transaction from the batch review screen.'
    if config.get('kind') == 'snaptrade-fallback':
        target = directory / 'snaptrade-decisions.json'
        packet = read(target) if target.is_file() else dict(
            snapshotSha256=read(directory / 'pointer.json')['providerSha256'], rows=[])
        decisions = {row['sourceId']: row for row in packet['rows']}
        decisions.update({source: dict(sourceId=source, kind=kind, basis=basis) for source, kind in selected.items()})
        packet = {**packet, 'rows': list(decisions.values())}
    else:
        target = directory / 'decisions.json'
        carried = directory / 'carried-decisions.json'
        prior = target if target.is_file() else carried
        decisions = {row['sourceId']: row for row in read(prior)['decisions']} if prior.is_file() else {}
        for item in result['held']:
            fp = item.get('fingerprint', {})
            if fp.get('sourceId') in selected:
                decisions[fp['sourceId']] = {**fp, 'kind': selected[fp['sourceId']], 'basis': basis}
        packet = dict(schemaVersion=1, decisions=list(decisions.values()))
    before = target.read_bytes() if target.is_file() else None
    atomic(target, encode(packet))
    try:
        reviewed = preview(root, {**config, 'keepHeld': True}, active, directory)
        unresolved = {item['row'] for item in reviewed['held']}
        if reviewed['issues'] or any(int(number) in unresolved for number in picked):
            if before is None:
                target.unlink()
            else:
                atomic(target, before)
            atomic(directory / 'preview.json', encode(result))
            return {**result, 'batchReviewConflict': True}
        approve(root, directory.name, reviewed['reviewToken'], keep_holds=bool(reviewed['held']))
        atomic(directory / 'owner-batch-review.json', encode(request_data))
        return reviewed
    except Exception:
        if not (directory / 'approval.json').exists():
            if before is None:
                target.unlink(missing_ok=True)
            else:
                atomic(target, before)
            atomic(directory / 'preview.json', encode(result))
        raise


def publish_review_queue(root, config, results):
    folder = batch_review_folder(config)
    if folder is None:
        return None
    batches = []
    unreadable = []
    for source, status in results.items():
        if status['status'] != 'awaiting_review':
            continue
        scoped = {**config, **config['sources'][source], 'sourceKey': source}
        if scoped.get('kind') not in QUEUE_KINDS:
            continue
        # The queue is a view of the runs. A source it cannot read is listed by
        # name and reason; it never stops the tick or hides the other batches.
        try:
            batches.append(review_queue_batch(root, scoped, source, status))
        except Exception as error:
            unreadable.append(dict(source=source, reason=safe_reason(error)))
    atomic(folder / 'batch-queue.json', encode(dict(batches=batches, unreadable=unreadable,
        checkedAt=datetime.now(ZoneInfo('UTC')).isoformat())))
    return dict(batches=len(batches), unreadable=len(unreadable))


def review_queue_batch(root, scoped, source, status):
    directory = root / 'runs' / status['run']
    result = read(directory / 'preview.json')
    key = batch_review_key(source, directory.name, result['reviewToken'])
    korean = scoped.get('kind') in ('workbook', 'banksalad-evidence')
    rows = ([dict(row=item['row'], workbook=item.get('workbook'), reason=item['reason'], kinds=[])
             for item in result['held']] if korean else batch_review_rows(scoped, directory, result))
    return dict(key=key, source=source, account=read(Path(scoped['binding']))['accountId'],
                currency='KRW' if korean else 'USD',
                awaitingSince=status['awaitingSince'], inserted=result['inserted'],
                matched=result['matched'], held=len(result['held']), issueCount=len(result['issues']),
                ready=result.get('reviewRows', []),
                conflict=status.get('batchReviewConflict', False), rows=[
                    {k: v for k, v in row.items() if k != 'sourceId'} for row in rows],
                canApprove=scoped.get('kind') in QUEUE_KINDS and not result['issues'] and can_keep_holds(result))


def tick_source(root, config, runs, active, key=None):
    file = Path(config['pointer'])
    if key is not None and not file.is_file():
        return dict(status='awaiting_source')
    pointer = file.read_bytes()
    info = json.loads(pointer)
    require(key is None or info.get('connectionKey') == key, 'source_pointer_mismatch')
    run = info['runId']
    require(RUN_ID.fullmatch(run), 'invalid_run_id')
    directory = runs / run
    if (directory / 'rejected.json').is_file():
        reason = read(directory / 'rejected.json').get('reason')
        if reason in ('covered_by_primary', 'nothing_new', 'account_missing'):
            return dict(status=reason, run=run)
        return dict(status='awaiting_source')
    published = directory == runs / active or (directory / 'published.json').is_file()
    if not published:
        directory.mkdir(exist_ok=True)
        pinned = directory / 'pointer.json'
        if pinned.exists():
            require(pinned.read_bytes() == pointer, 'source_pointer_changed')
        else:
            atomic(pinned, pointer)
    for item in sorted(runs.iterdir()):
        if item.name == active or (item / 'published.json').is_file() or (item / 'rejected.json').is_file() or not (item / 'approval.json').is_file():
            continue
        if item != directory and (key is None or has_source(item, key)):
            result = preview(root, config, active, item)
            if accepted(item, result):
                return apply(root, config, active, item, result)
    if published:
        prior = (runs / active / 'snapshot.json').read_bytes()
        receipt = publish(config, digest(prior), prior)
        return dict(status='already_published', run=run, **receipt)
    if key is not None and config.get('carryDecisions'):
        carry_decisions(runs, directory, key, active)
    result = preview(root, config, active, directory)
    if result['status'] == 'already_applied':
        return dict(status='already_applied', run=run, inserted=0, matched=0)
    if no_posted_activity(result):
        return dict(status='no_posted_activity', run=run, pendingIgnored=result['pendingIgnored'])
    if not (directory / 'approval.json').is_file():
        if ('pendingIgnored' in result and result['matched'] > 0 and result['inserted'] == 0
                and not result['issues'] and not result['held']):
            approve(root, run, result['reviewToken'])
        elif 'autoCardPolicy' in config:
            result = apply_auto_card_policy(root, config, active, directory, result)
        elif 'autoBankPolicy' in config:
            result = apply_auto_bank_policy(root, config, active, directory, result)
        elif ('autoFallbackPolicy' in config and not (directory / 'snaptrade-decisions.json').is_file()
              and fallback_covered(root, config, directory)):
            # The primary capture already holds every row: importing this one would only add duplicates.
            atomic(directory / 'rejected.json', encode(dict(run=run, source=key, reason='covered_by_primary')))
            return dict(status='covered_by_primary', run=run)
        elif 'banksaladSpending' in config:
            reason = closing_reason(root, config, active, directory, result)
            if reason:
                # Closing this export lets the next one be queued.
                atomic(directory / 'rejected.json', encode(dict(run=run, source=key, reason=reason)))
                return dict(status=reason, run=run)
    if key is not None and not accepted(directory, result):
        result = apply_batch_review(root, config, active, directory, result)
    if accepted(directory, result):
        return apply(root, config, active, directory, result)
    return dict(status='awaiting_review', run=run, held=len(result['held']), inserted=result['inserted'], matched=result['matched'],
                batchReviewConflict=result.get('batchReviewConflict', False))


def preview(root, config, active, directory):
    run = read(directory / 'pointer.json')['runId']
    require(RUN_ID.fullmatch(directory.name) and RUN_ID.fullmatch(run) and
            (directory.name == run or (config.get('kind') is None and reviewed_capture_name(directory.name, run))),
            'invalid_review_directory')
    ledger = directory / STORAGE
    ledger.parent.mkdir(parents=True, exist_ok=True)
    parent = root / 'runs' / active / STORAGE
    clone(parent, ledger)
    copy_evidence(parent, ledger)
    result = cli(config, directory)
    require(result['status'] == 'preview' or (config.get('kind') in ('workbook', 'banksalad-evidence', 'us-evidence', 'snaptrade-card', 'snaptrade-fallback') and
            result['status'] == 'already_applied'), 'unexpected_preview_status')
    if config.get('kind') in ('workbook', 'banksalad-evidence') or config.get('keepHeld') is True:
        result['keepHoldsAllowed'] = True
    if 'banksaladSpending' in config:
        result['approvableWithoutRows'] = True
    atomic(directory / 'preview.json', encode(result))
    return result


def copy_evidence(parent, ledger):
    source = parent.parent.parent
    target = ledger.parent.parent
    for archive in ('records', 'records/spending'):
        folder = source / archive
        if folder.is_dir():
            shutil.copytree(folder, target / archive, dirs_exist_ok=True,
                            ignore=shutil.ignore_patterns('spending'))
    for name in ('category-hints.json', 'account-labels.json'):
        if (source / name).is_file():
            shutil.copyfile(source / name, target / name)


def accepted(directory, result):
    approval = directory / 'approval.json'
    if not approval.is_file() or result['status'] != 'preview' or result['issues'] or no_posted_activity(result):
        return False
    marker = read(approval)
    return (marker.get('reviewToken') == result['reviewToken'] and marker.get('keptHolds', []) == result['held']
            and (not result['held'] or result.get('keepHoldsAllowed') is True))


def resolve_inbox_workbook_holds(root, directory, prior, account):
    pointer = read(directory / 'pointer.json')
    checksum = pointer['bankSaladSha256']
    with closing(db_at(directory / STORAGE)) as db:
        linked = {row for row, in db.execute("""
            SELECT review.row_number
            FROM spending_workbook_review review
            JOIN spending_workbook batch ON batch.batch_id = review.batch_id
            JOIN spending_transaction txn ON txn.id = review.transaction_id
            WHERE batch.record_sha256 = ? AND txn.account_id = ? AND review.workbook = 'banksalad'
        """, (checksum, account))}
        if db.execute("SELECT 1 FROM sqlite_master WHERE name = 'spending_banksalad_evidence'").fetchone():
            linked.update(row for row, in db.execute("""
                SELECT review.row_number
                FROM spending_banksalad_evidence review
                JOIN spending_banksalad_batch batch ON batch.id = review.batch_id
                JOIN spending_transaction txn ON txn.id = review.transaction_id
                WHERE json_extract(batch.pointer, '$.bankSaladSha256') = ?
                  AND txn.account_id = ? AND batch.account_id = ?
            """, (checksum, account, account)))
    packet = json.loads(prior)
    holds = packet['snapshot']['holds']
    remaining = []
    for hold in holds:
        if isinstance(hold, dict) and hold.get('source') == 'banksalad' and \
                hold.get('accountId') == account and hold.get('row') in linked:
            run = str(hold.get('ingestSource', '')).rsplit(':', 1)[-1]
            if RUN_ID.fullmatch(run):
                origin = root / 'runs' / run / 'pointer.json'
                if origin.is_file() and read(origin).get('bankSaladSha256') == checksum:
                    continue
        remaining.append(hold)
    if remaining == holds:
        return prior, linked
    packet['snapshot']['holds'] = remaining
    return encode(packet), linked


def drop_replaced_holds(directory, prior, source, account, held):
    """Drop earlier holds that this BankSalad export replaces.

    A row held again is listed afresh, with its current row number and reason. A hold of this
    source with the owner key of a new one is the same row under an earlier description, and two
    entries with one key could never be decided. A hold of this source without a row identity,
    dated inside the export, could never be matched to a row.
    """
    pointer = read(directory / 'pointer.json')
    again = {hold['observationKey'] for hold in held if hold.get('observationKey')}
    owner_keys = {owner_hold_key(published_hold(hold, account, 'KRW', None)) for hold in held}

    def replaced(hold):
        if hold.get('observationKey') in again:
            return True
        if not str(hold.get('ingestSource', '')).startswith(source + ':'):
            return False
        return owner_hold_key(hold) in owner_keys or (
                not hold.get('observationKey') and pointer['from'] <= (hold.get('date') or '') <= pointer['to'])

    packet = json.loads(prior)
    holds = packet['snapshot']['holds']
    remaining = [hold for hold in holds if not (isinstance(hold, dict) and replaced(hold))]
    if remaining == holds:
        return prior
    packet['snapshot']['holds'] = remaining
    return encode(packet)


def apply(root, config, active, directory, preview_result):
    result = cli(config, directory, preview_result['reviewToken'])
    require(result['status'] == 'applied' and not result['issues']
            and all(result.get(key) == preview_result.get(key)
                    for key in ('inserted', 'matched', 'totals', 'held', 'evidenceLinked', 'resolvedKeys')), 'approval_result_changed')
    parent = root / 'runs' / active
    before = (parent / 'snapshot.json').read_bytes()
    account = read(Path(config['binding']))['accountId']
    workbook = config.get('kind') in ('workbook', 'banksalad-evidence')
    source_key = config.get('sourceKey')
    if workbook or config.get('kind') in ('us-evidence', 'snaptrade-card', 'snaptrade-fallback'):
        # An overlapping export may omit earlier unresolved observations.
        # Keep those receipts unless a separate evidence review resolves them.
        source_key = f'{source_key}:{directory.name}'
    prior, linked = (resolve_inbox_workbook_holds(root, directory, before, account)
                     if config.get('issuerWindow') is True else (before, set()))
    holds = [hold for hold in result['held']
             if hold.get('workbook') != 'banksalad' or hold['row'] not in linked]
    if config.get('sourceKey'):
        holds = describe_holds(config, directory, holds)
    if 'banksaladSpending' in config:
        prior = drop_replaced_holds(directory, prior, config['sourceKey'], account, holds)
    after = projection(parent / STORAGE, directory / STORAGE, prior, account, result['inserted'],
                       config.get('accountLabels'), 'KRW' if workbook else 'USD', source_key,
                       holds if preview_result.get('keepHoldsAllowed') else None,
                       result.get('resolvedKeys', ()))
    if config.get('ownerReview') is True:
        packet = json.loads(after)
        original_holds = list(packet['snapshot']['holds'])
        keep_unresolved_owner_holds(directory / STORAGE, packet)
        if packet['snapshot']['holds'] != original_holds:
            after = encode(packet)
    atomic(directory / 'snapshot.json', after)
    journal = dict(parentRun=active, parentSnapshotSha256=digest(before), snapshotSha256=digest(after),
                   ledgerSha256=digest((directory / STORAGE).read_bytes()), inserted=result['inserted'],
                   matched=result['matched'])
    if config.get('carryDecisions'):
        evidence_hash = result.get('evidenceSha256')
        applied_evidence(directory, evidence_hash)
        journal['evidenceSha256'] = evidence_hash
    atomic(directory / 'prepared.json', encode(journal))
    return finish(root, config, directory.name, journal)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='action', required=True)
    for name in ('tick', 'approve'):
        item = sub.add_parser(name)
        item.add_argument('config', type=Path)
        if name == 'approve':
            item.add_argument('run')
            item.add_argument('token')
            item.add_argument('--keep-holds', action='store_true')
    for action in ('enqueue-workbook', 'enqueue-us'):
        item = sub.add_parser(action)
        item.add_argument('config', type=Path)
        item.add_argument('source')
        item.add_argument('banksalad', type=Path)
        item.add_argument('issuer', type=Path)
        item.add_argument('period_start')
        item.add_argument('period_end')
    item = sub.add_parser('reject-workbook')
    item.add_argument('config', type=Path)
    item.add_argument('source')
    item.add_argument('run')
    item = sub.add_parser('receive')
    item.add_argument('snapshot', type=Path)
    item.add_argument('url')
    item.add_argument('previous')
    args = parser.parse_args()
    if args.action == 'receive':
        body = sys.stdin.buffer.read(25_000_001)
        require(len(body) <= 25_000_000, 'publication_too_large')
        result = receive(args.snapshot, args.previous, body, lambda candidate, previous: public_check(args.url, candidate, previous))
    else:
        config = read(args.config)
        root = args.config.resolve().parent
        with locked(root / '.runner.lock'):
            if args.action == 'approve':
                approve(root, args.run, args.token, args.keep_holds)
                result = dict(status='approved', run=args.run)
            elif args.action in ('enqueue-workbook', 'enqueue-us'):
                result = enqueue_workbook(root, config, args.source, args.banksalad, args.issuer,
                                          args.period_start, args.period_end, args.action == 'enqueue-us')
            elif args.action == 'reject-workbook':
                result = reject_workbook(root, config, args.source, args.run)
            else:
                try:
                    result = tick(root, config)
                except Exception as error:
                    atomic(root / 'status.json', encode(dict(status='failed', reason=safe_reason(error),
                                                             sources=last_sources(root))))
                    raise
                if result['status'] == 'published':
                    result['sources'] = last_sources(root)
                atomic(root / 'status.json', encode(result))
    print(encode(result).decode().rstrip())
    if result.get('status') == 'attention_required':  # A publication receipt has no status.
        sys.exit(1)


def safe_reason(error):
    reason = str(error)
    return reason if re.fullmatch(r'[a-z_]+', reason) else 'spending_pipeline_failed'


def last_sources(root):
    try:
        return read(root / 'status.json').get('sources', {})
    except (OSError, ValueError):
        return {}


if __name__ == '__main__':
    os.umask(0o077)
    try:
        main()
    except Exception as error:
        print(safe_reason(error), file=sys.stderr)
        sys.exit(1)
