"""Measure a year of weekly BankSalad exports against one export for the whole year.

Run by hand; it takes minutes and no test run collects it. From the repository root, with the
Python that has openpyxl:

    .venv/bin/python -u tests/spending_inbox_load.py                      # 52 weeks
    .venv/bin/python -u tests/spending_inbox_load.py --weeks 6 --seed 2   # a short run on other data

Everything is invented and drawn from a seed, the same one unless another is given. Each week drops
one BankSalad workbook that starts on the first of the previous month, and each month one Samsung
workbook with two cards. The runner's own command ticks, with real processes for the scan, the
evidence and the publication, and a waiting batch is approved through the Data Ops folder. Only the
page that a publication is checked against is a stand-in.

Exits 1 when the two ledgers differ, a tick fails, or a tick with nothing new takes 600 seconds.
"""
import argparse
from collections import Counter
from contextlib import closing
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import random
import runpy
import shutil
import subprocess
import sys
import tempfile
import threading
import time

from openpyxl import Workbook

from spending_daily_test import DailySpendingTest, daily

SEED = 20260103
FIRST_EXPORT = date(2026, 1, 3)  # A Saturday.
IDLE_LIMIT = 600
CARDS = {'sample-card': ('0000-****-****-1234', '본인', 'Example Card'),
         'sample-family-card': ('0000-****-****-5678', '가족', 'Example Family Card')}
CHECKOUT = Path(daily.__file__).resolve().parents[1]
reader = runpy.run_path(str(CHECKOUT / 'scripts/read-spending-workbooks.py'))


def month_start(day):
    return day.replace(day=1)


def previous_month(day):
    return month_start(month_start(day) - timedelta(days=1))


def month_end(day):
    return month_start(month_start(day) + timedelta(days=31)) - timedelta(days=1)


def household(last, seed):
    """Every row BankSalad would list through `last`, and the card approvals behind them.

    An export is made at noon, so a row of the export's own afternoon first appears a week later.
    The second card is used on about one day in three, so some pairs of files share only days without it.
    """
    pick = random.Random(seed)
    rows, approvals = [], []
    amounts = iter(pick.sample(range(1100, 99900, 10), 5000))  # No two unrelated rows look alike.

    def add(day, hour, label, text, amount, kind='지출', category='식비'):
        rows.append(dict(day=day, hour=hour, label=label, text=text, amount=amount, kind=kind, category=category))

    def cancel_later(day):
        return min(day + timedelta(days=pick.randint(1, 9)), last)

    day = previous_month(FIRST_EXPORT)
    while day <= last:
        for account, daily_chance in (('sample-card', 0.8), ('sample-family-card', 0.35)):
            for _ in range(pick.randint(1, 3) if pick.random() < daily_chance else 0):
                text, amount, hour = f'Example Store {pick.randint(1, 40)}', next(amounts), pick.randint(8, 21)
                cancelled = cancel_later(day) if pick.random() < 0.03 else None
                approvals.append(dict(account=account, day=day, hour=hour, text=text, amount=amount,
                                      code=str(len(approvals) + 1), cancelled=cancelled))
                add(day, hour, CARDS[account][2], text, -amount)
                if cancelled:
                    add(cancelled, 15, CARDS[account][2], text, amount)
        for _ in range(pick.randint(0, 2)):
            text, amount = f'Example Shop {pick.randint(1, 25)}', next(amounts)
            add(day, pick.randint(8, 21), 'fixture', text, -amount)
            if pick.random() < 0.05:
                add(cancel_later(day), 15, 'fixture', text, amount)
        if day.weekday() == 5:  # The export's day: always a late row, and twins on either side of noon.
            add(day, 18, 'fixture', 'Example Late Shop', -next(amounts))
            if day.day <= 14:
                twin = next(amounts)
                add(day, 9, 'fixture', 'Example Twin Cafe', -twin)
                add(day, 19, 'fixture', 'Example Twin Cafe', -twin)
        if day.day == 25:
            add(day, 10, 'fixture', 'Example Employer', 3000000, '수입', '급여')
            add(day, 11, 'fixture', 'Example Card Bill', -next(amounts), '이체', '카드대금')
            add(day, 11, 'fixture', 'Example Savings', -next(amounts), '이체', '내계좌이체')
        if day.day == 12:
            add(day, 11, 'fixture', 'Example Person', -next(amounts), '이체', '이체')
        day += timedelta(days=1)
    return rows, approvals


