from datetime import datetime, timezone
from email import message_from_bytes, policy
from email.message import EmailMessage
import hashlib
import imaplib
import re
import importlib.util
from io import BytesIO, StringIO
import json
import os
from pathlib import Path
import shutil
import ssl
import stat
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import warnings
import zipfile
import zlib

from openpyxl import Workbook

import spending_daily_test

spec = importlib.util.spec_from_file_location('banksalad_mail', Path(__file__).parents[1] / 'scripts/banksalad-mail.py')
mail = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mail)

DOMAIN = 'banksalad.com'
PASSWORD = b'invented-0000'
PASS = 'mx.google.com; dkim=pass header.i=@banksalad.com header.s=one header.b=AbCd'
INVALID = ('invalid_attachment', None, {})
REJECTED = ('password_rejected', None, {})


def received(*headers, body=None):
    """A mail as parsed from the wire, so that header values keep their raw form."""
    lines = ''.join(f'{name}: {value}\r\n' for name, value in headers).encode()
    return message_from_bytes(lines + (body or EmailMessage()).as_bytes(policy=policy.SMTP), policy=policy.default)


def signed(*results, sender=mail.EXPORT_ADDRESS):
    return received(*(('Authentication-Results', value) for value in results), ('From', sender))


def carrying(*files):
    body = EmailMessage()
    body.set_content('Sample text')
    for name, data, subtype in files:
        body.add_attachment(data, maintype='application', subtype=subtype, filename=name)
    return received(('From', mail.EXPORT_ADDRESS), body=body)


def workbook(sheets):
    book = Workbook()
    book.remove(book.active)
    for name, rows in sheets.items():
        sheet = book.create_sheet(name)
        for row in rows:
            sheet.append(row)
    stream = BytesIO()
    book.save(stream)
    return stream.getvalue()


def packed(*members, method=zipfile.ZIP_DEFLATED):
    stream = BytesIO()
    with zipfile.ZipFile(stream, 'w', method) as archive:
        for name, data in members:
            archive.writestr(name, data)
    return stream.getvalue()


def encrypted(name, data):
    with tempfile.TemporaryDirectory() as folder:
        source, target = Path(folder, name), Path(folder, 'out.zip')
        source.write_bytes(data)
        subprocess.run(['/usr/bin/zip', '-q', '-j', '-P', PASSWORD.decode(), target, source], check=True)
        return target.read_bytes()


def with_method(data, method):
    """The same archive claiming another compression method in both of its headers."""
    data, central = bytearray(data), data.rindex(b'PK\x01\x02')
    data[8:10] = data[central + 10:central + 12] = method.to_bytes(2, 'little')
    return bytes(data)


class SenderTest(unittest.TestCase):
    def judge(self, *results, **options):
        return mail.judge_sender(signed(*results, **options), DOMAIN)

    def test_accepts_the_export_address_signed_by_the_domain(self):
        for result in (
                PASS,
                'mx.google.com; dkim=pass header.i=@mail.banksalad.com',
                'mx.google.com; dkim=pass header.d=banksalad.com',
                'MX.Google.com;\r\n       DKIM=Pass (sample (nested) note) header.i=@BankSalad.com;\r\n       spf=pass',
                'mx.google.com; dkim=pass header.i=@relay.example; dkim=pass header.i=@banksalad.com'):
            with self.subTest(result):
                self.assertIsNone(self.judge(result))
        self.assertIsNone(self.judge(PASS, sender='Sample <Export-NoReply@BankSalad.com>'))
        self.assertIsNone(mail.judge_sender(signed(PASS), 'BankSalad.COM'))

    def test_lists_every_passing_domain(self):
        message = signed('mx.google.com; dkim=pass header.i=@Relay.example; dkim=fail header.i=@bad.example;'
                         ' dkim=pass header.i=user@banksalad.com')
        self.assertEqual(mail.signing_domains(message), {'relay.example', 'banksalad.com'})

    def test_reports_a_missing_or_foreign_signature(self):
        for result in (
                'mx.google.com; dkim=pass header.i=@notbanksalad.com',
                'mx.google.com; dkim=pass header.i=@banksalad.com.example',
                'mx.google.com; dkim=fail header.i=@banksalad.com',
                'mx.google.com; dkim=passed header.i=@banksalad.com',
                'mx.google.com; dkim=pass header.i=banksalad.com',
                'mx.google.com; dkim=pass; spf=pass header.i=@banksalad.com',
                'mx.google.com; spf=pass smtp.mailfrom=banksalad.com; dmarc=pass header.from=banksalad.com',
                'mx.example.com; dkim=pass header.i=@banksalad.com',
                'mx.google.com.example; dkim=pass header.i=@banksalad.com',
                'dkim=pass header.i=@banksalad.com',
                ''):
            with self.subTest(result):
                self.assertEqual(self.judge(result), 'unverified')
        self.assertEqual(self.judge(), 'unverified')
        self.assertEqual(mail.judge_sender(signed('mx.google.com; dkim=pass header.d=other.example.'), ''), 'unverified')

    def test_reads_only_the_topmost_result(self):
        for top in ('mx.google.com; dkim=fail header.i=@banksalad.com', 'mx.example.com; dkim=none'):
            self.assertEqual(self.judge(top, PASS), 'unverified')

    def test_ignores_a_pass_inside_text_the_sender_controls(self):
        inner = 'x; dkim=pass header.i=@banksalad.com ;'
        for result in (
                f'mx.google.com; spf=pass smtp.mailfrom="{inner}"@other.example',
                f'mx.google.com; spf=pass smtp.mailfrom="a\\"{inner}"@other.example',
                f'mx.google.com; spf=pass ({inner}) smtp.mailfrom=other.example',
                f'mx.google.com; spf=pass (a (b) {inner}) smtp.mailfrom=other.example',
                f'mx.google.com; spf=pass (a \\) {inner}) smtp.mailfrom=other.example',
                f'mx.google.com; spf=pass (unclosed {inner}',
                'mx.google.com; dkim=pass header.i="@banksalad.com"',
                'mx.google.com; dkim=pass header.i=@banksalad.com(x).evil.com',
                # Decoding an encoded word would turn one atom into a result of its own.
                'mx.google.com; spf=pass smtp.mailfrom='
                ' =?utf-8?q?x=3B_dkim=3Dpass_header=2Ei=3D=40banksalad=2Ecom_=3B?= @other.example'):
            with self.subTest(result):
                self.assertEqual(self.judge(result), 'unverified')

    def test_ignores_mail_from_anyone_else(self):
        for sender in (
                'someone@other.example',
                '"export-noreply@banksalad.com" <someone@other.example>',
                'export-noreply@banksalad.com, someone@other.example',
                'Sample: export-noreply@banksalad.com;',
                'export-noreply@banksalad.com.example',
                '=?utf-8?q?a=0D=0Ab?= <', '<<>>,;:', '@', ''):
            with self.subTest(sender):
                self.assertEqual(self.judge(PASS, sender=sender), 'ignored')
        self.assertEqual(mail.judge_sender(received(('Authentication-Results', PASS)), DOMAIN), 'ignored')
        twice = received(('Authentication-Results', PASS), ('From', mail.EXPORT_ADDRESS), ('From', mail.EXPORT_ADDRESS))
        self.assertEqual(mail.judge_sender(twice, DOMAIN), 'ignored')

    def test_judges_an_overlong_header_without_parsing_it(self):
        for name, value, expected in (
                ('From', '\\' * 100_000, 'ignored'),
                ('From', 'a, ' * 33_000 + mail.EXPORT_ADDRESS, 'ignored'),
                ('Authentication-Results', PASS + ' ;' * 50_000, 'unverified')):
            headers = {'Authentication-Results': PASS, 'From': mail.EXPORT_ADDRESS, name: value}
            message = received(*headers.items())
            with self.subTest(name):
                started = time.perf_counter()
                self.assertEqual(mail.judge_sender(message, DOMAIN), expected)
                self.assertLess(time.perf_counter() - started, 0.5)

    def test_header_limits_are_inclusive(self):
        address = f'<{mail.EXPORT_ADDRESS}>'
        for length, expected in ((1000, None), (1001, 'ignored')):
            sender = 'a' * (length - len(address) - 1) + ' ' + address
            self.assertEqual(self.judge(PASS, sender=sender), expected)
        for length, expected in ((16_384, None), (16_385, 'unverified')):
            self.assertEqual(self.judge(PASS + ';' + 'a' * (length - len(PASS) - 1)), expected)


class ExportTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        assert Path('/usr/bin/zip').exists(), 'these tests need /usr/bin/zip'
        header = mail.inbox['reader']['BANKSALAD_COLUMNS']
        row = ('10:00', '지출', '식비', '미분류', 'Sample shop', -1000, 'KRW', 'Sample card', None)
        cls.book = workbook({'가계부 내역': [header, (datetime(2026, 12, 3), *row), (datetime(2026, 11, 4), *row)]})
        cls.locked = encrypted('sample.xlsx', cls.book)
        cls.ok = ('ok', cls.book, {'start': '2026-11-04', 'end': '2026-12-03'})

    def open(self, data, password=PASSWORD, name='sample.zip', subtype='zip'):
        return mail.open_export(carrying((name, data, subtype)), password)

    def test_opens_the_workbook_with_its_period(self):
        self.assertEqual(self.open(self.locked), self.ok)
        self.assertEqual(self.open(packed(('SAMPLE.XLSX', self.book))), self.ok)

    def test_finds_the_zip_by_name_or_type(self):
        self.assertEqual(self.open(self.locked, name='SAMPLE.ZIP', subtype='octet-stream'), self.ok)
        self.assertEqual(self.open(self.locked, name='sample', subtype='x-zip-compressed'), self.ok)
        image = ('logo.png', b'sample', 'octet-stream')
        self.assertEqual(mail.open_export(carrying(image, ('a.zip', self.locked, 'zip')), PASSWORD), self.ok)

    def test_reports_a_wrong_password(self):
        for password in (b'other', b''):
            self.assertEqual(self.open(self.locked, password), REJECTED)

    def test_reads_a_damaged_member_by_whether_it_is_encrypted(self):
        # One wrong password in 256 passes the check byte and only fails later.
        plain = packed(('sample.xlsx', self.book))
        for error in (zipfile.BadZipFile('bad checksum'), zlib.error('bad data')):
            with self.subTest(error), patch.object(zipfile.ZipExtFile, 'read', side_effect=error):
                self.assertEqual(self.open(self.locked), REJECTED)
                self.assertEqual(self.open(plain), INVALID)

    def test_refuses_methods_python_cannot_read(self):
        # Method 99 is AES; no password would help.
        plain = packed(('sample.xlsx', self.book))
        for data in (self.locked, plain):
            self.assertEqual(self.open(with_method(data, 99)), INVALID)
        strong = bytearray(self.locked)
        for flags in (6, strong.rindex(b'PK\x01\x02') + 8):
            strong[flags] |= 0x40
        self.assertEqual(self.open(bytes(strong)), INVALID)

    def test_refuses_bzip2(self):
        # zipfile limits how far a read expands only for deflate.
        self.assertEqual(self.open(packed(('sample.xlsx', self.book), method=zipfile.ZIP_BZIP2)), INVALID)

    def test_refuses_lzma(self):
        self.assertEqual(self.open(packed(('sample.xlsx', self.book), method=zipfile.ZIP_LZMA)), INVALID)

    def test_refuses_anything_but_one_zip_with_one_workbook(self):
        sample = ('sample.xlsx', self.book)
        archive = ('a.zip', self.locked, 'zip')
        self.assertEqual(mail.open_export(carrying(), PASSWORD), INVALID)
        self.assertEqual(mail.open_export(carrying(('sample.xlsx', self.book, 'octet-stream')), PASSWORD), INVALID)
        self.assertEqual(mail.open_export(carrying(archive, archive), PASSWORD), INVALID)
        for data in (packed(), packed(sample, ('other.xlsx', self.book)), packed(('sample.pdf', self.book)),
                     packed(('sample.xlsx/', b'')), b'not a zip', b'', self.locked[:200]):
            with self.subTest(size=len(data)):
                self.assertEqual(self.open(data), INVALID)

    def test_does_not_look_inside_a_forwarded_mail(self):
        inner = carrying(('a.zip', self.locked, 'zip'))
        body = EmailMessage()
        body.set_content('Sample text')
        body.add_attachment(inner)
        self.assertEqual(mail.open_export(received(body=body), PASSWORD), INVALID)
        body.add_attachment(self.locked, maintype='application', subtype='zip', filename='b.zip')
        self.assertEqual(mail.open_export(received(body=body), PASSWORD), self.ok)

    def test_refuses_other_workbooks(self):
        for data in (workbook({'■ 카드이용내역': [], '■ 국내이용내역': []}), workbook({'Sample': [('a',)]}),
                     workbook({'가계부 내역': [mail.inbox['reader']['BANKSALAD_COLUMNS']]}),
                     workbook({'가계부 내역': [('a', 'b')]}), b'not a workbook'):
            self.assertEqual(self.open(packed(('sample.xlsx', data))), INVALID)
        with patch.dict(mail.inbox, identify=lambda data, binding: ('samsung', '2026-11-04', '2026-12-03')):
            self.assertEqual(self.open(self.locked), INVALID)

    def test_limits_the_zip_and_the_member(self):
        self.assertEqual(mail.MAX_FILE, 16 * 1024 * 1024)
        # Stored, the archive is larger than its member, so only the archive is over the limit.
        stored = packed(('sample.xlsx', self.book), method=zipfile.ZIP_STORED)
        # A workbook of stored parts compresses, so only the member is over the limit.
        with zipfile.ZipFile(BytesIO(self.book)) as parts:
            loose = packed(*((name, parts.read(name)) for name in parts.namelist()), method=zipfile.ZIP_STORED)
        small = packed(('sample.xlsx', loose))
        self.assertLess(len(small), len(loose) - 1)
        for data, size in ((stored, len(stored)), (small, len(loose))):
            with patch.object(mail, 'MAX_FILE', size):
                self.assertEqual(self.open(data)[0], 'ok')
            with patch.object(mail, 'MAX_FILE', size - 1):
                self.assertEqual(self.open(data), INVALID)

    def test_never_uses_the_member_name_as_a_path(self):
        with tempfile.TemporaryDirectory() as folder:
            inner = Path(folder, 'a/b')
            inner.mkdir(parents=True)
            before = sorted(Path(folder).rglob('*'))
            self.addCleanup(os.chdir, os.getcwd())
            os.chdir(inner)
            self.assertEqual(self.open(packed(('../../x.xlsx', self.book))), self.ok)
            self.assertEqual(sorted(Path(folder).rglob('*')), before)
            os.chdir(Path(__file__).parent)

    def test_judges_malformed_parts(self):
        for part in ('Content-Type: application/zip; name*=x\'\'%zz; name*1*="\r\n\r\n!!!',
                     'Content-Type: application/zip\r\nContent-Transfer-Encoding: base64\r\n\r\n!!!=',
                     'Content-Type: multipart/mixed; boundary=\r\n\r\n--\r\n',
                     'Content-Disposition: attachment; filename*0*=a.zip; filename*0*=\r\n\r\nx'):
            with self.subTest(part):
                message = message_from_bytes(part.encode(), policy=policy.default)
                self.assertEqual(mail.open_export(message, PASSWORD), INVALID)


