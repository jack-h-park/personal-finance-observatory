"""Identify stable spending workbooks and retain checksum-addressed originals."""
from copy import copy
from datetime import date, datetime
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import runpy
import stat
import struct
import sys
import tempfile
import time
import zipfile
import zlib

reader = runpy.run_path(str(Path(__file__).with_name('read-spending-workbooks.py')))
MAX_INPUT = 16 * 1024 * 1024
MAX_EXPANDED = 64 * 1024 * 1024
CHUNK = 64 * 1024


def stable_bytes(path, now):
    status = path.lstat()
    if not stat.S_ISREG(status.st_mode) or not 0 < status.st_size <= MAX_INPUT:
        raise ValueError('invalid_file')
    if now - status.st_mtime < 120:
        raise ValueError('waiting_for_copy')
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as stream:
        before = os.fstat(stream.fileno())
        if not stat.S_ISREG(before.st_mode) or (before.st_dev, before.st_ino) != (status.st_dev, status.st_ino):
            raise ValueError('waiting_for_copy')
        data = stream.read(MAX_INPUT + 1)
        after = path.lstat()
    if len(data) != status.st_size or (after.st_ino, after.st_size, after.st_mtime_ns) != (
            status.st_ino, status.st_size, status.st_mtime_ns):
        raise ValueError('waiting_for_copy')
    return data


def check_expansion(data):
    """Refuse a workbook whose parts really expand beyond the limit, whatever sizes they declare."""
    total = 0
    with zipfile.ZipFile(BytesIO(data)) as archive:
        for member in archive.infolist():
            # zipfile bounds how far one read expands only for these methods.
            if member.flag_bits & 1 or member.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                raise ValueError('unsupported_workbook')
            # zipfile hides what follows the declared size, so read as if more had been declared.
            whole = copy(member)
            whole.file_size = sys.maxsize
            size = 0
            try:
                with archive.open(whole) as stream:
                    while chunk := stream.read(CHUNK):
                        size += len(chunk)
                        if total + size > MAX_EXPANDED:
                            raise ValueError('workbook_too_large')
            except (zipfile.BadZipFile, zlib.error, EOFError, RuntimeError, struct.error) as error:
                raise ValueError('invalid_workbook') from error
            if size != member.file_size:
                raise ValueError('invalid_workbook')
            total += size


def identify(data, binding):
    check_expansion(data)
    book = reader['load_workbook'](BytesIO(data), read_only=True, data_only=True, keep_links=False)
    try:
        if '가계부 내역' in book.sheetnames:
            items = reader['sheet'](book, '가계부 내역', reader['BANKSALAD_COLUMNS'])
            dates = [row[0].date() if isinstance(row[0], datetime) else row[0] for _, row in items]
            if not dates or not all(isinstance(day, date) for day in dates):
                raise ValueError('invalid_banksalad_period')
            return 'banksalad', min(dates).isoformat(), max(dates).isoformat()
        if {'■ 카드이용내역', '■ 국내이용내역'} <= set(book.sheetnames):
            start, end, *_ = reader['samsung'](book, binding['samsungCardNumber'], binding['accountId'])
            return 'samsung', start, end
        raise ValueError('unsupported_workbook')
    finally:
        book.close()


def save(target, body):
    if target.exists():
        if target.read_bytes() != body:
            raise ValueError('intake_archive_changed')
        return
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as temp:
        pending = Path(temp.name)
        try:
            temp.write(body)
            temp.flush()
            os.fsync(temp.fileno())
            os.replace(pending, target)
        finally:
            pending.unlink(missing_ok=True)


def has_card(path, card):
    """Whether this issuer workbook lists the card; a month without its use does not."""
    book = reader['load_workbook'](path, read_only=True, data_only=True, keep_links=False)
    try:
        return any(values[0] == card['samsungCardNumber'] and values[1] == card.get('samsungHolder', '본인')
                   for _, values in reader['sheet'](book, '■ 국내이용내역', reader['SAMSUNG_COLUMNS']))
    finally:
        book.close()