def listed(rows, start, export_day):
    """The rows of an export, newest first."""
    chosen = [row for row in rows if start <= row['day'] and (row['day'], row['hour']) < (export_day, 12)]
    chosen.sort(key=lambda row: (row['day'], row['hour']), reverse=True)
    return [(row['day'].isoformat(), row['kind'], row['category'], row['text'], row['amount'], 'KRW', row['label'])
            for row in chosen]


def samsung_workbook(path, approvals, start, end, export_day):
    lines = []
    for item in approvals:
        if not start <= item['day'] <= end or (item['day'], item['hour']) >= (export_day, 12):
            continue
        card, holder, _ = CARDS[item['account']]
        cancelled = item['cancelled'] and item['cancelled'] < export_day
        for amount, status in ((item['amount'], '-'), (-item['amount'], '전체취소'))[:2 if cancelled else 1]:
            lines.append([card, holder, item['day'].strftime('%Y.%m.%d'), f"{item['hour']:02d}:00:00", item['text'],
                          amount, '일시불', '0', item['code'], status, 0, ' '])
    book = Workbook()
    book.active.title = '■ 카드이용내역'
    book.active.append(reader['SAMSUNG_SUMMARY'])
    book.active.append([f'{start:%Y.%m.%d} ~ {end:%Y.%m.%d}', '국내', '일시불', sum(line[5] for line in lines), len(lines)])
    sheet = book.create_sheet('■ 국내이용내역')
    sheet.append(reader['SAMSUNG_COLUMNS'])
    for line in lines:
        sheet.append(line)
    book.save(path)


class Page(BaseHTTPRequestHandler):
    """Answers the check that follows each publication, in place of the web app."""

    def do_GET(self):
        self.send_response(200)
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(b'id="spending-lead" Selected transaction')

    def log_message(self, *_):
        pass