class HostileWorkbookTest(unittest.TestCase):
    """The workbook is an archive of its own, and a mail can bring one no spreadsheet program wrote."""

    @classmethod
    def setUpClass(cls):
        cls.identify = staticmethod(mail.inbox['identify'])
        cls.scope = cls.identify.__globals__
        cls.columns = mail.inbox['reader']['BANKSALAD_COLUMNS']
        row = (datetime(2026, 11, 4), '10:00', '지출', '식비', '미분류', 'Sample shop', -1000, 'KRW', 'Sample card', None)
        cls.book = workbook({'가계부 내역': [cls.columns, row]})

    def rebuilt(self, *extra, method=zipfile.ZIP_DEFLATED, edit=lambda name, data: data):
        with zipfile.ZipFile(BytesIO(self.book)) as parts:
            members = [(name, edit(name, parts.read(name))) for name in parts.namelist()]
        return packed(*members, *extra, method=method)

    def outcome(self, book):
        return mail.open_export(carrying(('a.zip', packed(('sample.xlsx', book)), 'zip')), PASSWORD)

    def refuse(self, book, reason):
        """Refused by the archive check, before openpyxl sees the workbook."""
        with patch.dict(self.scope['reader'], load_workbook=None):
            with self.assertRaisesRegex(ValueError, reason):
                self.identify(book, {})
        self.assertEqual(self.outcome(book), INVALID)

    def test_accepts_stored_and_deflated_parts(self):
        for method in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
            book = self.rebuilt(('extra/', b''), ('extra/empty.bin', b''), method=method)
            self.assertEqual(self.identify(book, {}), ('banksalad', '2026-11-04', '2026-11-04'))

    def test_refuses_other_methods_and_encrypted_parts(self):
        for method in (zipfile.ZIP_BZIP2, zipfile.ZIP_LZMA):
            self.refuse(self.rebuilt(method=method), 'unsupported_workbook')
        self.refuse(encrypted('sample.bin', b'sample'), 'unsupported_workbook')

    def test_stops_expanding_at_the_limit_across_all_parts(self):
        half = bytes(600_000)
        book = self.rebuilt(('a.bin', half), ('b.bin', half))
        with zipfile.ZipFile(BytesIO(book)) as parts:
            total = sum(member.file_size for member in parts.infolist())
        with patch.dict(self.scope, MAX_EXPANDED=total):
            self.assertEqual(self.identify(book, {})[0], 'banksalad')
        read, seen = zipfile.ZipExtFile.read, []

        def counted(stream, size=-1):
            data = read(stream, size)
            seen.append((size, len(data)))
            return data

        with patch.dict(self.scope, MAX_EXPANDED=700_000), patch.dict(self.scope['reader'], load_workbook=None), \
                patch.object(zipfile.ZipExtFile, 'read', counted):
            with self.assertRaisesRegex(ValueError, 'workbook_too_large'):
                self.identify(book, {})
        self.assertTrue(all(0 < size <= 100_000 for size, _ in seen))
        self.assertLessEqual(sum(length for _, length in seen), 800_000)

    def test_measures_a_part_that_declares_less_than_it_holds(self):
        book = bytearray(self.rebuilt(('extra.bin', bytes(1_000_000))))
        # Declared as ten bytes with their checksum, so zipfile itself sees nothing wrong.
        with zipfile.ZipFile(BytesIO(book)) as parts:
            local = parts.getinfo('extra.bin').header_offset
        for checksum, size in ((local + 14, local + 22),
                               (book.rindex(b'PK\x01\x02') + 16, book.rindex(b'PK\x01\x02') + 24)):
            book[checksum:checksum + 4] = zlib.crc32(bytes(10)).to_bytes(4, 'little')
            book[size:size + 4] = (10).to_bytes(4, 'little')
        book = bytes(book)
        with zipfile.ZipFile(BytesIO(book)) as parts:
            self.assertEqual(parts.read('extra.bin'), bytes(10))
        with patch.dict(self.scope, MAX_EXPANDED=500_000):
            self.refuse(book, 'workbook_too_large')
        self.refuse(book, 'invalid_workbook')

    def test_reports_damaged_parts_as_a_value_error(self):
        # The folder scan reads on after a ValueError; any other error would end it.
        book = bytearray(self.rebuilt(('extra.bin', bytes(range(256)) * 8)))
        with zipfile.ZipFile(BytesIO(book)) as parts:
            start = parts.getinfo('extra.bin').header_offset + 30 + len('extra.bin')
        book[start:start + 4] = b'\xff' * 4
        self.refuse(bytes(book), 'invalid_workbook')

    def test_a_cell_in_a_far_row_does_not_fill_the_sheet(self):
        def far(name, data):
            if name != 'xl/worksheets/sheet1.xml':
                return data
            return data.replace(b'<row r="2"', b'<row r="30000000"').replace(b':J2"', b':J30000000"')
        book = self.rebuilt(edit=far)
        with self.assertRaisesRegex(ValueError, 'invalid_sheet'):
            self.identify(book, {})
        self.assertEqual(self.outcome(book), INVALID)

    def read_sheet(self, rows):
        """The result or error, and how many rows were taken."""
        taken = [0]

        def values():
            for row in rows:
                taken[0] += 1
                yield row

        try:
            result = mail.inbox['reader']['sheet']({'Sample': SimpleNamespace(values=values())}, 'Sample', ('a', 'b'))
        except ValueError as error:
            result = str(error)
        return result, taken[0]

    def test_sheet_stops_reading_above_its_row_limit(self):
        header, blank = ('a', 'b'), (None, None)
        full = [header, (1, None)] + [blank] * 99_998 + [(None, 2)]
        self.assertEqual(self.read_sheet(full), ([(2, (1, None)), (100_001, (None, 2))], 100_001))
        self.assertEqual(self.read_sheet(full + [blank] * 50), ('invalid_sheet', 100_002))
        self.assertEqual(self.read_sheet([('a', 'c')] + full), ('invalid_sheet', 1))
        self.assertEqual(self.read_sheet([]), ('invalid_sheet', 0))
        # A row may be wider than the header, but not on every row of a full sheet.
        wide = (1,) + (None,) * 9_999
        self.assertEqual(self.read_sheet([header, wide]), ([(2, wide)], 2))
        self.assertEqual(self.read_sheet([header] + [wide] * 1000), ('invalid_sheet', 22))


ADDRESS = 'sample-mailbox@mail.example'
APP_PASSWORD = 'inventedapppassw'
MEMBER = 'sample-member-name.xlsx'
START = datetime(2026, 12, 26, 12, tzinfo=timezone.utc).timestamp()
GOOD = (('Authentication-Results', PASS), ('From', mail.EXPORT_ADDRESS), ('Message-ID', '<one@sample.example>'),
        ('Date', 'Sat, 26 Dec 2026 10:00:00 +0000'), ('Subject', 'Sample subject'))


def raw(*headers, body=None):
    lines = ''.join(f'{name}: {value}\r\n' for name, value in headers).encode()
    return lines + (body or EmailMessage()).as_bytes(policy=policy.SMTP)


def export_mail(data, headers=GOOD):
    body = EmailMessage()
    body.set_content('Sample text')
    body.add_attachment(data, maintype='application', subtype='zip', filename='sample-zip-name.zip')
    return raw(*headers, body=body)


def sent_from(data, address):
    """As the server's FROM search does: any From header that holds the address, display name included."""
    head = data[:data.index(b'\r\n\r\n')].lower()
    return any(line.startswith(b'from:') and address.lower().encode() in line for line in head.split(b'\r\n'))


# The search returns it for the address in the display name, and the sender check refuses it.
NAMED = ('From', f'"{mail.EXPORT_ADDRESS}" <someone@other.example>')


class Wire(imaplib.IMAP4):
    """The real client over an invented server, so that replies are parsed as they are in use."""

    def __init__(self, server):
        self.server, self.pending, self.closed = server, BytesIO(b'* PREAUTH ready\r\n'), False
        super().__init__()

    def open(self, host='', port=0, timeout=None):
        pass

    def shutdown(self):
        self.closed = True

    def read(self, size):
        return self.pending.read(size)

    def readline(self):
        return self.pending.readline()

    def send(self, data):
        tag, line = data.decode().strip().split(' ', 1)
        if line == 'CAPABILITY':
            answer = b'* CAPABILITY IMAP4REV1\r\n'
        else:
            self.server.commands.append(line)
            answer = self.server.answer(line)
        status = b'' if b'%TAG' in answer else b'%TAG OK done\r\n'
        self.pending = BytesIO((answer + status).replace(b'%TAG', tag.encode()))


class Server:
    def __init__(self, mails=None, validity=b'1'):
        self.mails = mails or {}
        self.validity, self.commands, self.special, self.date = validity, [], {}, b'26-Dec-2026 02:00:00 -0800'
        self.connections, self.sizes, self.dates = [], {}, {}  # A mail in `dates` has its own arrival time.

    def connect(self, address, password):
        assert (address, password) == (ADDRESS, APP_PASSWORD)
        self.connections.append(Wire(self))
        return self.connections[-1]

    def answer(self, line):
        for part, reply in self.special.items():
            if part in line:
                if isinstance(reply, BaseException):
                    raise reply
                return reply
        if line.startswith('EXAMINE'):
            return b'* 1 EXISTS\r\n* OK [UIDVALIDITY %s] valid\r\n' % self.validity
        if line.startswith('UID SEARCH'):
            wanted = re.search(r'FROM "([^"]*)"', line)
            return b'* SEARCH ' + b' '.join(b'%d' % uid for uid, data in self.mails.items()
                                            if wanted is None or sent_from(data, wanted[1])) + b'\r\n'
        uid = int(line.split()[2])
        data = self.mails[uid]
        if 'HEADER' in line:
            head = data[:data.index(b'\r\n\r\n') + 4][:mail.MAX_HEADER]
            return (b'* 1 FETCH (UID %d RFC822.SIZE %d INTERNALDATE "%s" BODY[HEADER]<0> {%d}\r\n%s)\r\n'
                    % (uid, self.sizes.get(uid, len(data)), self.dates.get(uid, self.date), len(head), head))
        # An item after the literal, and a flag change of another mail in between, are both allowed.
        return b'* 2 FETCH (FLAGS (\\Seen))\r\n* 1 FETCH (BODY[] {%d}\r\n%s UID %d)\r\n' % (len(data), data, uid)

    def bodies(self):
        return [line for line in self.commands if 'BODY.PEEK[]' in line]


class MailboxCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        header = mail.inbox['reader']['BANKSALAD_COLUMNS']
        row = ('10:00', '지출', '식비', '미분류', 'Sample shop', -1000, 'KRW', 'Sample card', None)
        cls.books = [workbook({'가계부 내역': [header, (datetime(2026, 12, day), *row), (datetime(2026, 11, 4), *row)]})
                     for day in (3, 4)]
        cls.zips = [encrypted(MEMBER, book) for book in cls.books]
        cls.names = [f'banksalad-{hashlib.sha256(book).hexdigest()[:16]}.xlsx' for book in cls.books]

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name, 'state')
        self.folder = Path(temporary.name, 'inbox')
        self.root.mkdir()
        self.folder.mkdir()
        self.secrets = Path(temporary.name, 'secrets.json')
        self.write_secrets()
        self.config = {'workbookInbox': {'folder': str(self.folder)},
                       'mailIntake': {'enabled': True, 'credentials': str(self.secrets), 'signingDomain': DOMAIN}}
        self.config_file = self.root / 'config.json'
        self.config_file.write_text(json.dumps(self.config))
        self.server = Server({12: export_mail(self.zips[0])})
        self.printed = [StringIO(), StringIO()]
        for name, stream in zip(('stdout', 'stderr'), self.printed):
            patcher = patch.object(sys, name, stream)
            patcher.start()
            self.addCleanup(patcher.stop)

    def tearDown(self):
        state = self.root / 'mail-intake.json'
        self.assert_silent(''.join(stream.getvalue() for stream in self.printed)
                           + (state.read_text() if state.is_file() else ''))
        self.assertEqual([path.name for folder in (self.root, self.folder) for path in folder.iterdir()
                          if path.name.startswith('.')], [])
        self.assertTrue(all(connection.closed for connection in self.server.connections))

    def assert_silent(self, text):
        for secret in (ADDRESS, APP_PASSWORD, PASSWORD.decode(), MEMBER, 'sample-zip-name', 'Sample s', 'one@',
                       str(self.root.parent), 'Traceback', 'server says', 'Error'):
            self.assertNotIn(secret, text)

    def write_secrets(self, **changes):
        fields = {'address': ADDRESS, 'appPassword': APP_PASSWORD, 'zipPassword': PASSWORD.decode(), **changes}
        self.secrets.write_text(json.dumps({key: value for key, value in fields.items() if value is not None}))
        self.secrets.chmod(0o600)

    def run_mail(self, **options):
        options = {'connect': self.server.connect, 'now': lambda: START, **options}
        return mail.run(self.config, self.root, **options)

    def command(self, *args):
        """The exit code and what this one command printed."""
        for stream in self.printed:
            stream.seek(0, 2)
        before = [stream.tell() for stream in self.printed]
        with patch.object(mail, 'connect', self.server.connect):
            code = mail.main([str(arg) for arg in args])
        return code, *(stream.getvalue()[start:] for stream, start in zip(self.printed, before))

    def state(self):
        return json.loads((self.root / 'mail-intake.json').read_text())

    def outcomes(self):
        return {uid: item['outcome'] for uid, item in self.state()['mails'].items()}


