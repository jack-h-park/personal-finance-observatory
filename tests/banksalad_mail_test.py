from datetime import datetime
from email import message_from_bytes, policy
from email.message import EmailMessage
import importlib.util
from io import BytesIO
import os
from pathlib import Path
import subprocess
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import zipfile
import zlib

from openpyxl import Workbook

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


if __name__ == '__main__':
    unittest.main()
