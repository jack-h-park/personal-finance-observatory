"""Place the workbooks that BankSalad mails to a dedicated mailbox in the spending inbox folder.

The mailbox is only ever read. Nothing a mail, a server or a password holds is printed.
"""
from contextlib import suppress
from datetime import datetime, timezone
from email import message_from_bytes, policy
from email.parser import BytesHeaderParser
import getpass
import hashlib
import imaplib
from io import BytesIO
import json
import math
import os
from pathlib import Path
import re
import runpy
import ssl
import stat
import sys
import tempfile
import time
import warnings
import zipfile
import zlib

try:
    inbox = runpy.run_path(str(Path(__file__).with_name('spending-inbox.py')))
except ModuleNotFoundError:
    sys.exit('Run this with the Python that has the workbook reader installed.')
EXPORT_ADDRESS = 'export-noreply@banksalad.com'
MAX_FILE = 16 * 1024 * 1024
MAX_FROM = 1_000
MAX_RESULTS = 16_384
MAX_HEADER = 256 * 1024
MAX_MAIL = 24 * 1024 * 1024
DAY = 24 * 60 * 60
SEARCH_DAYS = 60
KEEP_DAYS = 90  # Longer than the search, so that no mail found again has lost its record.
GIVE_UP = 12 * 60 * 60  # Seconds one mail may keep failing; the health check reports the intake after 24 hours.
STALE = 60 * 60
PENDING = '.banksalad-mail-'
TIME_LIMIT = 30  # Seconds in which a new mail may be started; the runner ends the step after 60.
CREDENTIALS = ('address', 'appPassword', 'zipPassword')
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


class Unavailable(Exception):
    """The mailbox did not answer as it should; carries nothing of what it said."""
    record = {}  # What was known of the mail being fetched.


class Unreadable(Unavailable):
    """One mail could not be fetched, while the connection still works."""


class BadCredentials(Exception):
    pass


def connect(address, password):
    # Without a context of its own, imaplib accepts any certificate.
    client = imaplib.IMAP4_SSL('imap.gmail.com', 993, ssl_context=ssl.create_default_context(), timeout=20)
    try:
        client.login(address, password)
    except BaseException:
        client.shutdown()
        raise
    return client


def ask(call, *args, fault=Unavailable):
    """The data of an OK answer. imaplib raises many types on an unexpected one."""
    try:
        status, data = call(*args)
    except Exception:
        raise Unavailable from None
    if status != 'OK' or not isinstance(data, (list, tuple)):
        raise fault
    return data


def fetch(client, uid, items, section):
    """The attributes and the literal of this mail; the server may add answers about others."""
    text, literals = b'', []
    for item in ask(client.uid, 'FETCH', str(uid), f'({items})', fault=Unreadable):
        if isinstance(item, tuple):
            text += item[0]
            if re.search(rb'\b' + re.escape(section) + rb'(?:<0>)? \{\d+\}$', item[0], re.IGNORECASE):
                literals.append(item[1])
        elif isinstance(item, bytes):  # The end of one answer.
            text += item
            found = re.search(rb'\bUID (\d{1,10})\b', text, re.IGNORECASE)
            if literals and found and int(found[1]) == uid:
                return text, literals[0]
            text, literals = b'', []
    raise Unreadable


def fetch_headers(client, uid):
    text, header = fetch(client, uid, f'RFC822.SIZE INTERNALDATE BODY.PEEK[HEADER]<0.{MAX_HEADER}>', b'BODY[HEADER]')
    size = re.search(rb'\bRFC822\.SIZE (\d{1,15})\b', text, re.IGNORECASE)
    date = re.search(rb'\bINTERNALDATE "([^"]{1,40})"', text, re.IGNORECASE)
    try:
        received = datetime.strptime(date[1].decode().strip(), '%d-%b-%Y %H:%M:%S %z').astimezone(timezone.utc)
        return int(size[1]), received.isoformat(), header
    except (TypeError, ValueError, OverflowError):
        raise Unreadable from None


def mail_digest(message, received, size):
    """The same for one mail after Gmail renumbers the mailbox."""
    identity = [next(iter(raw_values(message, name)), '') for name in ('message-id', 'date')]
    if not all(identity):  # Mails without these headers must not look like one another.
        identity += [received, str(size)]
    return hashlib.sha256('\n'.join(identity).encode('utf-8', 'surrogateescape')).hexdigest()