SEARCHED = f'UID SEARCH SINCE 27-Oct-2026 FROM "{mail.EXPORT_ADDRESS}"'


class RunTest(MailboxCase):
    def test_places_a_good_mail_once(self):
        result = self.run_mail()
        self.assertEqual((result['ok'], result['error'], result['outcomes']), (True, None, {'received': 1}))
        target, = self.folder.iterdir()
        self.assertEqual((target.name, target.read_bytes()), (self.names[0], self.books[0]))
        for path in (target, self.root / 'mail-intake.json'):
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        self.assertEqual(self.state(), {
            'schemaVersion': 1, 'uidValidity': '1', 'lastAttempt': '2026-12-26T12:00:00+00:00',
            'lastSuccess': '2026-12-26T12:00:00+00:00', 'error': None, 'faults': {}, 'unfinished': [], 'mails': {'12': {
                'mail': hashlib.sha256(b'<one@sample.example>\nSat, 26 Dec 2026 10:00:00 +0000').hexdigest(),
                'receivedAt': '2026-12-26T10:00:00+00:00', 'outcome': 'received',
                'sha256': hashlib.sha256(self.books[0]).hexdigest(), 'start': '2026-11-04', 'end': '2026-12-03'}}})
        self.server.commands.clear()
        self.assertEqual(self.run_mail()['outcomes'], {})
        self.assertEqual(self.server.commands, ['EXAMINE INBOX', SEARCHED])

    def test_sends_only_reading_commands_and_headers_first(self):
        self.run_mail()
        self.assertEqual(self.server.commands, [
            'EXAMINE INBOX', SEARCHED,
            'UID FETCH 12 (RFC822.SIZE INTERNALDATE BODY.PEEK[HEADER]<0.262144>)', 'UID FETCH 12 (BODY.PEEK[])'])

    def test_never_reads_mail_from_anyone_else(self):
        self.server.mails = {7: raw(('Authentication-Results', PASS), ('From', 'someone@other.example')),
                             8: export_mail(self.zips[0])}
        self.run_mail()
        self.assertEqual(self.outcomes(), {'8': 'received'})
        self.assertEqual([line for line in self.server.commands if 'FETCH 7 ' in line], [])

    def test_fetches_no_body_it_will_not_open(self):
        other = (('Authentication-Results', PASS), NAMED)
        self.server.mails = {1: export_mail(self.zips[0], other), 2: export_mail(self.zips[0], GOOD[1:]),
                             3: export_mail(self.zips[0]), 4: export_mail(self.zips[0], other)}
        self.server.sizes = {3: 24 * 1024 * 1024 + 1, 4: 24 * 1024 * 1024 + 1}
        self.run_mail()
        self.assertEqual(self.outcomes(), {'1': 'ignored', '2': 'unverified', '3': 'invalid_attachment', '4': 'ignored'})
        self.assertEqual(self.server.bodies(), [])
        self.assertEqual(set(self.state()['mails']['3']), {'mail', 'receivedAt', 'outcome'})
        self.server.mails, self.server.sizes = {5: export_mail(self.zips[0])}, {5: 24 * 1024 * 1024}
        self.run_mail()
        self.assertEqual(self.outcomes()['5'], 'received')

    def test_judges_the_sender_again_on_the_whole_mail(self):
        # Headers longer than the partial fetch can hold a second sender behind it.
        filler = tuple((f'X-Filler-{number}', 'a' * 900) for number in range(300))
        self.server.mails = {1: export_mail(self.zips[0], GOOD + filler + (('From', 'someone@other.example'),))}
        self.run_mail()
        self.assertEqual(self.outcomes(), {'1': 'ignored'})
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_the_same_workbook_is_a_duplicate(self):
        self.server.mails[13] = export_mail(self.zips[0])
        self.assertEqual(self.run_mail()['outcomes'], {'received': 1, 'duplicate': 1})
        self.assertEqual(self.outcomes(), {'13': 'received', '12': 'duplicate'})
        self.assertEqual(self.state()['mails']['12']['end'], '2026-12-03')
        self.assertEqual(len(list(self.folder.iterdir())), 1)

    def test_a_workbook_copied_by_hand_is_a_duplicate(self):
        for name in ('.hidden.xlsx', 'sample.bak'):  # The inbox reads neither.
            (self.folder / name).write_bytes(self.books[0])
        (self.folder / 'folder.xlsx').mkdir()
        (self.folder / 'link.xlsx').symlink_to(self.folder / 'sample.bak')
        self.run_mail()
        self.assertEqual(self.outcomes(), {'12': 'received'})
        (self.folder / '.hidden.xlsx').unlink()
        (self.folder / self.names[0]).rename(self.folder / 'By hand.XLSX')
        (self.root / 'mail-intake.json').unlink()
        self.run_mail()
        self.assertEqual(self.outcomes(), {'12': 'duplicate'})
        self.assertFalse((self.folder / self.names[0]).exists())

    def test_an_archived_workbook_is_a_duplicate(self):
        index = self.root / 'intake/index'
        index.mkdir(parents=True)
        (index / (hashlib.sha256(self.books[0]).hexdigest() + '.json')).write_text('{}')
        self.run_mail()
        self.assertEqual(self.outcomes(), {'12': 'duplicate'})
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_a_new_uid_validity_reads_everything_again(self):
        self.run_mail()
        before = self.state()['mails']['12']['mail']
        self.server.validity, self.server.mails = b'2', {1: self.server.mails[12]}
        self.run_mail()
        state = self.state()
        self.assertEqual((state['uidValidity'], self.outcomes()), ('2', {'1': 'duplicate'}))
        self.assertEqual(state['mails']['1']['mail'], before)

    def test_retries_a_rejected_password_when_the_credentials_change(self):
        self.write_secrets(zipPassword='other-invented')
        os.utime(self.secrets, ns=(1, 1_000))
        self.assertEqual(self.run_mail()['outcomes'], {'password_rejected': 1})
        self.assertEqual(self.state()['mails']['12']['credentials'], 1_000)
        self.server.commands.clear()
        self.run_mail()
        self.assertEqual(self.server.bodies(), [])
        os.utime(self.secrets, ns=(1, 1_001))
        self.run_mail()
        self.assertEqual(self.state()['mails']['12']['credentials'], 1_001)
        self.write_secrets()
        self.run_mail()
        self.assertEqual(self.outcomes(), {'12': 'received'})
        self.assertNotIn('credentials', self.state()['mails']['12'])

    def test_one_failing_mail_does_not_stop_the_next(self):
        self.server.mails[13] = export_mail(self.zips[1])
        real = {name: getattr(mail, name) for name in ('judge_sender', 'open_export')}
        for name in real:
            calls = []

            def fail_first(*args, name=name, calls=calls):
                calls.append(1)
                if len(calls) == 1:
                    raise RuntimeError('server says ' + MEMBER)
                return real[name](*args)

            with self.subTest(name), patch.object(mail, name, fail_first):
                (self.root / 'mail-intake.json').unlink(missing_ok=True)
                result = self.run_mail()
                self.assertEqual((result['ok'], self.outcomes()['13']), (True, 'invalid_attachment'))
                self.assertIn(self.outcomes()['12'], ('received', 'duplicate'))

    def test_a_mail_without_identifying_headers_has_a_stable_digest(self):
        bare = (NAMED,)
        self.server.mails = {1: raw(*bare), 2: raw(*bare, ('Subject', 'x'))}
        self.run_mail()
        first = {uid: item['mail'] for uid, item in self.state()['mails'].items()}
        self.assertNotEqual(first['1'], first['2'])
        self.server.validity = b'2'
        self.run_mail()
        self.assertEqual({uid: item['mail'] for uid, item in self.state()['mails'].items()}, first)

    def test_takes_the_newest_first_and_stops_after_30_seconds(self):
        self.server.mails = {uid: raw(NAMED) for uid in (9, 10, 11)}
        clock = iter([START, START + 29.9, START + 30])
        result = self.run_mail(now=lambda: next(clock))
        self.assertTrue(result['ok'])
        self.assertEqual(self.outcomes(), {'11': 'ignored', '10': 'ignored'})
        self.assertEqual(self.state()['lastSuccess'], '2026-12-26T12:00:00+00:00')
        self.run_mail()
        self.assertEqual(len(self.outcomes()), 3)

    def test_starts_one_mail_however_long_connecting_took(self):
        self.server.mails = {uid: raw(NAMED) for uid in (10, 11)}
        for expected in (['11'], ['10', '11']):
            clock = iter([START])
            self.assertTrue(self.run_mail(now=lambda: next(clock, START + 50))['ok'])
            self.assertEqual(sorted(self.outcomes()), expected)

    def test_removes_its_own_old_unfinished_files(self):
        def leave(folder, name, age):
            path = folder / name
            path.write_bytes(b'sample')
            os.utime(path, (START - age, START - age))
            return path
        outside = leave(self.root.parent, 'outside', 9_999)
        for folder in (self.folder, self.root):
            gone = leave(folder, '.banksalad-mail-old', 3_601)
            kept = [leave(folder, '.banksalad-mail-new', 3_599), leave(folder, '.other-old', 9_999),
                    leave(folder, 'banksalad-mail-old', 9_999), folder / '.banksalad-mail-link', folder / '.banksalad-mail-dir']
            kept[3].symlink_to(outside)
            os.utime(kept[3], (1, 1), follow_symlinks=False)
            kept[4].mkdir()
            os.utime(kept[4], (1, 1))
            self.run_mail(dry=True)
            self.assertTrue(gone.exists())
            unlink = Path.unlink

            def refuse(path, missing_ok=False):
                if path == gone:
                    raise OSError('server says')
                unlink(path, missing_ok=missing_ok)

            with patch.object(Path, 'unlink', refuse):
                self.assertTrue(self.run_mail()['ok'])
            self.assertTrue(gone.exists())
            self.assertTrue(self.run_mail()['ok'])
            self.assertFalse(gone.exists())
            for path in kept:
                self.assertTrue(path.is_symlink() or path.exists())
                path.rmdir() if path.name.endswith('dir') else path.unlink()
        self.assertTrue(outside.exists())

    def test_drops_records_older_than_90_days(self):
        self.run_mail()
        state = self.state()
        good = state['mails']['12']
        state['mails'].update({'1': {**good, 'receivedAt': '2026-09-27T11:00:00+00:00'},
                               '2': {**good, 'receivedAt': '2026-09-27T13:00:00+00:00'},
                               '3': {**good, 'receivedAt': 'x'}, '4': None})
        (self.root / 'mail-intake.json').write_text(json.dumps(state))
        self.run_mail()
        self.assertEqual(sorted(self.outcomes()), ['12', '2'])

    def test_an_unreadable_state_starts_empty(self):
        for text in ('', '[]', '{"schemaVersion": 2}', '{"schemaVersion": 1, "mails": []}', '[' * 100_000):
            (self.root / 'mail-intake.json').write_text(text)
            self.assertTrue(self.run_mail()['ok'])
            self.assertEqual(list(self.outcomes()), ['12'])
        self.assertEqual(len(list(self.folder.iterdir())), 1)

    def test_a_disabled_step_reads_nothing(self):
        for enabled in (False, None, 1, 'true'):
            self.config['mailIntake']['enabled'] = enabled
            self.secrets.unlink(missing_ok=True)
            self.assertFalse(self.run_mail()['ok'])
        self.assertEqual(self.server.connections, [])
        self.assertFalse((self.root / 'mail-intake.json').exists())