class Household:
    """One installation of the runner with its own ledger, drop folder and published snapshot."""

    def __init__(self, url):
        self.case = DailySpendingTest()
        self.case.setUp()
        self.root = self.case.root
        self.files = 0
        self.failed = []
        python = os.environ['STOCK_PYTHON_BIN']
        start = previous_month(FIRST_EXPORT).isoformat()
        config = self.case.banksalad_spending_setup(
            [('2025-11-20', '지출', '식비', 'Unused', -1, 'KRW', 'fixture')], {'from': start})
        shutil.rmtree(self.root / 'intake')  # Only the scan fills it here.
        self.folder = self.case.enable_owner_review(config)
        self.drop = self.root / 'drop'
        self.drop.mkdir()
        owner = dict(state='confirmed', ownerId='self')
        self.write('accounts.json', dict(accounts={name: dict(institution='samsung', inventory=dict(
            role='primary', accountId=name, providerId='samsung', owner=owner,
            dimensions=dict(wrappers=[], assetClasses=[]), lifecycle=dict(state='active'), requirements=[]))
            for name in ('checking', *CARDS)}))
        bindings = [self.write(name + '.json', dict(accountId=name, samsungCardNumber=card, samsungHolder=holder,
                                                    bankSaladPaymentMethod=label))
                    for name, (card, holder, label) in CARDS.items()]
        config.update(
            node=shutil.which('node'), tsx=str(CHECKOUT / 'node_modules/tsx/dist/cli.mjs'),
            accounts=str(self.root / 'accounts.json'),
            publishCommand=[python, daily.__file__, 'receive', str(self.case.remote), url],
            workbookInbox=dict(folder=str(self.drop), binding=bindings[0], additionalCards=[
                dict(accountId='sample-family-card', binding=bindings[1],
                     accountLabels=dict(en='Family card', ko='가족카드'))]))
        self.config = Path(self.write('config.json', config))
        self.seed_ledger(config)

    def write(self, name, value):
        path = self.root / name
        path.write_bytes(daily.encode(value))
        return str(path)

    def seed_ledger(self, config):
        """Replace the fixture's ledger with one the importer made, holding one old row of the bank account."""
        workspace = self.root / 'seed-workspace'
        workspace.mkdir()
        rows = self.root / 'seed.csv'
        rows.write_text('accountId,postedDate,description,amountMinor,currency,kind\n'
                        'checking,2025-11-20,Imported once,-900,KRW,purchase\n')
        command = [config['node'], config['tsx'], str(CHECKOUT / 'scripts/import-spending.ts'), '--workspace', str(workspace),
                   '--accounts', config['accounts'], '--input', str(rows), '--source', 'synthetic-seed',
                   '--from', '2025-11-01', '--to', '2025-11-30']

        def importer(*extra):
            done = subprocess.run([*command, *extra], cwd=CHECKOUT, capture_output=True, check=True)
            return json.loads(done.stdout)

        importer('--apply', '--review-token', importer()['reviewToken'])
        [made] = workspace.rglob('spending.sqlite')
        ledger = self.root / 'runs/seed' / daily.STORAGE
        shutil.copyfile(made, ledger)
        packet = json.loads(self.case.original)
        with closing(daily.db_at(ledger)) as db:
            packet['snapshot']['rows'] = [
                dict(id=key, activityDate=day, **{name: json.loads(payload)[name] for name in (
                    'accountId', 'postedDate', 'currency', 'amountMinor', 'kind', 'description')})
                for key, day, payload in db.execute('SELECT id,posted_date,payload FROM spending_transaction')]
        for path in (self.root / 'runs/seed/snapshot.json', self.case.remote):
            path.write_bytes(daily.encode(packet))

    def place(self, source):
        """Copy a workbook in as if an hour old; the scan leaves a file alone for its first two minutes."""
        self.files += 1
        target = self.drop / source.name
        shutil.copyfile(source, target)
        stamp = time.time() - 3600 + self.files
        os.utime(target, (stamp, stamp))

    def tick(self):
        started = time.monotonic()
        done = subprocess.run([sys.executable, daily.__file__, 'tick', str(self.config)],
                              capture_output=True, text=True)
        seconds = time.monotonic() - started
        if not done.stdout:
            raise SystemExit(f'The tick stopped: {done.stderr.strip()}')
        report = json.loads(done.stdout)
        if report['status'] != 'checked':
            inbox = report.get('inbox', {})
            self.failed.append(dict(sources=report['sources'], inbox=inbox.get('reason')))
            print(f'  tick failed: {json.dumps(self.failed[-1])}', flush=True)
        return report, seconds

    def settle(self):
        """Tick until the new files are in the ledger, approving what waits. Returns each tick's seconds."""
        spent = []
        while True:
            before = self.state()
            report, seconds = self.tick()
            spent.append(seconds)
            waiting = report['sources']['korea']['status'] == 'awaiting_review'
            if waiting:
                self.case.approve_waiting_batch(self.folder)
            elif self.state() == before:
                return spent
            if len(spent) > 8:
                raise SystemExit(f'Still not settled after {len(spent)} ticks: {json.dumps(report)}')

    def state(self):
        """What changes when a tick queues, closes or publishes something."""
        return sorted(str(path.relative_to(self.root)) for name in ('published.json', 'rejected.json', 'pointer.json')
                      for path in (self.root / 'runs').glob('*/' + name))

    def rows(self):
        """The active ledger's rows by id, after checking that the published snapshot lists the same ones."""
        active = daily.active_run(self.root)
        with closing(daily.db_at(self.root / 'runs' / active / daily.STORAGE)) as db:
            rows = {key: json.loads(payload) for key, payload in db.execute('SELECT id,payload FROM spending_transaction')}
        published = json.loads(self.case.remote.read_bytes())['snapshot']['rows']
        if {row['id'] for row in published} != rows.keys():
            raise SystemExit('The published snapshot does not list the ledger rows.')
        return rows

    def previews(self):
        return {path.parent.name: path.stat().st_mtime_ns for path in (self.root / 'runs').glob('*/preview.json')}

    def size(self):
        return sum(path.stat().st_size for path in (self.root / 'runs').rglob('*') if path.is_file())

    def contents(self):
        """Bytes and files in runs/ by what they are, the largest first."""
        size, files = Counter(), Counter()
        for path in (self.root / 'runs').rglob('*'):
            if path.is_file():
                name = f'archived {path.suffix} in records/' if 'records' in path.parts else path.name
                size[name] += path.stat().st_size
                files[name] += 1
        return [(name, (total, files[name])) for name, total in size.most_common()]