def examine(client, uid, zip_password, signing_domain, before_body):
    """The mail's record, its workbook when it holds a usable one, and who signed it.

    A mail is parsed only as far as it has earned: headers first, the body only from a verified sender.
    """
    size, received, header = fetch_headers(client, uid)
    record = {'mail': hashlib.sha256(header).hexdigest(), 'receivedAt': received}
    book, period, signed_by = None, {}, []
    try:
        message = BytesHeaderParser(policy=policy.default).parsebytes(header)
        record['mail'] = mail_digest(message, received, size)
        signed_by = sorted(signing_domains(message))
        outcome = judge_sender(message, signing_domain)
    except Exception:  # Untrusted input: a fault in judging belongs to this mail alone.
        outcome = 'invalid_attachment'
    if outcome is None and size > MAX_MAIL:
        outcome = 'invalid_attachment'
    if outcome is None:
        try:
            before_body()
            _, body = fetch(client, uid, 'BODY.PEEK[]', b'BODY[]')
        except Unavailable as fault:
            fault.record = record
            raise
        try:
            message = message_from_bytes(body, policy=policy.default)
            # The headers fetched before may have been cut short.
            outcome = judge_sender(message, signing_domain)
            if outcome is None:
                outcome, book, period = open_export(message, zip_password)
        except Exception:
            outcome = 'invalid_attachment'
    return {**record, 'outcome': outcome, **period}, book, signed_by


def read_credentials(path):
    """Address, app password, ZIP password and the file's time, from a file only its owner can read."""
    try:
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), 'rb') as stream:
            status = os.fstat(stream.fileno())
            if (not stat.S_ISREG(status.st_mode) or status.st_uid != os.geteuid()
                    or stat.S_IMODE(status.st_mode) & 0o177):
                raise BadCredentials
            fields = json.loads(stream.read(64 * 1024))
        return (*check_credentials(*(fields[name] for name in CREDENTIALS)), status.st_mtime_ns)
    except Exception:  # The parser's own message would quote the file.
        raise BadCredentials from None


def check_credentials(address, app_password, zip_password):
    if not all(isinstance(value, str) and value for value in (address, app_password, zip_password)):
        raise BadCredentials
    if not (address.isascii() and app_password.isascii() and '@' in address):
        raise BadCredentials
    return address, app_password, zip_password.encode()


def write_file(target, body, modified=None):
    """Complete or absent, private, and under a dot name the inbox ignores until then.

    `modified` is the file's time in seconds, when it should not be the time of writing.
    """
    with tempfile.NamedTemporaryFile(prefix=PENDING, dir=target.parent, delete=False) as temp:
        pending = Path(temp.name)
        try:
            temp.write(body)
            temp.flush()
            os.fsync(temp.fileno())
            if modified is not None:
                os.utime(pending, (modified, modified))
            os.replace(pending, target)
        finally:
            pending.unlink(missing_ok=True)


def remove_unfinished(folder, now):
    """Files left by a run that was killed while writing."""
    with suppress(OSError):
        for path in folder.iterdir():
            if path.name.startswith(PENDING):
                with suppress(OSError):
                    status = path.lstat()
                    if stat.S_ISREG(status.st_mode) and now - status.st_mtime > STALE:
                        path.unlink()


def in_folder(folder, book):
    """Whether the inbox will find this workbook here already."""
    for path in folder.iterdir():
        if path.name.startswith('.') or path.suffix.lower() != '.xlsx':
            continue
        try:
            status = path.lstat()
            if stat.S_ISREG(status.st_mode) and status.st_size == len(book) and path.read_bytes() == book:
                return True
        except OSError:  # The inbox could not read it either.
            continue
    return False


def load_state(path, now):
    """The saved state, or an empty one: reading a mail again does no harm."""
    state = {'schemaVersion': 1, 'uidValidity': None, 'lastAttempt': None, 'lastSuccess': None, 'error': None,
             'faults': {}, 'unfinished': [], 'mails': {}}
    try:
        saved = json.loads(path.read_bytes())
        if saved['schemaVersion'] != 1:
            return state
        mails = {uid: item for uid, item in saved['mails'].items() if isinstance(item, dict)
                 and is_recent(item.get('receivedAt') or item.get('failedAt'), now)}
        faults = saved.get('faults')
        faults = {uid: stamp for uid, stamp in faults.items()
                  if is_recent(stamp, now)} if isinstance(faults, dict) else {}
        return {**state, 'uidValidity': saved['uidValidity'], 'lastSuccess': saved['lastSuccess'],
                'faults': faults, 'mails': mails,
                'unfinished': [uid for uid in faults if uid in (saved.get('unfinished') or [])]}
    except Exception:
        return state


def is_recent(stamp, now):
    try:
        return seconds(stamp) >= now - KEEP_DAYS * DAY
    except (TypeError, ValueError, OverflowError):
        return False