class PlacedTimeTest(MailboxCase):
    def placed(self):
        return {path.name: path.stat().st_mtime for path in self.folder.iterdir()}

    def test_a_placed_workbook_has_the_time_its_mail_arrived(self):
        self.run_mail()
        self.assertEqual(self.placed(), {self.names[0]: START - 2 * 3600})
        self.assertNotEqual((self.root / 'mail-intake.json').stat().st_mtime, START - 2 * 3600)

    def test_a_placed_workbook_is_never_later_than_the_run(self):
        self.server.dates[12] = b'27-Dec-2026 02:00:00 -0800'
        self.run_mail()
        self.assertEqual(self.placed(), {self.names[0]: START})

    def test_without_an_arrival_time_the_file_keeps_its_own(self):
        real, before = mail.fetch_headers, time.time()

        def undated(client, uid):
            size, _, header = real(client, uid)
            return size, None, header

        with patch.object(mail, 'fetch_headers', undated):
            self.run_mail()
        self.assertGreaterEqual(self.placed()[self.names[0]], before - 1)


class NewestExportTest(MailboxCase):
    """Two exports with the same last day, through the scan to the export that is queued."""

    def setUp(self):
        super().setUp()
        self.case = spending_daily_test.DailySpendingTest()
        self.case.setUp()
        self.addCleanup(self.case.doCleanups)
        self.runner = self.case.banksalad_spending_setup(
            [('2026-11-20', '지출', '식비', 'Unused', -1, 'KRW', 'fixture')], {'from': '2026-11-01'})
        shutil.rmtree(self.case.root / 'intake')
        header = mail.inbox['reader']['BANKSALAD_COLUMNS']
        first = (datetime(2026, 12, 3), '10:00', '지출', '식비', '미분류', 'Sample shop', -1000, 'KRW', 'fixture', None)
        second = (*first[:5], 'Sample stall', -2000, *first[7:])
        older, newer = (workbook({'가계부 내역': [header, *rows]}) for rows in ([first], [first, second]))
        self.newer = hashlib.sha256(newer).hexdigest()
        self.server.mails = {uid: export_mail(encrypted(MEMBER, book), GOOD[:2] + (('Message-ID', f'<{uid}@sample.example>'), GOOD[3]))
                             for uid, book in ((12, older), (13, newer))}
        self.server.dates = {12: b'26-Dec-2026 02:00:00 -0800', 13: b'26-Dec-2026 03:00:00 -0800'}

    def queued(self):
        """The checksum queued after a scan of the folder."""
        daily = spending_daily_test.daily
        mail.inbox['scan'](self.folder, self.case.root / 'intake', {'accountId': 'main', 'samsungCardNumber': '0000-1'},
                           now=lambda: START + 3600)
        daily.tick_banksalad_spending(self.case.root, self.runner)
        return daily.read(Path(self.runner['sources']['korea']['pointer']))['bankSaladSha256']

    def test_the_later_mail_wins_when_one_run_reads_both(self):
        self.assertEqual(self.run_mail()['outcomes'], {'received': 2})
        self.assertEqual(self.queued(), self.newer)

    def test_an_older_mail_read_in_a_later_run_does_not_win(self):
        self.server.special = {'FETCH 12 (BODY': b'%TAG NO server says\r\n'}
        self.run_mail()
        self.assertEqual((self.outcomes(), self.queued()), ({'13': 'received'}, self.newer))
        # Decided meanwhile, so nothing but the order keeps the older export from being queued.
        [run] = (self.case.root / 'runs').glob('workbook-*')
        (run / 'rejected.json').write_text(json.dumps({'run': run.name, 'reason': 'nothing_new'}))
        self.server.special = {}
        self.run_mail()
        self.assertEqual(self.outcomes(), {'13': 'received', '12': 'received'})
        self.assertEqual(self.queued(), self.newer)