def totals(rows):
    """Amount and count per account, month and kind."""
    amount, count = Counter(), Counter()
    for row in rows.values():
        key = row['accountId'], row['postedDate'][:7], row['kind']
        amount[key] += row['amountMinor']
        count[key] += 1
    return {key: (amount[key], count[key]) for key in sorted(amount)}


def load():
    return '%.0f/%.0f/%.0f' % os.getloadavg()


def measure(weeks, seed, url, made):
    last = FIRST_EXPORT + timedelta(days=7 * (weeks - 1))
    rows, approvals = household(last, seed)
    weekly, yearly = Household(url), Household(url)
    homes = [weekly, yearly]
    try:
        def banksalad(name, start, export_day):
            path = made / name
            subprocess.run([weekly.case.python, '-c', weekly.case.banksalad_fixture, str(path),
                            json.dumps(listed(rows, start, export_day))], check=True)
            return path

        refunded = []  # Cancellations a Samsung file lists; it lists only those made before it.

        def samsung(start, end, export_day):
            refunded.extend(item for item in approvals if start <= item['day'] <= end
                            and item['cancelled'] and item['cancelled'] < export_day)
            path = made / f'samsung-{start:%Y-%m}.xlsx'
            samsung_workbook(path, approvals, start, end, export_day)
            yearly.place(path)
            weekly.place(path)

        print(f'Seed {seed}: {weeks} weekly exports, {len(rows)} BankSalad rows, {len(approvals)} card approvals; load {load()}')
        month, spent, issuers, started = previous_month(FIRST_EXPORT), [], 0, time.monotonic()
        for week in range(weeks):
            export_day = FIRST_EXPORT + timedelta(days=7 * week)
            # The issuer lists a month completely from the third day after it.
            while month_end(month) + timedelta(days=3) <= export_day:
                samsung(month, month_end(month), export_day)
                month, issuers = month_end(month) + timedelta(days=1), issuers + 1
            if export_day == last:
                samsung(month, export_day, export_day)
                issuers += 1
            weekly.place(banksalad(f'banksalad-{export_day}.xlsx', previous_month(export_day), export_day))
            spent += weekly.settle()
            if export_day == last or (export_day + timedelta(days=7)).month != export_day.month:
                print(f'{export_day:%Y-%m}: {week + 1} BankSalad and {issuers} Samsung files, {len(weekly.previews())} runs, '
                      f'{weekly.size() / 1e6:.0f} MB, {len(spent)} ticks, slowest {max(spent):.0f} s, '
                      f'{time.monotonic() - started:.0f} s in all, load {load()}', flush=True)
                spent = []

        idle, again = [], set()
        for _ in range(3):
            before, state, active = weekly.previews(), weekly.state(), daily.active_run(weekly.root)
            _, seconds = weekly.tick()
            again |= {run for run, stamp in weekly.previews().items() if stamp != before.get(run)}
            idle.append(seconds)
            if (state, active) != (weekly.state(), daily.active_run(weekly.root)):
                raise SystemExit('A tick with nothing new changed something.')
            print(f'Idle tick: {seconds:.1f} s, load {load()}', flush=True)
        print(f'Runs: {len(weekly.previews())}, {weekly.size() / 1e6:.0f} MB in runs/, of which')
        for name, (size, files) in weekly.contents():
            print(f'  {size / 1e6:8.1f} MB in {files:>6} files: {name}')
        print(f'Previewed again on every tick: {len(again)}')
        pairs = daily.read(weekly.root / 'intake-status.json')['pairs']
        print(f"Pairs by status: {dict(Counter(pair['status'] for pair in pairs))}")
        for pair in pairs:
            if pair['status'] in ('already_published', 'no_card_activity'):
                continue
            preview = daily.read(weekly.root / 'runs' / pair['run'] / 'preview.json')
            shared = daily.holds_in_shared_days(weekly.root / 'intake', pair, preview['held'])
            print(f"  {pair['status']} {pair['start']}..{pair['end']}, {pair.get('accountId', 'main card')}: "
                  f"{preview['inserted']} new, {preview['matched']} matched, {len(preview['held'])} held, on shared days "
                  f"{[(hold['reason'], hold.get('fingerprint', {}).get('postedDate')) for hold in shared]}")
        # A pair whose preview fails is tried again on every tick; those after it are still read.
        for run in sorted(path.parent for path in (weekly.root / 'runs').glob('*/pointer.json')):
            if not (run / 'preview.json').is_file():
                pointer = daily.read(run / 'pointer.json')
                print(f"Queued, and its preview fails: {pointer['from']}..{pointer['to']} for {pointer['connectionKey'][:14]}")

        yearly.place(banksalad('banksalad-year.xlsx', previous_month(FIRST_EXPORT), last))
        yearly.settle()
        late = [item for item in approvals if item['cancelled'] and item['cancelled'] < last and item not in refunded]
        print(f'Card refunds made after the only Samsung file of their purchase, which no file here can post: {len(late)}')
        return compare(weekly, yearly, made_of(rows, approvals, refunded, last)) and max(idle) < IDLE_LIMIT and not any(home.failed for home in homes)
    finally:
        for home in homes:
            home.case.doCleanups()