def seconds(stamp):
    return datetime.fromisoformat(stamp).timestamp()


def utc(seconds):
    return datetime.fromtimestamp(seconds, timezone.utc)


def open_inbox(client, since):
    """The mailbox's UIDVALIDITY and the UIDs since that day of mails naming the export address, newest first.

    The mailbox may serve other purposes, so no other mail is fetched. The search matches any part of
    the From header; judge_sender still decides who sent each mail it returns.
    """
    ask(lambda: client.select('INBOX', readonly=True))
    try:
        _, (validity, *_) = client.response('UIDVALIDITY')
        validity = re.fullmatch(rb'\d{1,20}', validity)[0].decode()
    except Exception:
        raise Unavailable from None
    found = ask(client.uid, 'SEARCH', 'SINCE', since.strftime('%d-%b-%Y'), 'FROM', f'"{EXPORT_ADDRESS}"')
    if not any(isinstance(line, bytes) for line in found):  # imaplib gives None when no SEARCH line came.
        raise Unavailable
    uids = {int(word) for line in found if isinstance(line, bytes)
            for word in line.split() if re.fullmatch(rb'\d{1,10}', word)}
    return validity, sorted(uids, reverse=True)


def run(config, root, connect=connect, now=time.time, dry=False):
    """Judge the mails not seen before, place their workbooks and record the outcomes.

    `ok` is whether the mailbox was read. When it is false and `error` is null, the step was off or
    a file on this machine could not be read or written. A dry run looks at every mail and writes nothing.
    """
    result = {'ok': False, 'error': None, 'outcomes': {}, 'mails': []}
    intake = config.get('mailIntake')
    if not isinstance(intake, dict) or not dry and intake.get('enabled') is not True:
        return result
    started = now()
    state_file = root / 'mail-intake.json'
    state = load_state(state_file, started)
    state['lastAttempt'] = utc(started).isoformat(timespec='seconds')

    def save():
        if not dry:
            write_file(state_file, json.dumps(state).encode())

    def note(**changes):
        """Save these changes, or keep none of them."""
        before = dict(state)
        state.update(changes)
        try:
            save()
        except BaseException:
            state.update(before)
            raise

    client = None
    try:
        folder, signing_domain = Path(config['workbookInbox']['folder']), intake['signingDomain']
        # Checked first, because a mail judged against a wrong value would not be judged again.
        if not isinstance(signing_domain, str) or not signing_domain:
            raise ValueError
        if not dry:
            remove_unfinished(folder, started)
            remove_unfinished(root, started)
        address, app_password, zip_password, changed = read_credentials(intake.get('credentials'))
        try:
            client = connect(address, app_password)
        except Exception:
            raise Unavailable from None
        validity, uids = open_inbox(client, utc(started - SEARCH_DAYS * DAY))
        if validity != state['uidValidity']:
            state.update(uidValidity=validity, faults={}, unfinished=[], mails={})
        found = {str(uid) for uid in uids}
        state['faults'] = {uid: stamp for uid, stamp in state['faults'].items() if uid in found}
        state['unfinished'] = [uid for uid in state['unfinished'] if uid in found]
        failing = {uid: min(seconds(stamp), started) for uid, stamp in state['faults'].items()}
        given_up = {}
        if dry:  # Which looks again at the mails given up, too.
            given_up = {uid: seconds(item['failedAt']) for uid, item in state['mails'].items() if 'failedAt' in item}
            failing.update(given_up)
        # A failure can end the run, so failing mails come after all others. Among them the oldest failure is first:
        # its time runs out first, and a newer failing mail must not keep it from being tried until then.
        uids.sort(key=lambda uid: (str(uid) in given_up, failing.get(str(uid), -math.inf)))
        seen, unreadable, attempted = set(), False, False
        for uid in uids:
            known = {} if dry else state['mails'].get(str(uid))
            if known and (known.get('outcome') != 'password_rejected' or known.get('credentials') == changed):
                continue
            # One mail is always started, or a slow connection would pass for success without reading any.
            if not dry and attempted and now() - started >= TIME_LIMIT:
                break
            attempted, disconnected = True, False
            first = failing.get(str(uid), started)
            since = utc(first).isoformat(timespec='seconds')

            def before_body():
                if dry:
                    return
                # A run killed here can note nothing afterwards, so the attempt is noted first. A mail whose
                # last attempt never ended is not tried again after the limit: that would only repeat it.
                if str(uid) in state['unfinished'] and started - first >= GIVE_UP:
                    raise Unreadable
                note(faults={**state['faults'], str(uid): since},
                     unfinished=sorted({*state['unfinished'], str(uid)}))

            try:
                record, book, signed_by = examine(client, uid, zip_password, signing_domain, before_body)
            except Unavailable as fault:
                disconnected = not isinstance(fault, Unreadable)
                if started - first < GIVE_UP:
                    state['faults'] = {**state['faults'], str(uid): since}
                    unreadable = True
                    if disconnected:
                        break
                    continue
                unknown = {'mail': hashlib.sha256(f'{validity}\n{uid}'.encode()).hexdigest(), 'receivedAt': None}
                record = {**unknown, **fault.record, 'outcome': 'invalid_attachment', 'failedAt': since}
                book, signed_by = None, []
            finally:
                state['unfinished'] = [key for key in state['unfinished'] if key != str(uid)]
            state['faults'] = {key: stamp for key, stamp in state['faults'].items() if key != str(uid)}
            if record['outcome'] == 'password_rejected':
                record['credentials'] = changed
            if record['outcome'] == 'ok':
                checksum = hashlib.sha256(book).hexdigest()
                record.update(outcome='received', sha256=checksum)
                if (checksum in seen or (root / 'intake/index' / (checksum + '.json')).is_file()
                        or in_folder(folder, book)):
                    record['outcome'] = 'duplicate'
                elif not dry:
                    # Of the exports that end on the same day the runner uses the file modified last. Mails are
                    # read newest first, so the time of writing would make that the oldest one.
                    arrived = record['receivedAt'] and min(seconds(record['receivedAt']), started)
                    write_file(folder / f'banksalad-{checksum[:16]}.xlsx', book, arrived)
                seen.add(checksum)
            note(mails={**state['mails'], str(uid): record})
            result['outcomes'][record['outcome']] = result['outcomes'].get(record['outcome'], 0) + 1
            result['mails'].append({**{key: record[key] for key in ('outcome', 'start', 'end') if key in record},
                                    'signedBy': signed_by})
            if disconnected:
                break
        if unreadable:
            raise Unavailable
        state['lastSuccess'] = state['lastAttempt']
        result['ok'] = True
    except Unavailable:
        result['error'] = 'mail_unavailable'
    except BadCredentials:
        result['error'] = 'invalid_credentials_file'
    except Exception:  # A file here could not be read or written; its message would name the path.
        pass
    finally:
        if client is not None:
            with suppress(Exception):
                client.shutdown()
    state['error'] = result['error']
    try:
        save()
    except Exception:
        result['ok'] = False
    return result