class FaultTest(MailboxCase):
    def unavailable(self, **options):
        result = self.run_mail(now=lambda: START + 60, **options)
        self.assertEqual((result['ok'], result['error']), (False, 'mail_unavailable'))
        state = self.state()
        self.assertEqual((state['error'], state['lastAttempt']), ('mail_unavailable', '2026-12-26T12:01:00+00:00'))
        return state

    def test_a_failed_login_keeps_what_is_known(self):
        def refuse(address, password):
            raise imaplib.IMAP4.error(f'server says {address} {password}')
        self.assertIsNone(self.unavailable(connect=refuse)['lastSuccess'])
        self.run_mail()
        before = self.state()
        state = self.unavailable(connect=refuse)
        self.assertEqual((state['lastSuccess'], state['mails']), (before['lastSuccess'], before['mails']))
        self.run_mail()
        self.assertIsNone(self.state()['error'])

    def test_a_fault_mid_run_keeps_earlier_records_and_retries_the_mail(self):
        self.server.mails[13] = export_mail(self.zips[1])
        for part, fault in (('FETCH 12 (RFC822', OSError('server says')), ('FETCH 12 (BODY', b'* BYE server says\r\n'),
                            ('FETCH 12 (BODY', b'%TAG BAD server says\r\n'), ('FETCH 12 (BODY', b'nonsense\r\n'),
                            ('FETCH 12 (BODY', b'* 1 FETCH (BODY[] {99}\r\nshort')):
            with self.subTest(part, fault=fault):
                (self.root / 'mail-intake.json').unlink(missing_ok=True)
                self.server.special = {part: fault}
                self.assertEqual(list(self.unavailable()['mails']), ['13'])
        self.server.special = {}
        self.run_mail()
        self.assertEqual(self.outcomes(), {'13': 'duplicate', '12': 'received'})

    def test_an_unusable_answer_leaves_only_its_own_mail(self):
        self.server.mails = {12: self.server.mails[12], 13: export_mail(self.zips[1])}
        head = b'* 1 FETCH (UID 13 RFC822.SIZE 9 INTERNALDATE "26-Dec-2026 02:00:00 -0800" BODY[HEADER]<0> '
        for part, answer in (
                ('HEADER', b''), ('HEADER', b'%TAG NO server says\r\n'), ('HEADER', b'* 1 FETCH NIL\r\n'),
                ('HEADER', head + b'NIL)\r\n'), ('HEADER', head.replace(b'UID 13', b'UID 14') + b'{1}\r\nx)\r\n'),
                ('HEADER', head.replace(b'RFC822.SIZE 9', b'RFC822.SIZE NIL') + b'{1}\r\nx)\r\n'),
                ('HEADER', head.replace(b'Dec', b'Foo') + b'{1}\r\nx)\r\n'),
                ('HEADER', head.replace(b'26-Dec-2026 02', b'01-Jan-0001 00').replace(b'-0800', b'+0900') + b'{1}\r\nx)\r\n'),
                ('HEADER', head.replace(b'INTERNALDATE', b'OTHER') + b'{1}\r\nx)\r\n'),
                ('BODY.PEEK[]', b'* 1 FETCH (UID 13 BODY[] NIL)\r\n'),
                ('BODY.PEEK[]', b'* 1 FETCH (UID 13 BODY[TEXT] {1}\r\nx)\r\n')):
            with self.subTest(answer):
                (self.root / 'mail-intake.json').unlink(missing_ok=True)
                self.server.special = {'FETCH 13 (RFC822' if part == 'HEADER' else 'FETCH 13 (BODY': answer}
                self.assertEqual(list(self.unavailable()['mails']), ['12'])

    def test_reads_unusual_mailbox_answers(self):
        for part, answer in (('EXAMINE', b'%TAG NO server says\r\n'), ('EXAMINE', b'* 1 EXISTS\r\n'),
                             ('EXAMINE', b'* OK [UIDVALIDITY x] server says\r\n'), ('SEARCH', b'%TAG NO server says\r\n'),
                             ('SEARCH', b'')):  # No SEARCH line at all.
            with self.subTest(answer):
                self.server.special = {part: answer}
                state = self.unavailable()
                self.assertEqual((state['mails'], state['faults']), ({}, {}))
        for answer in (b'* SEARCH\r\n', b'* SEARCH NIL -1 1.5 ' + b'9' * 5000 + b'\r\n'):
            with self.subTest(answer[:20]):
                self.server.special = {'SEARCH': answer}
                self.assertEqual(self.run_mail()['outcomes'], {})
        self.server.special = {'SEARCH': b'* SEARCH 12\r\n* SEARCH 12\r\n'}
        self.assertEqual(self.run_mail()['outcomes'], {'received': 1})

    def test_refuses_unsafe_credentials(self):
        def link():
            self.secrets.rename(self.secrets.with_name('real.json'))
            self.secrets.symlink_to('real.json')
        def folder():
            self.secrets.unlink()
            self.secrets.mkdir()
        for change in (lambda: self.secrets.chmod(0o640), lambda: self.secrets.chmod(0o604), link, self.secrets.unlink,
                       lambda: self.secrets.write_text('server says'), lambda: self.secrets.write_text('[]'),
                       lambda: self.write_secrets(address=None), lambda: self.write_secrets(appPassword=''),
                       lambda: self.write_secrets(zipPassword=None), lambda: self.write_secrets(zipPassword=7),
                       lambda: self.write_secrets(zipPassword='\ud800'), lambda: self.write_secrets(address='é'), folder):
            self.secrets.unlink(missing_ok=True)
            self.write_secrets()
            change()
            result = self.run_mail()
            self.assertEqual((result['ok'], result['error']), (False, 'invalid_credentials_file'))
            self.assertEqual(self.state()['error'], 'invalid_credentials_file')
        self.secrets.rmdir()
        self.write_secrets()
        with patch.object(os, 'geteuid', return_value=os.geteuid() + 1):
            self.assertEqual(self.run_mail()['error'], 'invalid_credentials_file')
        self.assertEqual(self.server.connections, [])

    def test_a_failed_write_leaves_the_mail_for_the_next_run(self):
        replace, written = os.replace, []
        for broken in ('.xlsx', '.json'):
            def refuse(source, target):
                self.assertTrue(Path(source).name.startswith('.'))  # So the inbox does not read it half-written.
                self.assertEqual((Path(source).parent, stat.S_IMODE(source.stat().st_mode)), (target.parent, 0o600))
                written.append(target.suffix)
                if str(target).endswith(broken):
                    raise OSError('server says ' + str(target))
                return replace(source, target)
            with self.subTest(broken), patch.object(os, 'replace', refuse):
                code, out, err = self.command('run', self.config_file)
                self.assertEqual((code, json.loads(out), err), (1, {'error': None, 'outcomes': {}}, ''))
            if broken == '.xlsx':
                self.assertEqual((self.state()['mails'], self.state()['lastSuccess']), ({}, None))
                (self.root / 'mail-intake.json').unlink()
            else:
                self.assertFalse((self.root / 'mail-intake.json').exists())
        self.assertEqual(set(written), {'.xlsx', '.json'})
        self.assertEqual(list(self.folder.iterdir()), [])  # Without a state to write, no mail is opened.
        self.run_mail()
        self.assertEqual(self.outcomes(), {'12': 'received'})

    def test_a_record_that_could_not_be_saved_is_not_saved_later(self):
        replace, calls = os.replace, []

        def refuse_second(source, target):
            if str(target).endswith('.json'):
                calls.append(1)
                if len(calls) == 2:  # The first notes that the body is about to be fetched.
                    raise OSError('server says')
            return replace(source, target)

        with patch.object(os, 'replace', refuse_second):
            result = self.run_mail()
        self.assertEqual((result['ok'], result['outcomes'], self.state()['mails']), (False, {}, {}))
        self.assertEqual(self.run_mail()['outcomes'], {'duplicate': 1})

    def test_a_missing_folder_or_signing_domain_judges_nothing_for_good(self):
        self.folder.rmdir()
        self.assertEqual((self.run_mail()['ok'], self.state()['mails']), (False, {}))
        self.folder.mkdir()
        for domain in (None, '', 7):
            self.config['mailIntake']['signingDomain'] = domain
            self.assertEqual((self.run_mail()['ok'], self.state()['mails']), (False, {}))


class TwoExportsCase(MailboxCase):
    """Mail 13 cannot be read; mail 12 is an older, good export."""

    ANSWERS = {'no': b'%TAG NO server says\r\n', 'bad': b'%TAG BAD server says\r\n',
               'bye': b'* BYE server says\r\n', 'drop': OSError('server says'),
               'cut': b'* 1 FETCH (UID 13 BODY[HEADER]<0> {99}\r\nshort'}

    def setUp(self):
        super().setUp()
        self.server.mails[13] = export_mail(self.zips[1], GOOD[:2] + (('Message-ID', '<two@sample.example>'), GOOD[3]))

    def at(self, hours):
        self.server.commands.clear()
        return self.run_mail(now=lambda: START + hours * 3600)