def made_of(rows, approvals, refunded, last):
    """Amount and count per account and kind of what the files could show, from the household itself."""
    seen = [row for row in rows if row['label'] == 'fixture' and (row['day'], row['hour']) < (last, 12)]
    events = [('checking', 'purchase', -900)]  # The row the ledger began with.
    events += [('checking', 'purchase' if row['amount'] < 0 else 'refund', row['amount']) for row in seen if row['kind'] == '지출']
    transfers = {'카드대금': 'card_payment', '내계좌이체': 'own_transfer'}  # A plain transfer is held.
    events += [('checking', transfers[row['category']], row['amount']) for row in seen if row['category'] in transfers]
    events += [(item['account'], 'purchase', -item['amount']) for item in approvals if (item['day'], item['hour']) < (last, 12)]
    events += [(item['account'], 'refund', item['amount']) for item in refunded]
    return by_kind(events)


def by_kind(events):
    amount, count = Counter(), Counter()
    for account, kind, value in events:
        amount[account, kind] += value
        count[account, kind] += 1
    return {key: (amount[key], count[key]) for key in amount}


def compare(weekly, yearly, made):
    """Print both ledgers' totals; true when they and the row ids are equal."""
    many, one = weekly.rows(), yearly.rows()
    by_many, by_one = totals(many), totals(one)
    print('Account, month, kind: total and rows from the weekly exports (and from one export where it differs)')
    for key in sorted(by_many.keys() | by_one.keys()):
        amount, count = by_many.get(key, (0, 0))
        other = '' if by_many.get(key) == by_one.get(key) else f'   DIFFERS: {by_one.get(key, (0, 0))}'
        print(f'  {key[0]:19} {key[1]} {key[2]:13} {amount:>12,} {count:>4}{other}')
    held = [Counter(hold['reason'] for hold in home.case.published_holds()) for home in (weekly, yearly)]
    print(f'Held rows: weekly {dict(held[0])}, one export {dict(held[1])}')
    entered = by_kind((row['accountId'], row['kind'], row['amountMinor']) for row in many.values())
    print('Account and kind: amount and rows the household made (and in the weekly ledger where it differs)')
    for key in sorted(made.keys() | entered.keys()):
        amount, count = made.get(key, (0, 0))
        other = '' if made.get(key) == entered.get(key) else f'   DIFFERS: {entered.get(key, (0, 0))}'
        print(f'  {key[0]:19} {key[1]:13} {amount:>12,} {count:>4}{other}')
    print(f'Rows: weekly {len(many)}, one export {len(one)}; ids only in one of them: {len(many.keys() ^ one.keys())}')
    return by_many == by_one and many.keys() == one.keys() and made == entered


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--weeks', type=int, default=52, choices=range(2, 53), metavar='2..52')
    parser.add_argument('--seed', type=int, default=SEED)
    options = parser.parse_args()
    os.environ['STOCK_PYTHON_BIN'] = sys.executable  # For the fixtures and every process of the runner.
    server = ThreadingHTTPServer(('127.0.0.1', 0), Page)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    with tempfile.TemporaryDirectory() as made:
        passed = measure(options.weeks, options.seed, f'http://127.0.0.1:{server.server_port}/spending', Path(made))
    print('PASS' if passed else 'FAIL')
    return 0 if passed else 1


if __name__ == '__main__':
    sys.exit(main())