def scan(folder, stage, binding, now=time.time, ledger=None, accounts=None, cards=()):
    originals = stage / 'originals'
    index = stage / 'index'
    for path in (originals, index):
        path.mkdir(parents=True, exist_ok=True, mode=0o700)
    files = []
    documents = []
    reconcile = runpy.run_path(str(Path(__file__).with_name('spending-issuer-document.py')))['reconcile'] if accounts else None
    for path in sorted(folder.iterdir()):
        if path.name.startswith('.') or path.suffix.lower() not in ('.xlsx', '.xls', '.csv', '.pdf'):
            continue
        report = {'filename': path.name}
        try:
            modified = path.lstat().st_mtime_ns
            data = stable_bytes(path, now())
            checksum = hashlib.sha256(data).hexdigest()
            report['sha256'] = checksum
            entry = index / (checksum + '.json')
            if entry.is_file():
                report.update(json.loads(entry.read_bytes()))
                if hashlib.sha256((originals / (checksum + report['suffix'])).read_bytes()).hexdigest() != checksum:
                    raise ValueError('intake_archive_changed')
            else:
                suffix = path.suffix.lower()
                save(originals / (checksum + suffix), data)
                # One scan writes markers in filename order, so only the file's own time tells which is newer.
                marker = {'suffix': suffix, 'status': 'unsupported_format', 'modifiedNs': modified}
                if suffix == '.xlsx':
                    try:
                        kind, start, end = identify(data, binding)
                        marker.update(status='archived', kind=kind, start=start, end=end)
                    except (ValueError, KeyError, TypeError, zipfile.BadZipFile):
                        marker['status'] = 'unsupported_workbook'
                save(entry, json.dumps(marker).encode())
                report.update(marker)
        except (OSError, ValueError) as error:
            report['status'] = 'waiting_for_copy' if str(error) == 'waiting_for_copy' else 'failed'
        if reconcile and report['status'] == 'unsupported_format' and report.get('suffix') in ('.csv', '.pdf'):
            try:
                document = reconcile(originals / (checksum + report['suffix']), path.name, ledger, accounts)
                if document:
                    report['status'] = 'reconciled'
                    documents.append({**document, 'sha256': checksum})
            except (ValueError, OSError, TypeError, KeyError, ArithmeticError):
                report['status'] = 'issuer_review_needed'
        files.append(report)
    catalog = {path.stem: json.loads(path.read_bytes()) for path in sorted(index.glob('*.json'))}
    banks = [(key, value) for key, value in catalog.items() if value.get('kind') == 'banksalad']
    issuers = [(key, value) for key, value in catalog.items() if value.get('kind') == 'samsung']
    pairs = [dict(bank=bank, issuer=issuer, start=bs['start'], end=bs['end'])
             for bank, bs in banks for issuer, card in issuers
             if max(bs['start'], card['start']) <= min(bs['end'], card['end'])]
    for report in files:
        if report['status'] == 'archived' and not any(report['sha256'] in (p['bank'], p['issuer']) for p in pairs):
            report['status'] = 'waiting_for_companion'
    result = {'files': files, 'pairs': pairs, 'documents': documents}
    if cards:
        paired = {pair['issuer'] for pair in pairs}
        result['cardIssuers'] = [[issuer for issuer in sorted(paired)
                                  if has_card(originals / (issuer + catalog[issuer]['suffix']), card)] for card in cards]
    return result


if __name__ == '__main__':
    os.umask(0o077)
    inbox, work, binding_file = map(Path, sys.argv[1:4])
    ledger = Path(sys.argv[4]) if len(sys.argv) > 4 else None
    accounts = json.loads(sys.argv[5]) if ledger else None
    cards = [json.loads(Path(path).read_bytes()) for path in json.loads(sys.argv[6])] if len(sys.argv) > 6 else ()
    print(json.dumps(scan(inbox, work, json.loads(binding_file.read_bytes()), ledger=ledger, accounts=accounts, cards=cards)))