def setup(path):
    """Ask for the credentials without showing them, and save them for their owner alone."""
    if path.is_symlink() or path.exists() and not path.is_file():
        print('Not saved: the path is a link or not a file.', file=sys.stderr)
        return False
    with warnings.catch_warnings():
        # getpass only warns when it cannot hide what is typed.
        warnings.simplefilter('error', getpass.GetPassWarning)
        address = getpass.getpass('Mailbox address (hidden): ').strip()
        # Google shows the app password in groups of four.
        app_password = ''.join(getpass.getpass('App password (hidden): ').split())
        zip_password = getpass.getpass('ZIP password (hidden): ')
    check_credentials(address, app_password, zip_password)
    write_file(path, json.dumps(dict(zip(CREDENTIALS, (address, app_password, zip_password)))).encode())
    print('Saved.')
    return True


def main(arguments):
    """The exit code. No error's own text is shown: it can hold a secret, a path or part of a mail."""
    if len(arguments) != 2 or arguments[0] not in ('run', 'check', 'setup'):
        print('Usage: banksalad-mail.py run CONFIG | check CONFIG | setup PATH', file=sys.stderr)
        return 1
    action, path = arguments[0], Path(arguments[1])
    if action == 'setup':
        try:
            return 0 if setup(path) else 1
        except (Exception, KeyboardInterrupt):
            print('Not saved: an answer was unusable, or the file could not be written.', file=sys.stderr)
            return 1
    result = {'ok': False, 'error': None, 'outcomes': {}, 'mails': []}
    try:
        result = run(json.loads(path.read_bytes()), path.resolve().parent, connect=connect, dry=action == 'check')
    except (Exception, KeyboardInterrupt):
        pass
    if action == 'check':
        for item in result['mails']:
            print(json.dumps(item))
        if not result['ok'] and not result['error']:
            print('The configuration or a file on this machine could not be used.', file=sys.stderr)
    print(json.dumps({key: result[key] for key in ('error', 'outcomes')}))
    return 0 if result['ok'] else 1


if __name__ == '__main__':
    os.umask(0o077)
    warnings.simplefilter('ignore')  # A warning would print this file's path.
    sys.exit(main(sys.argv[1:]))