class LastingFaultTest(TwoExportsCase):
    def test_a_mail_that_is_never_served_is_given_up_after_12_hours(self):
        for name, answer in self.ANSWERS.items():
            for part in ('RFC822', 'BODY'):
                with self.subTest(name, part=part):
                    (self.root / 'mail-intake.json').unlink(missing_ok=True)
                    for path in self.folder.iterdir():
                        path.unlink()
                    self.server.special = {f'FETCH 13 ({part}': answer}
                    results = [self.at(0), self.at(0.5)]
                    self.assertEqual([item['error'] for item in results], ['mail_unavailable'] * 2)
                    self.assertEqual(sum(item['outcomes'].get('received', 0) for item in results), 1)
                    self.assertIn('FETCH 13', self.server.commands[-1])
                    self.assertEqual(self.state()['faults'], {'13': '2026-12-26T12:00:00+00:00'})
                    self.assertEqual(self.at(11.99)['error'], 'mail_unavailable')
                    result = self.at(12)
                    self.assertEqual((result['ok'], result['error'], result['outcomes']),
                                     (True, None, {'invalid_attachment': 1}))
                    state = self.state()
                    self.assertEqual((state['faults'], state['lastSuccess']), ({}, '2026-12-27T00:00:00+00:00'))
                    record = state['mails']['13']
                    if part == 'RFC822':
                        known = (None, hashlib.sha256(b'1\n13').hexdigest())
                    else:
                        known = ('2026-12-26T10:00:00+00:00', hashlib.sha256(
                            b'<two@sample.example>\nSat, 26 Dec 2026 10:00:00 +0000').hexdigest())
                    self.assertEqual((record['receivedAt'], record['mail']), known)
                    result = self.at(24 * 59)
                    self.assertEqual((result['ok'], result['outcomes'], self.server.commands[2:]), (True, {}, []))
                    self.assertEqual(set(self.outcomes()), {'12', '13'})

    def test_a_mail_that_recovers_is_read_normally(self):
        for answer in self.ANSWERS.values():
            (self.root / 'mail-intake.json').unlink(missing_ok=True)
            for path in self.folder.iterdir():
                path.unlink()
            self.server.special = {'FETCH 13 (': answer}
            self.at(0)
            self.at(11)
            self.server.special = {}
            result = self.at(11.5)
            self.assertEqual((result['ok'], result['outcomes'], self.state()['faults']), (True, {'received': 1}, {}))
            self.assertEqual(self.outcomes(), {'12': 'received', '13': 'received'})

    def test_tries_failing_mails_last_and_the_oldest_failure_first(self):
        self.run_mail()
        (self.root / 'mail-intake.json').write_text(json.dumps({**self.state(), 'mails': {}, 'faults': {
            '13': '2026-12-26T08:00:00+00:00', '14': '2026-12-26T07:00:00+00:00', '15': '2026-12-26T09:00:00+00:00',
            '99': '2026-12-26T09:00:00+00:00'}}))
        other = raw(NAMED)
        self.server.mails.update({uid: other for uid in (11, 13, 14, 15, 16)})
        self.server.special = {'FETCH 15 (': self.ANSWERS['drop']}
        self.at(0)
        tried = [int(line.split()[2]) for line in self.server.commands[2:] if 'HEADER' in line]
        self.assertEqual(tried, [16, 12, 11, 14, 13, 15])
        self.assertEqual(self.state()['faults'], {'15': '2026-12-26T09:00:00+00:00'})

    def test_a_lost_connection_is_no_evidence_against_the_next_mail(self):
        self.server.mails[14] = self.server.mails[13]
        self.server.special = {f'FETCH {uid} (': self.ANSWERS['drop'] for uid in (13, 14)}
        for hours in (0, 0.5):  # Mail 14 fails first and ends that run, so mail 13 fails in the next.
            self.at(hours)
        self.assertEqual(set(self.state()['faults']), {'13', '14'})
        self.assertEqual(self.at(13)['outcomes'], {'received': 1, 'invalid_attachment': 1})
        self.assertEqual((set(self.outcomes()), set(self.state()['faults'])), ({'12', '14'}, {'13'}))
        self.server.special = {}
        self.assertEqual(self.at(13.5)['ok'], True)
        self.assertEqual(self.outcomes()['13'], 'received')

    def test_drops_failures_that_no_longer_apply(self):
        self.server.special = {'FETCH 13 (': self.ANSWERS['no']}
        self.at(0)
        self.server.validity = b'2'
        self.at(13)
        self.assertEqual(self.state()['faults'], {'13': '2026-12-27T01:00:00+00:00'})
        for faults in ([], {'13': None}, {'13': 'x'}, {'13': '2020-01-01T00:00:00+00:00'}, {'13': '2030-01-01T00:00:00+00:00'}):
            (self.root / 'mail-intake.json').write_text(json.dumps({**self.state(), 'faults': faults}))
            self.at(13)
            self.assertEqual(self.state()['faults'], {'13': '2026-12-27T01:00:00+00:00'})
            self.assertIn('12', self.outcomes())

    def test_a_fault_of_the_mailbox_starts_no_count(self):
        def refuse(address, password):
            raise OSError('server says')
        self.run_mail(connect=refuse)
        self.assertEqual(self.state()['faults'], {})
        for part in ('EXAMINE', 'SEARCH'):
            self.server.special = {part: self.ANSWERS['drop']}
            self.at(0)
            self.assertEqual(self.state()['faults'], {})

    def test_check_passes_over_a_mail_that_was_given_up(self):
        self.server.special = {'FETCH 13 (': self.ANSWERS['drop']}
        for hours in (0, 1, 12):
            self.at(hours)
        before = (self.root / 'mail-intake.json').read_bytes()
        result = self.run_mail(now=lambda: START + 13 * 3600, dry=True)
        self.assertEqual((result['ok'], [item['outcome'] for item in result['mails']]),
                         (True, ['duplicate', 'invalid_attachment']))
        self.assertEqual((self.root / 'mail-intake.json').read_bytes(), before)
        # A mail still failing is tried before one given up, though that one failed earlier.
        self.server.mails[14] = self.server.mails[13]
        (self.root / 'mail-intake.json').write_text(json.dumps(
            {**self.state(), 'faults': {'14': '2026-12-27T00:30:00+00:00'}}))
        result = self.run_mail(now=lambda: START + 13 * 3600, dry=True)
        self.assertEqual([item['outcome'] for item in result['mails']], ['duplicate', 'received', 'invalid_attachment'])


class Killed(BaseException):
    """Stands for the runner ending the process: nothing after it is handled."""


class UnfinishedTest(TwoExportsCase):
    def killed_at(self, hours):
        with self.assertRaises(Killed):
            self.at(hours)

    def assert_given_up(self):
        self.killed_at(0)
        state = self.state()
        self.assertEqual((state['faults'], state['unfinished'], state['mails'], state['lastSuccess']),
                         ({'13': '2026-12-26T12:00:00+00:00'}, ['13'], {}, None))
        self.killed_at(0.5)  # Now last, so the older export came first.
        self.assertEqual(self.outcomes(), {'12': 'received'})
        self.assertEqual([path.name for path in self.folder.iterdir()], [self.names[0]])
        self.killed_at(11.99)
        self.assertEqual(self.state()['faults'], {'13': '2026-12-26T12:00:00+00:00'})
        result = self.at(12)
        self.assertEqual((result['ok'], result['outcomes'], self.server.bodies()), (True, {'invalid_attachment': 1}, []))
        state = self.state()
        self.assertEqual((state['faults'], state['unfinished']), ({}, []))
        self.assertEqual(state['mails']['13'], {
            'mail': hashlib.sha256(b'<two@sample.example>\nSat, 26 Dec 2026 10:00:00 +0000').hexdigest(),
            'receivedAt': '2026-12-26T10:00:00+00:00', 'outcome': 'invalid_attachment',
            'failedAt': '2026-12-26T12:00:00+00:00'})
        self.assertEqual(self.at(12.5)['outcomes'], {})

    def test_a_run_killed_while_fetching_a_body(self):
        self.server.special = {'FETCH 13 (BODY': Killed()}
        self.assert_given_up()

    def test_a_run_killed_while_opening_a_body(self):
        real = mail.open_export

        def hang(message, password):
            if message['Message-ID'] == '<two@sample.example>':
                raise Killed
            return real(message, password)

        with patch.object(mail, 'open_export', hang):
            self.assert_given_up()

    def test_a_killed_mail_that_later_opens_is_read_normally(self):
        self.server.special = {'FETCH 13 (BODY': Killed()}
        self.killed_at(0)
        self.server.special = {}
        self.assertEqual(self.at(11)['outcomes'], {'received': 2})
        self.assertEqual((self.state()['faults'], self.state()['unfinished']), ({}, []))

    def test_an_attempt_that_ended_in_a_failure_leaves_another_chance(self):
        # Here the last attempt ended by itself, so a mail 12 hours old is fetched once more.
        for answers in (['no'], ['drop'], ['killed', 'no'], ['killed', 'drop']):
            with self.subTest(answers):
                (self.root / 'mail-intake.json').unlink(missing_ok=True)
                for path in self.folder.iterdir():
                    path.unlink()
                for hours, answer in enumerate(answers):
                    self.server.special = {'FETCH 13 (BODY': self.ANSWERS.get(answer) or Killed()}
                    self.killed_at(hours) if answer == 'killed' else self.at(hours)
                self.assertEqual((list(self.state()['faults']), self.state()['unfinished']), (['13'], []))
                self.server.special = {}
                self.at(13)
                self.assertEqual(self.outcomes(), {'12': 'received', '13': 'received'})

    def test_forgets_an_unfinished_attempt_with_its_failure(self):
        self.server.special = {'FETCH 13 (BODY': Killed()}
        self.killed_at(0)
        saved = self.state()
        self.server.special = {}
        for change in ({'uidValidity': '7'}, {'faults': {}}, {'unfinished': None}, {'unfinished': [None, {}, 13]}):
            (self.root / 'mail-intake.json').write_text(json.dumps({**saved, **change}))
            self.assertTrue(self.at(13)['ok'])
            self.assertNotIn('invalid_attachment', self.outcomes().values())

    def test_a_newer_failing_mail_does_not_use_up_the_time_of_an_older_one(self):
        good, bad = self.server.mails[12], self.server.mails[13]
        replace = os.replace

        def kill_before_the_record(source, target):
            if target.suffix == '.json' and list(self.folder.iterdir()):
                raise Killed
            return replace(source, target)

        for fault in ({'FETCH 13 (BODY': Killed()}, {'FETCH 13 (RFC822': self.ANSWERS['drop']}):
            for placed in (False, True):
                with self.subTest(fault=list(fault), placed=placed):
                    (self.root / 'mail-intake.json').unlink(missing_ok=True)
                    for path in self.folder.iterdir():
                        path.unlink()
                    # Mail 12 is healthy, but its first run is killed by chance.
                    self.server.mails = {12: good}
                    self.server.special = {} if placed else {'FETCH 12 (BODY': Killed()}
                    with patch.object(os, 'replace', kill_before_the_record if placed else replace):
                        self.killed_at(0)
                    self.assertEqual(self.state()['unfinished'], ['12'])
                    self.assertEqual(len(list(self.folder.iterdir())), placed)
                    self.server.mails = {12: good, 13: bad}
                    self.server.special = fault
                    for half_hours in range(1, 28):
                        try:
                            self.at(half_hours / 2)
                        except Killed:
                            pass
                    self.assertEqual(self.outcomes(), {'12': 'duplicate' if placed else 'received',
                                                       '13': 'invalid_attachment'})
                    self.assertEqual(len(list(self.folder.iterdir())), 1)

    def test_a_failed_note_counts_as_no_attempt(self):
        replace, calls = os.replace, []

        def refuse_first(source, target):
            calls.append(1)
            if len(calls) == 1:
                raise OSError('server says')
            return replace(source, target)

        with patch.object(os, 'replace', refuse_first):
            self.assertFalse(self.at(0)['ok'])
        self.assertEqual((self.state()['faults'], self.state()['unfinished'], self.server.bodies()), ({}, [], []))

    def test_only_a_body_costs_another_write(self):
        self.server.mails = {uid: raw(NAMED) for uid in (1, 2)}
        for expected in (3, 3):  # One a mail and one for the run; then two for the export.
            with patch.object(os, 'replace', side_effect=os.replace) as replace:
                self.at(0)
            self.assertEqual(sum(str(call.args[1]).endswith('.json') for call in replace.call_args_list), expected)
            self.server.mails = {3: export_mail(self.zips[0])}

    def test_check_tries_an_unfinished_mail_and_writes_nothing(self):
        self.server.special = {'FETCH 13 (BODY': Killed()}
        self.killed_at(0)
        before = (self.root / 'mail-intake.json').read_bytes()
        self.server.special = {}
        self.assertEqual(self.run_mail(now=lambda: START + 13 * 3600, dry=True)['outcomes'], {'received': 2})
        self.assertEqual((self.root / 'mail-intake.json').read_bytes(), before)


