"""Judge one mailed BankSalad export: who sent it, and whether it holds a usable workbook."""
from io import BytesIO
from pathlib import Path
import re
import runpy
import warnings
import zipfile
import zlib

inbox = runpy.run_path(str(Path(__file__).with_name('spending-inbox.py')))
EXPORT_ADDRESS = 'export-noreply@banksalad.com'
MAX_FILE = 16 * 1024 * 1024
MAX_FROM = 1_000
MAX_RESULTS = 16_384
ZIP_TYPES = ('application/zip', 'application/x-zip-compressed')


def plain_header(value):
    """The header without the text of comments and quoted strings, which a sender can choose.

    A placeholder stays for each, so that removing one neither ends nor joins a value.
    """
    kept, depth, quoted, escaped = [], 0, False, False
    for char in value:
        if escaped:
            escaped = False
        elif char == '\\' and (quoted or depth):
            escaped = True
        elif quoted:
            quoted = char != '"'
        elif char == '(':
            depth += 1
            kept.append('()')
        elif depth:
            depth -= char == ')'
        elif char == '"':
            quoted = True
            kept.append('""')
        else:
            kept.append(char)
    return ''.join(kept)


def raw_values(message, wanted):
    return [str(value) for name, value in message.raw_items() if name.lower() == wanted]


def signing_domains(message):
    """Domains whose DKIM signature Gmail verified on receipt."""
    # Raw values: the parsed form decodes encoded words, which could add a separator Gmail never wrote.
    # Only the topmost header is Gmail's own; the sender could have written any below it.
    value = next(iter(raw_values(message, 'authentication-results')), '')
    if len(value) > MAX_RESULTS:
        return set()
    server, *results = plain_header(value).lower().split(';')
    if server.split()[:1] != ['mx.google.com']:
        return set()
    domains = set()
    for result in results:
        method, *properties = result.split() or ['']
        if method != 'dkim=pass':
            continue
        for item in properties:
            found = re.fullmatch(r'header\.(?:i=\S*@|d=)([a-z0-9-]+(?:\.[a-z0-9-]+)*)', item)
            if found:
                domains.add(found[1])
    return domains


def judge_sender(message, signing_domain):
    """None for a verified export mail, otherwise why it is not one."""
    try:
        value, = raw_values(message, 'from')
        # The parser's time grows with the square of the length, and nothing is verified yet.
        if len(value) > MAX_FROM:
            return 'ignored'
        group, = message['From'].groups
        address, = group.addresses
        if group.display_name is not None or address.addr_spec.lower() != EXPORT_ADDRESS:
            return 'ignored'
    except Exception:  # The header parser raises many types on malformed input.
        return 'ignored'
    wanted = signing_domain.lower()
    if any(domain == wanted or domain.endswith('.' + wanted) for domain in signing_domains(message)):
        return None
    return 'unverified'


def own_parts(message):
    """The mail's own parts, leaving out those of a mail forwarded inside it."""
    if not message.is_multipart():
        yield message
    elif message.get_content_maintype() == 'multipart':
        for part in message.get_payload():
            yield from own_parts(part)


def is_zip(part):
    return (part.get_filename() or '').lower().endswith('.zip') or part.get_content_type() in ZIP_TYPES


def open_export(message, password):
    """The outcome, the workbook's bytes and its period; nothing touches the disk."""
    invalid = 'invalid_attachment', None, {}
    try:
        attachment, = [part for part in own_parts(message) if is_zip(part)]
        data = attachment.get_payload(decode=True)
        if len(data) > MAX_FILE:
            return invalid
        with zipfile.ZipFile(BytesIO(data)) as archive:
            member, = archive.infolist()
            # zipfile bounds how far one read expands only for these methods.
            if (not member.filename.lower().endswith('.xlsx')
                    or member.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)):
                return invalid
            encrypted = member.flag_bits & 1
            try:
                stream = archive.open(member, pwd=password)
            except NotImplementedError:  # A RuntimeError too, but no password would help.
                return invalid
            except RuntimeError:
                return ('password_rejected', None, {}) if encrypted else invalid
            with stream:
                try:
                    # The declared size is the sender's claim, so the read itself is limited.
                    book = stream.read(MAX_FILE + 1)
                except (zipfile.BadZipFile, zlib.error):
                    return ('password_rejected', None, {}) if encrypted else invalid
        if len(book) > MAX_FILE:
            return invalid
        with warnings.catch_warnings():
            warnings.simplefilter('ignore')  # openpyxl warnings can quote cell values.
            kind, start, end = inbox['identify'](book, {})
        return ('ok', book, {'start': start, 'end': end}) if kind == 'banksalad' else invalid
    except Exception:  # Untrusted input: the mail, ZIP and workbook parsers raise many types.
        return invalid