class CommandTest(MailboxCase):
    def test_run_prints_one_line_for_the_runner(self):
        self.server.mails[13] = raw(NAMED)
        code, out, err = self.command('run', self.config_file)
        self.assertEqual((code, err, out.count('\n')), (0, '', 1))
        self.assertEqual(json.loads(out), {'error': None, 'outcomes': {'ignored': 1, 'received': 1}})
        self.server.special = {'EXAMINE': b'%TAG NO server says\r\n'}
        code, out, err = self.command('run', self.config_file)
        self.assertEqual((code, json.loads(out), err), (1, {'error': 'mail_unavailable', 'outcomes': {}}, ''))

    def test_run_without_a_usable_configuration(self):
        for text in ('server says', '[]', '{}', '{"mailIntake": 1}', '{"mailIntake": {"enabled": true}}'):
            self.config_file.write_text(text)
            code, out, err = self.command('run', self.config_file)
            self.assertEqual((code, json.loads(out)['outcomes'], err), (1, {}, ''))
        (self.root / 'mail-intake.json').unlink()
        self.assertEqual(self.command('run', self.root / 'missing.json')[0], 1)
        code, out, err = self.command('check', self.root / 'missing.json')
        self.assertEqual((code, json.loads(out)['error']), (1, None))
        self.assertIn('could not be used', err)

    def test_check_reports_each_mail_and_writes_nothing(self):
        self.config['mailIntake']['enabled'] = False
        self.config_file.write_text(json.dumps(self.config))
        self.server.mails[11] = export_mail(self.zips[0])
        self.server.mails[13] = raw(('Authentication-Results', 'mx.google.com; dkim=pass header.d=relay.example'),
                                    ('From', mail.EXPORT_ADDRESS))
        before = sorted(self.root.parent.rglob('*'))
        code, out, err = self.command('check', self.config_file)
        self.assertEqual((code, err), (0, ''))
        period = {'start': '2026-11-04', 'end': '2026-12-03', 'signedBy': ['banksalad.com']}
        self.assertEqual([json.loads(line) for line in out.splitlines()], [
            {'outcome': 'unverified', 'signedBy': ['relay.example']}, {'outcome': 'received', **period},
            {'outcome': 'duplicate', **period},
            {'error': None, 'outcomes': {'unverified': 1, 'received': 1, 'duplicate': 1}}])
        self.assertEqual(sorted(self.root.parent.rglob('*')), before)
        self.run_mail()
        self.secrets.chmod(0o640)
        code, out, err = self.command('check', self.config_file)
        self.assertEqual((code, json.loads(out)['error'], err), (1, 'invalid_credentials_file', ''))
        self.assertEqual(sorted(self.root.parent.rglob('*')), before)

    def test_check_looks_again_at_recorded_mails(self):
        self.run_mail()
        before = (self.root / 'mail-intake.json').read_bytes()
        code, out, _ = self.command('check', self.config_file)
        self.assertEqual((code, json.loads(out.splitlines()[0])['outcome']), (0, 'duplicate'))
        self.assertEqual((self.root / 'mail-intake.json').read_bytes(), before)

    def setup_with(self, *answers, path=None):
        with patch.object(mail.getpass, 'getpass', side_effect=answers) as asked:
            return *self.command('setup', path or self.secrets), asked.call_count

    def test_setup_writes_a_private_file(self):
        self.secrets.unlink()
        for _ in range(2):  # The second run replaces the first file.
            code, out, err, _ = self.setup_with(f' {ADDRESS} ', 'inve nted\xa0appp assw ', PASSWORD.decode())
            self.assertEqual((code, err), (0, ''))
            self.assertEqual(json.loads(self.secrets.read_text()), {
                'address': ADDRESS, 'appPassword': APP_PASSWORD, 'zipPassword': PASSWORD.decode()})
            self.assertEqual(stat.S_IMODE(self.secrets.stat().st_mode), 0o600)
        self.assertEqual(self.run_mail()['outcomes'], {'received': 1})

    def test_setup_refuses_a_link_or_an_unusable_answer(self):
        before = self.secrets.read_bytes()
        link = self.secrets.with_name('link.json')
        for target in (self.secrets, self.secrets.with_name('nothing.json')):
            link.symlink_to(target)
            code, _, _, asked = self.setup_with(path=link)
            self.assertEqual((code, asked, link.is_symlink()), (1, 0, True))
            link.unlink()
        self.assertEqual(self.setup_with(path=self.folder)[0], 1)
        self.assertEqual(self.setup_with(ADDRESS, APP_PASSWORD, 'x', path=self.root / 'missing/a.json')[0], 1)
        for answers in ((ADDRESS, APP_PASSWORD, ''), (ADDRESS, '  ', 'x'), ('nobody', APP_PASSWORD, 'x'),
                        (ADDRESS, APP_PASSWORD, KeyboardInterrupt()), (EOFError('server says'),)):
            self.assertEqual(self.setup_with(*answers)[0], 1)
        self.assertEqual(self.secrets.read_bytes(), before)

    def test_setup_refuses_a_prompt_that_would_show_the_secret(self):
        def visible(prompt):
            warnings.warn('Can not control echo on the terminal.', mail.getpass.GetPassWarning)
            return ADDRESS
        before = self.secrets.read_bytes()
        with patch.object(mail.getpass, 'getpass', visible):
            self.assertEqual(self.command('setup', self.secrets)[0], 1)
        self.assertEqual(self.secrets.read_bytes(), before)

    def test_unknown_arguments_are_not_repeated(self):
        for args in ((), ('run',), ('server says', 'x'), ('setup', self.secrets, APP_PASSWORD)):
            self.assertEqual(self.command(*args)[0], 1)

    def test_the_script_itself(self):
        self.secrets.chmod(0o640)
        done = subprocess.run([sys.executable, mail.__file__, 'run', self.config_file], capture_output=True, text=True)
        self.assertEqual((done.returncode, json.loads(done.stdout), done.stderr),
                         (1, {'error': 'invalid_credentials_file', 'outcomes': {}}, ''))
        self.assert_silent(done.stdout)

    def test_a_python_without_the_workbook_reader_shows_no_traceback(self):
        done = subprocess.run([sys.executable, '-I', '-S', mail.__file__, 'setup', self.secrets], capture_output=True, text=True)
        self.assertEqual((done.returncode, done.stdout, done.stderr.count('\n')), (1, '', 1))
        self.assert_silent(done.stderr)

    def test_connects_with_a_verified_certificate_and_a_time_limit(self):
        with patch.object(imaplib, 'IMAP4_SSL') as client:
            self.assertIs(mail.connect(ADDRESS, APP_PASSWORD), client.return_value)
            (host, port), options = client.call_args
            self.assertEqual((host, port, options['timeout']), ('imap.gmail.com', 993, 20))
            self.assertTrue(options['ssl_context'].check_hostname)
            self.assertEqual(options['ssl_context'].verify_mode, ssl.CERT_REQUIRED)
            client.return_value.login.assert_called_once_with(ADDRESS, APP_PASSWORD)
            client.return_value.login.side_effect = imaplib.IMAP4.error('server says')
            with self.assertRaises(imaplib.IMAP4.error):
                mail.connect(ADDRESS, APP_PASSWORD)
            client.return_value.shutdown.assert_called_once_with()


if __name__ == '__main__':
    unittest.main()
