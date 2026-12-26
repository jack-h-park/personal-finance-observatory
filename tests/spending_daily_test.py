import importlib.util
import json
from pathlib import Path
import shutil
import sqlite3
import tempfile
from datetime import datetime
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('spending_daily', Path(__file__).parents[1] / 'scripts/spending-daily.py')
daily = importlib.util.module_from_spec(spec)
spec.loader.exec_module(daily)

TOKEN = 'a' * 64
ROW = dict(accountId='checking', postedDate='2026-11-24', activityDate='2026-11-24',
           currency='USD', amountMinor=-300, kind='purchase', description='Sample charge')


class DailySpendingTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / 'latest-good.json'
        self.binding = self.root / 'binding.json'
        self.config = {'pointer': str(self.source), 'binding': str(self.binding)}
        self.binding.write_bytes(daily.encode(dict(accountId='checking')))
        self.source.write_bytes(daily.encode(dict(runId='day-one')))
        self.remote = self.root / 'operating.json'
        self.original = daily.encode(dict(version=1, asOf='2026-11-23', accounts={},
            snapshot=dict(rows=[], coverage=[], holds=['keep-existing-hold'], reviewIncomplete=False)))
        self.remote.write_bytes(self.original)
        base = self.root / 'runs/seed'
        ledger = base / daily.STORAGE
        ledger.parent.mkdir(parents=True)
        db = sqlite3.connect(ledger)
        db.execute('CREATE TABLE spending_transaction (id TEXT PRIMARY KEY,account_id,posted_date,currency,payload)')
        db.close()
        archived = ledger.parent.parent / 'records'
        archived.mkdir()
        (archived / 'receipt.json').write_bytes(b'original evidence')
        (ledger.parent.parent / 'account-labels.json').write_bytes(b'{}')
        (base / 'snapshot.json').write_bytes(self.original)
        (self.root / 'current.json').write_bytes(daily.encode(dict(run='seed')))

    def test_chase_fallback_keeps_pinned_batch_and_captures_once_per_day(self):
        pointer = self.root / 'snaptrade.json'
        config = {**self.config, 'pointer': str(pointer), 'node': 'node', 'checkout': str(self.root),
                  'connectorRepo': str(self.root), 'fallbackCapture': {'from': '2026-11-23', 'credentials': 'private'}}
        def snapshot(day, rows):
            return daily.encode(dict(through=day, **{'from': '2026-11-23'},
                pending=0, providerSyncDay=day, account=dict(id='sample'), data=rows))
        with patch.object(daily, 'datetime') as clock, patch.object(daily.subprocess, 'run') as collect:
            clock.now.return_value = datetime(2026, 11, 26, 10, 30)
            collect.return_value.returncode = 0
            collect.return_value.stdout = snapshot('2026-11-26', [dict(id='sample-row')])
            first = daily.collect_snaptrade_fallback(config, self.root / 'runs', 'card-fallback')
            pinned = pointer.read_bytes()
            archived = self.root / 'runs' / json.loads(pinned)['runId'] / 'provider.json'
            evidence = archived.read_bytes()
            self.assertEqual(first['posted'], 1)
            self.assertEqual(daily.collect_snaptrade_fallback(config, self.root / 'runs', 'card-fallback'), first)
            self.assertEqual(collect.call_count, 1)
            clock.now.return_value = datetime(2026, 11, 27, 10, 30)
            collect.return_value.stdout = snapshot('2026-11-27', [dict(id='sample-row')])
            daily.collect_snaptrade_fallback(config, self.root / 'runs', 'card-fallback')
            self.assertEqual(pointer.read_bytes(), pinned)
            self.assertEqual(archived.read_bytes(), evidence)
            clock.now.return_value = datetime(2026, 11, 28, 10, 30)
            collect.return_value.stdout = snapshot('2026-11-28', [])
            self.assertEqual(daily.collect_snaptrade_fallback(config, self.root / 'runs', 'card-fallback')['posted'], 0)
            self.assertEqual(pointer.read_bytes(), pinned)

    def test_review_receipt_keeps_the_original_provider_run_and_carries_its_decision(self):
        directory = self.root / 'runs/review-provider-run'
        archived = (directory / daily.STORAGE).parent.parent / 'records/spending'
        archived.mkdir(parents=True)
        evidence = dict(manifestSha256=TOKEN, run=dict(manifest=dict(runId='provider-run')),
                        decisions=[dict(targetPostedDate='2026-11-06')])
        body = daily.encode(evidence)
        digest = daily.digest(body)
        (archived / (digest + '.json')).write_bytes(body)
        (directory / 'pointer.json').write_bytes(daily.encode(
            dict(runId='provider-run', manifestSha256=TOKEN, connectionKey='deposit')))
        (directory / 'published.json').write_bytes(daily.encode(dict(evidenceSha256=digest)))
        next_directory = self.root / 'runs/next-provider-run'
        next_directory.mkdir()
        daily.carry_decisions(self.root / 'runs', next_directory, 'deposit', directory.name)
        self.assertEqual(daily.read(next_directory / 'carried-decisions.json')['decisions'], evidence['decisions'])
        (directory / 'pointer.json').write_bytes(daily.encode(dict(runId='different-run', manifestSha256=TOKEN)))
        with self.assertRaisesRegex(ValueError, 'invalid_applied_evidence'):
            daily.applied_evidence(directory, digest)

    def test_folder_intake_processes_only_one_reviewed_pair_and_reuses_receipt(self):
        from types import SimpleNamespace

        stage = self.root / 'intake'
        config = {**self.config, 'workbookInbox': {'folder': str(self.root / 'drop'),
            'binding': str(self.binding)}, 'workbookPython': 'python', 'checkout': str(self.root)}
        capture = {'files': [], 'pairs': []}
        with patch.object(daily.subprocess, 'run') as scan, patch.object(daily, 'enqueue_workbook') as enqueue:
            scan.return_value = SimpleNamespace(returncode=0, stdout=daily.encode(capture))
            report = daily.tick_workbook_inbox(self.root, config)
            self.assertEqual(report['pairs'], [])
            enqueue.assert_not_called()
            capture['pairs'].append({'bank': 'a' * 64, 'issuer': 'b' * 64,
                                     'start': '2026-10-01', 'end': '2026-11-30'})
            scan.return_value.stdout = daily.encode(capture)
            directory = self.root / 'runs/workbook-sample'
            directory.mkdir()
            (directory / 'published.json').write_bytes(daily.encode(dict(status='published')))
            enqueue.return_value = dict(run=directory.name)
            report = daily.tick_workbook_inbox(self.root, config)
            self.assertEqual(report['pairs'][0]['status'], 'already_published')
            enqueue.assert_called_once()
            self.assertEqual(enqueue.call_args.args[3], stage / 'originals' / ('a' * 64 + '.xlsx'))

    def inbox_pairs(self, results):
        """An inbox whose scan finds one pair per result of its preview, in that order.

        `results` maps the first letter of each pair's BankSalad checksum to the preview, or to an
        exception to raise. Returns the config, the packet of the scan, and the previews made so far.
        """
        with sqlite3.connect(self.root / 'runs/seed' / daily.STORAGE) as db:
            db.execute('CREATE TABLE spending_workbook (batch_id,record_sha256)')
            db.execute('CREATE TABLE spending_workbook_review (batch_id,workbook,row_number,transaction_id)')
        originals = self.root / 'intake/originals'
        originals.mkdir(parents=True)
        for letter in (*results, 'f'):
            (originals / (letter * 64 + '.xlsx')).write_bytes(letter.encode())
        config = {**self.config, 'workbookInbox': {'folder': str(self.root / 'drop'), 'binding': str(self.binding)},
                  'workbookPython': 'python', 'checkout': str(self.root)}
        packet = dict(files=[], pairs=[dict(bank=letter * 64, issuer='f' * 64, start='2026-10-01', end='2026-10-31')
                                       for letter in results])
        previewed = []

        def cli(_, directory, apply_token=None):
            letter = (directory / 'banksalad.xlsx').read_text()
            if not apply_token:
                previewed.append(letter)
            if isinstance(results[letter], Exception):
                raise results[letter]
            return dict(dict(status='applied' if apply_token else 'preview', reviewToken=TOKEN, inserted=0, matched=0,
                             evidenceLinked=0, held=[], issues=[], totals=[]), **results[letter])

        scan = SimpleNamespace(returncode=0, stdout=daily.encode(packet))
        for replaced in (patch.object(daily.subprocess, 'run', lambda *_, **__: scan), patch.object(daily, 'cli', cli),
                         patch.object(daily, 'publish', self.publish)):
            replaced.start()
            self.addCleanup(replaced.stop)
        return config, previewed

    def test_a_pair_without_activity_of_the_card_closes_and_is_not_previewed_again(self):
        held = dict(workbook='banksalad', row=2, reason='unconfirmed_match')
        config, previewed = self.inbox_pairs(dict(a={}, b=dict(held=[held]), c=dict(matched=1)))
        statuses = lambda: [pair['status'] for pair in daily.tick_workbook_inbox(self.root, config)['pairs']]
        self.assertEqual(statuses(), ['no_card_activity', 'awaiting_review', 'published'])
        self.assertEqual(previewed, ['a', 'b', 'c'])
        self.assertEqual(statuses(), ['no_card_activity', 'awaiting_review', 'already_published'])
        self.assertEqual(previewed, ['a', 'b', 'c', 'b'])
        [closed] = (self.root / 'runs').glob('*/rejected.json')
        self.assertEqual(daily.read(closed)['reason'], 'no_card_activity')
        self.assertFalse((closed.parent / 'approval.json').exists())
        report = dict(inbox=daily.tick_workbook_inbox(self.root, config))
        summary = daily.inbox_summary(self.root, config, report)
        self.assertEqual((summary['status'], summary['waiting']), ('checked', 1))

    def test_held_rows_outside_the_shared_days_do_not_keep_a_pair_open(self):
        # The BankSalad files cover October, the Samsung file only its days from the 10th to the 20th.
        def hold(day=None):
            return dict(workbook='banksalad', row=2, reason='unconfirmed_match',
                        **(dict(fingerprint=dict(postedDate=day, amountMinor=-100)) if day else {}))
        outside = [hold('2026-10-09'), hold('2026-10-21')]
        config, previewed = self.inbox_pairs(dict(
            a=dict(held=outside), b=dict(held=[*outside, hold('2026-10-10')]), c=dict(held=[hold('2026-10-20')]),
            d=dict(held=[*outside, hold()]), e=dict(held=outside, matched=1),
            **{'0': dict(held=outside, issues=[dict(row=2)])}))
        index = self.root / 'intake/index'
        index.mkdir()
        marker = index / ('f' * 64 + '.json')
        # Without the days of the Samsung file, no row is known to lie outside them.
        self.assertEqual(daily.tick_workbook_inbox(self.root, config)['pairs'][0]['status'], 'awaiting_review')
        marker.write_bytes(daily.encode(dict(kind='samsung', status='archived', start='2026-10-10', end='2026-10-20')))
        previewed.clear()
        waiting = 'awaiting_review'
        for again in ('abcd0', 'bcd0'):
            statuses = [pair['status'] for pair in daily.tick_workbook_inbox(self.root, config)['pairs']]
            self.assertEqual(statuses, ['no_card_activity', waiting, waiting, waiting, 'already_published', waiting])
            self.assertEqual(''.join(previewed), again)
            previewed.clear()
        # The pair that matched something published its holds, as before.
        [receipt] = [daily.read(path) for path in (self.root / 'runs').glob('*/approval.json')]
        self.assertEqual(receipt['keptHolds'], outside)

    def test_a_pair_closes_when_the_ledger_already_lists_or_excludes_its_shared_holds(self):
        def hold(key, day='2026-10-15'):
            return dict(workbook='banksalad', row=2, reason='unconfirmed_match',
                        **(dict(fingerprint=dict(postedDate=day, amountMinor=100), observationKey=key * 64) if key else {}))
        seed = self.root / 'runs/seed'
        packet = json.loads(self.original)
        # Listed under another row number by the file that published it; the other account's row is not this card's.
        packet['snapshot']['holds'] += [dict(daily.published_hold({**hold('1'), 'row': 9}, 'checking', 'KRW', 'inbox-x:run')),
                                        daily.published_hold(hold('2'), 'family-card', 'KRW', 'inbox-y:run')]
        (seed / 'snapshot.json').write_bytes(daily.encode(packet))
        with sqlite3.connect(seed / daily.STORAGE) as db:
            db.execute('CREATE TABLE spending_owner_exclusion (identity,account_id,decision)')
            db.executemany('INSERT INTO spending_owner_exclusion VALUES (?,?,?)',
                           [('3' * 64, 'checking', '{}'), ('4' * 64, 'family-card', '{}'),
                            (daily.owner_hold_key(daily.published_hold(hold(''), 'checking', 'KRW', None)), 'checking', '{}')])
        config, _ = self.inbox_pairs({
            '1': dict(held=[hold('1'), hold('3')]),
            '2': dict(held=[hold('2')]), '4': dict(held=[hold('4')]),  # Known only for another account.
            '5': dict(held=[hold('1'), hold('5')]),  # One of them is listed nowhere.
            '6': dict(held=[hold('')]),  # A row without a day names no row of another file, whatever its number.
            '7': dict(held=[hold('1')], issues=[dict(row=2)]),
        })
        index = self.root / 'intake/index'
        index.mkdir()
        (index / ('f' * 64 + '.json')).write_bytes(daily.encode(dict(start='2026-10-01', end='2026-10-31')))
        pairs = daily.tick_workbook_inbox(self.root, config)['pairs']
        self.assertEqual([pair['status'] for pair in pairs], ['no_card_activity', *['awaiting_review'] * 5])

    def test_a_closed_pair_opens_again_for_a_corrected_binding_only(self):
        results = dict(a={})
        config, previewed = self.inbox_pairs(results)
        tick = lambda: daily.tick_workbook_inbox(self.root, config)['pairs'][0]
        first = self.binding.read_bytes()
        corrected = daily.encode(dict(accountId='checking', note='corrected'))
        closed = tick()
        self.assertEqual(closed['status'], 'no_card_activity')
        # Away: the pair is read again, and here it has nothing under the other binding either.
        self.binding.write_bytes(corrected)
        other = tick()
        self.assertEqual((other['status'], previewed), ('no_card_activity', ['a', 'a']))
        self.assertNotEqual(other['run'], closed['run'])
        # And back: each binding keeps its own closed run, without another preview.
        for binding, run in ((first, closed['run']), (first, closed['run']), (corrected, other['run']), (first, closed['run'])):
            self.binding.write_bytes(binding)
            again = tick()
            self.assertEqual((again['status'], again['run']), ('no_card_activity', run))
        self.assertEqual(previewed, ['a', 'a'])
        # A correction that finds the card's rows posts them.
        self.binding.write_bytes(daily.encode(dict(accountId='checking', note='right')))
        results['a'] = dict(matched=1)
        self.assertEqual(tick()['status'], 'published')

    def test_a_pair_that_was_never_prepared_is_queued_again_under_a_corrected_binding(self):
        held = dict(workbook='banksalad', row=2, reason='unconfirmed_match')
        results = dict(a=ValueError('spending_cli_failed'), b=dict(held=[held]))
        config, previewed = self.inbox_pairs(results)
        statuses = lambda: [pair['status'] for pair in daily.tick_workbook_inbox(self.root, config)['pairs']]
        first = self.binding.read_bytes()
        self.assertEqual(statuses(), ['failed', 'awaiting_review'])
        self.binding.write_bytes(daily.encode(dict(accountId='checking', note='still wrong')))
        self.assertEqual(statuses(), ['failed', 'awaiting_review'])
        self.assertEqual(daily.tick_workbook_inbox(self.root, config)['reason'], 'spending_cli_failed')
        # Back to a run queued before, which was neither closed nor published.
        self.binding.write_bytes(first)
        results.update(a=dict(matched=1), b=dict(matched=1))
        self.assertEqual(statuses(), ['published', 'published'])

    def test_a_prepared_pair_and_every_other_source_keep_their_open_run(self):
        config, _ = self.inbox_pairs(dict(a={}))
        config['sources'] = {'inbox-x': {**config, 'kind': 'workbook', 'pointer': str(self.root / 'pointer.json')}}
        files = [self.root / 'intake/originals' / (letter * 64 + '.xlsx') for letter in 'af']
        queue = lambda **options: daily.enqueue_workbook(self.root, config, 'inbox-x', *files, '2026-10-01', '2026-10-31', **options)
        run = self.root / 'runs' / queue(inbox=True)['run']
        self.binding.write_bytes(daily.encode(dict(accountId='checking', note='corrected')))
        with self.assertRaisesRegex(ValueError, 'workbook_review_pending'):
            queue()
        (run / 'prepared.json').write_bytes(b'{}')
        with self.assertRaisesRegex(ValueError, 'workbook_review_pending'):
            queue(inbox=True)
        (run / 'prepared.json').unlink()
        self.assertNotEqual(queue(inbox=True)['run'], run.name)

    def test_only_a_run_closed_for_lack_of_activity_is_found_again(self):
        config, _ = self.inbox_pairs(dict(a={}))
        run = daily.tick_workbook_inbox(self.root, config)['pairs'][0]['run']
        (self.root / 'runs' / run / 'rejected.json').write_bytes(daily.encode(dict(run=run)))
        pair = daily.tick_workbook_inbox(self.root, config)['pairs'][0]
        self.assertEqual((pair['status'], pair['reason']), ('failed', 'workbook_rejected'))

    def tick_with_inbox(self, config):
        """Tick once with one BankSalad spending source. Returns the report, the summary and whether its step ran."""
        folder = self.root / 'owner-review'
        folder.mkdir(exist_ok=True)
        (folder / '.enabled').touch()
        config = {**config, 'ownerReview': True, 'publishCommand': ['receiver', str(self.remote), 'url'],
                  'sources': {'korea': {**self.config, 'banksaladSpending': {'from': '2026-10-01'}}}}
        with patch.object(daily, 'tick_source', lambda *_: dict(status='awaiting_source')), \
                patch.object(daily, 'tick_banksalad_spending', return_value={}) as spending:
            report = daily.tick(self.root, config)
        return report, daily.read(folder / 'automation-summary.json'), spending.called

    def test_a_failing_pair_stops_neither_the_next_pairs_nor_banksalad_spending(self):
        config, previewed = self.inbox_pairs(dict(a=ValueError('spending_cli_failed'), b=OSError('private path'), c=dict(matched=1)))
        report, summary, spending = self.tick_with_inbox(config)
        inbox = report['inbox']
        self.assertEqual([(pair['bank'][0], pair['status'], pair.get('reason')) for pair in inbox['pairs']],
                         [('a', 'failed', 'spending_cli_failed'), ('b', 'failed', 'spending_pipeline_failed'),
                          ('c', 'published', None)])
        self.assertTrue(spending)
        # Everything that shows a failed inbox reads these fields.
        self.assertEqual((report['status'], inbox['status'], inbox['reason']),
                         ('attention_required', 'failed', 'spending_cli_failed'))
        self.assertEqual((summary['status'], summary['inbox']['status'], summary['inbox']['reason']),
                         ('attention_required', 'failed', 'spending_cli_failed'))
        self.assertEqual(daily.read(self.root / 'intake-status.json'), inbox)
        self.assertNotIn('private', json.dumps([report, summary]))
        self.tick_with_inbox(config)
        self.assertEqual(previewed, ['a', 'b', 'c', 'a', 'b'])

    def test_an_unfinished_publication_of_a_pair_stops_the_inbox_at_once(self):
        config, previewed = self.inbox_pairs(dict(a=dict(matched=1), b=dict(matched=1)))
        with patch.object(daily, 'publish', side_effect=ValueError('operating_publication_failed')):
            report, summary, spending = self.tick_with_inbox(config)
        self.assertEqual(previewed, ['a'])
        self.assertFalse(spending)
        self.assertEqual(report['inbox'], dict(status='failed', reason='operating_publication_failed'))
        self.assertEqual((report['status'], summary['inbox']['status']), ('attention_required', 'failed'))

    def test_a_failed_scan_fails_the_whole_inbox(self):
        config, previewed = self.inbox_pairs(dict(a=dict(matched=1)))
        with patch.object(daily.subprocess, 'run', return_value=SimpleNamespace(returncode=1, stdout=b'')):
            report, _, spending = self.tick_with_inbox(config)
        self.assertEqual((previewed, spending), ([], False))
        self.assertEqual(report['inbox'], dict(status='failed', reason='spending_inbox_scan_failed'))

    def test_folder_intake_reviews_a_further_card_only_where_the_workbook_lists_it(self):
        from types import SimpleNamespace

        labels = dict(en='Family card', ko='가족카드')
        config = {**self.config, 'workbookInbox': {'folder': str(self.root / 'drop'), 'binding': str(self.binding),
            'additionalCards': [dict(accountId='family-card', binding='/family.json', accountLabels=labels)]},
            'workbookPython': 'python', 'checkout': str(self.root)}
        pair = lambda issuer: dict(bank='a' * 64, issuer=issuer * 64, start='2026-10-01', end='2026-11-30')
        capture = dict(files=[], pairs=[pair('b'), pair('c')], cardIssuers=[['c' * 64]])
        directory = self.root / 'runs/workbook-sample'
        directory.mkdir()
        (directory / 'published.json').write_bytes(daily.encode(dict(status='published')))
        with patch.object(daily.subprocess, 'run') as scan, patch.object(daily, 'enqueue_workbook') as enqueue:
            scan.return_value = SimpleNamespace(returncode=0, stdout=daily.encode(capture))
            enqueue.return_value = dict(run=directory.name)
            report = daily.tick_workbook_inbox(self.root, config)
        self.assertEqual(json.loads(scan.call_args.args[0][-1]), ['/family.json'])
        self.assertEqual([item.get('accountId') for item in report['pairs']], [None, None, 'family-card'])
        self.assertEqual(report['pairs'][2]['issuer'], 'c' * 64)
        sources = [next(iter(call.args[1]['sources'].values())) for call in enqueue.call_args_list]
        self.assertEqual(len({call.args[2] for call in enqueue.call_args_list}), 3)
        self.assertEqual(sources[1]['binding'], str(self.binding))
        self.assertNotIn('accountLabels', sources[1])
        self.assertEqual((sources[2]['binding'], sources[2]['accountLabels']), ('/family.json', labels))

    def test_folder_scan_reports_which_workbooks_list_a_further_card(self):
        import runpy
        from datetime import datetime
        from openpyxl import Workbook

        inbox = runpy.run_path(str(Path(daily.__file__).with_name('spending-inbox.py')))
        reader = inbox['reader']
        drop = self.root / 'drop'
        drop.mkdir()

        def issuer(name, holders):
            book = Workbook()
            book.active.title = '■ 카드이용내역'
            book.active.append(reader['SAMSUNG_SUMMARY'])
            book.active.append(['2026.10.01 ~ 2026.10.31', '국내', '일시불', 0, len(holders)])
            rows = book.create_sheet('■ 국내이용내역')
            rows.append(reader['SAMSUNG_COLUMNS'])
            for index, (card, holder) in enumerate(holders):
                rows.append([card, holder, '2026.10.05', '12:00:00', 'Store', 1000, '일시불', '0', str(index), '-', 0, ' '])
            book.save(drop / name)
            return daily.digest((drop / name).read_bytes())

        both = issuer('both.xlsx', [('0000-1', '본인'), ('0000-2', '가족')])
        issuer('own.xlsx', [('0000-1', '본인')])
        book = Workbook()
        book.active.title = '가계부 내역'
        book.active.append(reader['BANKSALAD_COLUMNS'])
        book.active.append([datetime(2026, 10, 5), None, '지출', '', '', 'Store', -1000, 'KRW', 'Card', None])
        book.save(drop / 'bank.xlsx')
        family = dict(accountId='family', samsungCardNumber='0000-2', samsungHolder='가족', bankSaladPaymentMethod=None)
        main = dict(accountId='main', samsungCardNumber='0000-1')
        later = lambda: (drop / 'bank.xlsx').stat().st_mtime + 600
        result = inbox['scan'](drop, self.root / 'stage', main, now=later, cards=[family])
        self.assertEqual(len(result['pairs']), 2)
        self.assertEqual(result['cardIssuers'], [[both]])
        self.assertNotIn('cardIssuers', inbox['scan'](drop, self.root / 'stage', main, now=later))

    def test_us_auto_review_requires_unique_posting_and_exact_merchant(self):
        from datetime import date
        rows = [
            dict(providerTransactionId='one', description='Known merchant', state='posted', currency='USD',
                 amount='-4.00', postedAt='2026-11-24T12:00:00Z'),
            dict(providerTransactionId='two', description='Known merchant', state='posted', currency='USD',
                 amount='-7.00', postedAt='2026-11-24T12:00:00Z'),
            dict(providerTransactionId='three', description='Known merchant', state='posted', currency='USD',
                 amount='-7.00', postedAt='2026-11-24T12:00:00Z'),
        ]
        def fingerprint(row):
            return dict(sourceId=row['providerTransactionId'], postedDate='2026-11-24',
                        amountMinor=int(float(row['amount'])*100),
                        descriptionSha256=daily.digest(row['description'].encode()))
        holds = [dict(reason='unreviewed_transaction', fingerprint=fingerprint(row)) for row in rows]
        self.assertEqual([r['sourceId'] for r in daily.auto_card_choices(
            rows, holds, ['Known merchant'], set(), date(2026,11,24))], ['one'])
        self.assertEqual(daily.auto_card_choices(
            rows, holds, ['Known merchant'], {('2026-11-23', -400)}, date(2026,11,24)), [])

    def test_all_debits_policy_takes_any_unique_debit_but_not_charges_or_credits(self):
        from datetime import date
        rows = [
            dict(providerTransactionId=key, description=text, state='posted', currency='USD',
                 amount=amount, postedAt='2026-12-21T12:00:00Z')
            for key, text, amount in [
                ('shop', 'SQ *NEW CAFE 1234', '-6.50'), ('grocer', 'EXAMPLE GROCER #88', '-41.20'),
                ('interest', 'PURCHASE INTEREST CHARGE', '-12.00'), ('fee', 'Foreign transaction fee', '-0.31'),
                ('refund', 'EXAMPLE GROCER #88', '5.00'), ('payment', 'AUTOPAY PAYMENT - THANK YOU', '300.00'),
                ('early', 'EXAMPLE SHOP', '-9.00')]
        ]
        rows[-1]['postedAt'] = '2026-12-10T12:00:00Z'
        def fingerprint(row):
            return dict(sourceId=row['providerTransactionId'], postedDate=row['postedAt'][:10],
                        amountMinor=int(round(float(row['amount']) * 100)),
                        descriptionSha256=daily.digest(row['description'].encode()))
        holds = [dict(reason='unreviewed_transaction', fingerprint=fingerprint(row)) for row in rows]
        chosen = daily.auto_card_choices(rows, holds, [], set(), date(2026, 12, 15), all_debits=True)
        self.assertEqual([r['sourceId'] for r in chosen], ['shop', 'grocer'])
        self.assertTrue(all(r['kind'] == 'purchase' and 'all-debits' in r['basis'] for r in chosen))
        # The merchant list is ignored in this mode, and the duplicate rule still applies.
        self.assertEqual([r['sourceId'] for r in daily.auto_card_choices(
            rows, holds, [], {('2026-12-19', -650)}, date(2026, 12, 15), all_debits=True)], ['grocer'])
        # A late-evening posting whose UTC timestamp falls on the next day still qualifies.
        rows[0]['postedAt'] = '2026-12-22T04:30:00Z'
        self.assertIn('shop', [r['sourceId'] for r in daily.auto_card_choices(
            rows, holds, [], set(), date(2026, 12, 15), all_debits=True)])
        rows[0]['postedAt'] = '2026-12-21T12:00:00Z'
        # Without the mode, an unlisted merchant still waits.
        self.assertEqual(daily.auto_card_choices(rows, holds, [], set(), date(2026, 12, 15)), [])

    def test_all_debits_policy_approves_purchases_and_keeps_the_rest_held(self):
        from unittest import mock
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            directory = root / 'runs' / 'run-1'
            directory.mkdir(parents=True)
            binding = root / 'binding.json'
            binding.write_text(json.dumps(dict(accountKind='credit_card', accountId='card')))
            source = root / 'simplefin.json'
            source.write_text(json.dumps(dict(recordsDir=str(root / 'records'))))
            config = dict(binding=str(binding), simplefinConfig=str(source),
                          autoCardPolicy={'from': '2026-12-15', 'allDebits': True})
            held = [dict(row=1, reason='unreviewed_transaction', fingerprint=dict(sourceId='shop')),
                    dict(row=2, reason='unreviewed_transaction', fingerprint=dict(sourceId='refund'))]
            first = dict(status='preview', issues=[], held=held, inserted=0, matched=3, reviewToken='a' * 64)
            reviewed = dict(first, held=held[1:], inserted=1, keepHoldsAllowed=True, reviewToken='b' * 64)
            choice = [dict(sourceId='shop', kind='purchase', basis='x')]
            with mock.patch.object(daily, 'read', side_effect=lambda path: json.loads(Path(path).read_text()) if Path(path).suffix == '.json' and Path(path).exists() else []), \
                    mock.patch.object(daily, 'db_at', return_value=sqlite3.connect(':memory:')), \
                    mock.patch.object(daily, 'auto_card_choices', return_value=choice) as choices, \
                    mock.patch.object(daily, 'preview', return_value=reviewed) as preview, \
                    mock.patch.object(daily, 'approve') as approve:
                daily.db_at.return_value.execute('CREATE TABLE spending_transaction (posted_date, amount_minor, account_id, currency)')
                result = daily.apply_auto_card_policy(root, config, 'active', directory, first)
            self.assertTrue(choices.call_args.kwargs['all_debits'])
            self.assertTrue(preview.call_args.args[1]['keepHeld'])
            approve.assert_called_once_with(root, 'run-1', 'b' * 64, keep_holds=True)
            self.assertEqual(result, reviewed)
            self.assertEqual(json.loads((directory / 'decisions.json').read_text())['decisions'], choice)

    def test_auto_card_policy_refuses_both_modes_at_once(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            binding = root / 'binding.json'
            binding.write_text(json.dumps(dict(accountKind='credit_card', accountId='card')))
            config = dict(binding=str(binding), simplefinConfig=str(root / 'missing.json'),
                          autoCardPolicy={'from': '2026-12-15', 'allDebits': True, 'merchants': ['Shop']})
            result = dict(status='preview', issues=[], held=[], inserted=0, matched=1, reviewToken='a' * 64)
            (root / 'runs' / 'run-1').mkdir(parents=True)
            with self.assertRaises(Exception) as caught:
                daily.apply_auto_card_policy(root, config, 'active', root / 'runs' / 'run-1', result)
            self.assertIn('invalid_auto_card_policy', str(caught.exception))

    def test_bank_policy_moves_money_in_out_of_spending_and_names_listed_transfers(self):
        rows = [
            dict(providerTransactionId=key, description=text, state='posted', currency='USD',
                 amount=amount, postedAt=day + 'T12:00:00Z')
            for key, text, amount, day in [
                ('interest', 'Interest Payment', '65.68', '2026-12-05'),
                ('card', 'To EXAMPLE CARD EPAYMENT', '-969.42', '2026-12-09'),
                ('broker', 'To Brokerage', '-3000.00', '2026-12-18'),
                ('p2p', 'Venmo', '-110.00', '2026-12-11'),
                ('early', 'Interest Payment', '1.00', '2026-11-05')]
        ]
        def fingerprint(row):
            return dict(sourceId=row['providerTransactionId'], postedDate=row['postedAt'][:10],
                        amountMinor=int(round(float(row['amount']) * 100)),
                        descriptionSha256=daily.digest(row['description'].encode()))
        holds = [dict(reason='unreviewed_transaction', fingerprint=fingerprint(row)) for row in rows]
        policy = {'from': '2026-12-01', 'moneyIn': True,
                  'descriptions': {'To EXAMPLE CARD EPAYMENT': 'card_payment', 'To Brokerage': 'own_transfer',
                                   'Interest Payment': 'purchase'}}
        chosen = {r['sourceId']: r['kind'] for r in daily.auto_bank_choices(rows, holds, policy)}
        # A listed kind that does not fit the direction leaves the row for review, as do the unknown debit and the early row.
        self.assertEqual(chosen, {'card': 'card_payment', 'broker': 'own_transfer'})
        del policy['descriptions']['Interest Payment']
        self.assertEqual(daily.auto_bank_choices(rows, holds, policy)[0]['kind'], 'other')
        self.assertEqual(daily.auto_bank_choices(rows, holds, {'from': '2026-12-01'}), [])

    def test_bank_policy_leaves_listed_deposits_for_review_and_names_tax_payments(self):
        rows = [
            dict(providerTransactionId=key, description=text, state='posted', currency='USD',
                 amount=amount, postedAt='2026-12-05T12:00:00Z')
            for key, text, amount in [
                ('pay', 'EXAMPLE EMPLOYER DES:PAYROLL ID:1', '5000.00'),
                ('expense', 'EXAMPLE EMPLOYER DES:X1234 ID:X1234', '211.48'),
                ('interest', 'Interest Payment', '1.71'),
                ('tax', 'EXAMPLE TREASURY DES:PAYMENT', '-61.00')]
        ]
        holds = [dict(reason='unreviewed_transaction', fingerprint=dict(
            sourceId=row['providerTransactionId'], postedDate='2026-12-05',
            amountMinor=int(round(float(row['amount']) * 100)), descriptionSha256=daily.digest(row['description'].encode())))
            for row in rows]
        policy = {'from': '2026-12-01', 'moneyIn': True, 'reviewMoneyIn': ['EXAMPLE EMPLOYER'],
                  'descriptions': {'EXAMPLE EMPLOYER DES:PAYROLL ID:1': 'other', 'EXAMPLE TREASURY DES:PAYMENT': 'tax'}}
        chosen = {r['sourceId']: r['kind'] for r in daily.auto_bank_choices(rows, holds, policy)}
        # The listed payroll line is decided; the employer's other deposit could repay spending, so it waits.
        self.assertEqual(chosen, {'pay': 'other', 'interest': 'other', 'tax': 'tax'})

    def test_bank_policy_approves_only_a_fully_resolved_batch(self):
        from unittest import mock
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            directory = root / 'runs' / 'run-1'
            directory.mkdir(parents=True)
            binding = root / 'binding.json'
            binding.write_text(json.dumps(dict(accountKind='checking', accountId='bank')))
            source = root / 'simplefin.json'
            source.write_text(json.dumps(dict(recordsDir=str(root / 'records'))))
            capture = root / 'records/simplefin/live/runs/run-1/normalized'
            capture.mkdir(parents=True)
            (capture / 'transactions.json').write_text('[]')
            config = dict(binding=str(binding), simplefinConfig=str(source),
                          autoBankPolicy={'from': '2026-12-01', 'moneyIn': True})
            first = dict(status='preview', issues=[], held=[dict(row=1, reason='unreviewed_transaction')],
                         inserted=0, matched=3, reviewToken='a' * 64)
            choice = [dict(sourceId='in', kind='other', basis='x')]
            for left, approved in (([], True), ([dict(row=2, reason='unreviewed_transaction')], False)):
                (directory / 'decisions.json').unlink(missing_ok=True)
                reviewed = dict(first, held=left, reviewToken='b' * 64)
                with mock.patch.object(daily, 'auto_bank_choices', return_value=choice), \
                        mock.patch.object(daily, 'preview', return_value=reviewed), \
                        mock.patch.object(daily, 'approve') as approve:
                    self.assertEqual(daily.apply_auto_bank_policy(root, config, 'active', directory, first), reviewed)
                self.assertEqual(approve.called, approved)
                if approved:
                    approve.assert_called_once_with(root, 'run-1', 'b' * 64)

    def test_fallback_is_covered_only_when_every_row_is_in_the_primary_capture(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for name in ('primary', 'fallback'):
                (root / (name + '.json')).write_text(json.dumps(dict(accountId='card')))
            records = root / 'records'
            capture = records / 'simplefin/live/runs/sf-1/normalized'
            capture.mkdir(parents=True)
            (capture / 'transactions.json').write_text(json.dumps([
                dict(providerTransactionId='a', state='posted', currency='USD', amount='-32.92', postedAt='2026-12-05T00:00:00Z'),
                dict(providerTransactionId='b', state='posted', currency='USD', amount='79.64', postedAt='2026-12-08T00:00:00Z'),
            ]))
            (root / 'simplefin.json').write_text(json.dumps(dict(recordsDir=str(records))))
            (root / 'primary-pointer.json').write_text(json.dumps(dict(runId='sf-1')))
            config = dict(binding=str(root / 'fallback.json'), autoFallbackPolicy={'primary': 'card-primary'},
                          sources={'card-primary': dict(binding=str(root / 'primary.json'), pointer=str(root / 'primary-pointer.json'),
                                                        simplefinConfig=str(root / 'simplefin.json'))})
            directory = root / 'runs' / 'fb-1'
            directory.mkdir(parents=True)
            def capture_rows(rows):
                body = json.dumps(dict(data=rows)).encode()
                (directory / 'provider.json').write_bytes(body)
                (directory / 'pointer.json').write_text(json.dumps(dict(providerSha256=daily.digest(body))))
            capture_rows([dict(settlement_date='2026-12-04', amount=-32.92), dict(settlement_date='2026-12-08', amount=79.64)])
            self.assertTrue(daily.fallback_covered(root, config, directory))
            # Two equal rows cannot both lean on one primary row, and a row outside three days is not covered.
            capture_rows([dict(settlement_date='2026-12-04', amount=-32.92), dict(settlement_date='2026-12-05', amount=-32.92)])
            self.assertFalse(daily.fallback_covered(root, config, directory))
            capture_rows([dict(settlement_date='2026-11-30', amount=-32.92)])
            self.assertFalse(daily.fallback_covered(root, config, directory))
            other = dict(config, autoFallbackPolicy={'primary': 'missing'})
            with self.assertRaises(Exception):
                daily.fallback_covered(root, other, directory)

    def test_korean_workbook_batch_is_queued_and_approved_with_its_holds_kept(self):
        from unittest import mock
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            directory = root / 'runs' / 'workbook-1'
            directory.mkdir(parents=True)
            binding = root / 'binding.json'
            binding.write_text(json.dumps(dict(accountId='kr-card')))
            result = dict(status='preview', issues=[], inserted=2, matched=11, keepHoldsAllowed=True, reviewToken='c' * 64,
                          held=[dict(workbook='banksalad', row=11, reason='unconfirmed_match')])
            (directory / 'preview.json').write_text(json.dumps(result))
            scoped = dict(kind='workbook', binding=str(binding), sourceKey='kr')
            batch = daily.review_queue_batch(root, scoped, 'kr', dict(run='workbook-1', awaitingSince='2026-12-22T00:00:00Z'))
            self.assertEqual(batch['currency'], 'KRW')
            self.assertTrue(batch['canApprove'])
            self.assertEqual(batch['rows'], [dict(row=11, workbook='banksalad', reason='unconfirmed_match', kinds=[])])
            folder = root / 'owner-review'
            folder.mkdir()
            key = daily.batch_review_key('kr', 'workbook-1', 'c' * 64)
            with mock.patch.object(daily, 'batch_review_folder', return_value=folder), \
                    mock.patch.object(daily, 'approve') as approve:
                # A row choice is refused: Korean rows have none to offer.
                (folder / ('batch-' + key + '.json')).write_text(json.dumps(dict(key=key, choices={'11': 'purchase'})))
                with self.assertRaises(Exception):
                    daily.apply_batch_review(root, scoped, 'active', directory, result)
                (folder / ('batch-' + key + '.json')).write_text(json.dumps(dict(key=key, choices={})))
                daily.apply_batch_review(root, scoped, 'active', directory, result)
            approve.assert_called_once_with(root, 'workbook-1', 'c' * 64, keep_holds=True)

    def test_owner_exclusion_is_published_and_replays_without_spending(self):
        from contextlib import closing

        baseline = json.loads(self.original)
        hold = dict(accountId='checking', source='banksalad', row=3, date='2026-11-24',
                    currency='KRW', amountMinor=-300, reason='unconfirmed_match')
        baseline['snapshot']['holds'] = [hold]
        body = daily.encode(baseline)
        self.remote.write_bytes(body)
        (self.root / 'runs/seed/snapshot.json').write_bytes(body)
        review = self.root / 'owner-review'
        review.mkdir()
        (review / '.enabled').touch()
        key = daily.owner_hold_key(hold)
        (review / (key + '.json')).write_bytes(daily.encode(dict(key=key, hold=hold,
               outcome='exclude', note='Owner reimbursed', reviewedAt='2026-11-25T00:00:00Z')))
        def publish(config, expected, candidate):
            self.assertEqual(expected, daily.digest(self.remote.read_bytes()))
            self.remote.write_bytes(candidate)
            return dict(snapshotSha256=daily.digest(candidate))
        config = {**self.config, 'publishCommand': ['receive', str(self.remote), 'url'],
                  'ownerReview': True, 'sources': {}}
        with patch.object(daily, 'publish', publish):
            self.assertEqual(daily.apply_owner_decisions(self.root, config)['excluded'], 1)
            current = self.remote.read_bytes()
            self.assertEqual(json.loads(current)['snapshot']['holds'], [])
            self.assertEqual(json.loads(current)['snapshot']['rows'], [])
            self.assertEqual(daily.apply_owner_decisions(self.root, config)['excluded'], 0)
            self.assertEqual(current, self.remote.read_bytes())
        with closing(daily.db_at(self.root / 'runs' / daily.active_run(self.root) / daily.STORAGE)) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM spending_owner_exclusion').fetchone(), (1,))

    def owner_held_card(self, amount, outcome):
        """A published card run with one held row, and the owner's saved decision about it."""
        decision = dict(amountMinor=amount, postedDate='2026-12-04', sourceId='held-row',
                        descriptionSha256=daily.digest(b'Sample store'))
        run = self.root / 'runs/card-run'
        ledger = run / daily.STORAGE
        ledger.parent.mkdir(parents=True)
        with sqlite3.connect(ledger) as db:
            db.execute('CREATE TABLE spending_transaction (id TEXT PRIMARY KEY,account_id,posted_date,currency,amount_minor,payload)')
        records = ledger.parent.parent / 'records/spending'
        records.mkdir(parents=True)
        (ledger.parent.parent / 'account-labels.json').write_bytes(b'{}')
        evidence = daily.encode(dict(manifestSha256=TOKEN, run=dict(manifest=dict(runId='card-run')), decisions=[]))
        (records / (daily.digest(evidence) + '.json')).write_bytes(evidence)
        (run / 'pointer.json').write_bytes(daily.encode(dict(runId='card-run', manifestSha256=TOKEN, connectionKey='card')))
        (run / 'preview.json').write_bytes(daily.encode(dict(held=[
            dict(row=3, reason='unreviewed_transaction', fingerprint=decision)])))
        (run / 'published.json').write_bytes(daily.encode(dict(evidenceSha256=daily.digest(evidence), parentRun='seed')))
        hold = dict(accountId='checking', source='simplefin', row=3, date='2026-12-04', currency='USD',
                    amountMinor=amount, reason='unreviewed_transaction', ingestSource='card')
        packet = json.loads(self.original)
        packet['snapshot']['holds'] = [hold]
        (run / 'snapshot.json').write_bytes(daily.encode(packet))
        (self.root / 'current.json').write_bytes(daily.encode(dict(run='card-run')))
        folder = self.root / 'owner-review'
        folder.mkdir()
        (folder / '.enabled').touch()
        key = daily.owner_hold_key(hold)
        (folder / (key + '.json')).write_bytes(daily.encode(dict(key=key, hold=hold, outcome=outcome,
                                                                note='Checked', reviewedAt='2026-12-05T00:00:00Z')))
        config = {**self.config, 'ownerReview': True, 'publishCommand': ['receiver', str(self.remote), 'url'],
                  'sources': {'card': dict(simplefinConfig='collector.json', carryDecisions=True, binding=str(self.binding))}}
        applied = []

        def preview(root, scoped, active, directory):
            result = dict(status='preview', reviewToken=TOKEN, issues=[], held=[], inserted=1, matched=0)
            (directory / 'preview.json').write_bytes(daily.encode(result))
            return result

        def apply(root, scoped, active, directory, result):
            applied.extend(daily.read(directory / 'decisions.json')['decisions'])

        with patch.object(daily, 'preview', preview), patch.object(daily, 'apply', apply):
            return daily.apply_owner_decisions(self.root, config), applied

    def published_card_capture(self, rows):
        """A card capture already published with its debits held, and the policy set after it was approved."""
        run = self.root / 'runs/card-run'
        ledger = run / daily.STORAGE
        ledger.parent.mkdir(parents=True)
        with sqlite3.connect(ledger) as db:
            db.execute('CREATE TABLE spending_transaction (id TEXT PRIMARY KEY,account_id,posted_date,currency,amount_minor,payload)')
        records = ledger.parent.parent / 'records/spending'
        records.mkdir(parents=True)
        evidence = daily.encode(dict(manifestSha256=TOKEN, run=dict(manifest=dict(runId='card-run')),
                                     decisions=[dict(sourceId='earlier', kind='purchase')]))
        (records / (daily.digest(evidence) + '.json')).write_bytes(evidence)
        (run / 'pointer.json').write_bytes(daily.encode(dict(runId='card-run', manifestSha256=TOKEN, connectionKey='card')))
        held = [dict(row=index, reason='unreviewed_transaction', fingerprint=dict(
            sourceId=row['providerTransactionId'], postedDate=row['postedAt'][:10],
            amountMinor=int(float(row['amount']) * 100), descriptionSha256=daily.digest(row['description'].encode())))
            for index, row in enumerate(rows, 1)]
        (run / 'preview.json').write_bytes(daily.encode(dict(held=held)))
        (run / 'published.json').write_bytes(daily.encode(dict(evidenceSha256=daily.digest(evidence), parentRun='seed')))
        (self.root / 'current.json').write_bytes(daily.encode(dict(run='card-run')))
        normalized = self.root / 'records/simplefin/live/runs/card-run/normalized/transactions.json'
        normalized.parent.mkdir(parents=True)
        normalized.write_bytes(daily.encode([dict(row, state='posted', currency='USD') for row in rows]))
        collector = self.root / 'collector.json'
        collector.write_bytes(daily.encode(dict(recordsDir=str(self.root / 'records'))))
        self.binding.write_bytes(daily.encode(dict(accountId='card', accountKind='credit_card')))
        return {**self.config, 'sources': {'card': dict(simplefinConfig=str(collector), carryDecisions=True,
                binding=str(self.binding), autoCardPolicy={'from': '2026-12-01', 'allDebits': True})}}, held

    def replay(self, config, inserted=None):
        previews, applied = [], []

        def preview(root, scoped, active, directory):
            decisions = daily.read(directory / 'decisions.json')['decisions']
            previews.append(decisions)
            chosen = {x['sourceId'] for x in decisions if x.get('basis', '').startswith('Posted card debit')}
            held = [x for x in daily.read(self.root / 'runs/card-run/preview.json')['held']
                    if x['fingerprint']['sourceId'] not in chosen]
            result = dict(status='preview', reviewToken=TOKEN, issues=[], held=held,
                          inserted=len(chosen) if inserted is None else inserted, matched=1)
            (directory / 'preview.json').write_bytes(daily.encode(result))
            return result

        with patch.object(daily, 'preview', preview), patch.object(daily, 'approve') as approve, \
                patch.object(daily, 'apply', lambda *args: applied.append(args[3].name)):
            return daily.replay_auto_card_policies(self.root, config), previews, applied, approve

    def test_a_policy_set_after_a_capture_was_published_posts_its_held_debits(self):
        config, held = self.published_card_capture([
            dict(providerTransactionId='shop', postedAt='2026-12-05T12:00:00Z', amount='-12.50', description='Sample cafe'),
            dict(providerTransactionId='credit', postedAt='2026-12-06T12:00:00Z', amount='4.00', description='Sample credit')])
        result, previews, applied, approve = self.replay(config)
        self.assertEqual(result['card']['status'], 'posted')
        self.assertEqual((result['card']['inserted'], result['card']['held']), (1, 1))
        self.assertEqual([x['sourceId'] for x in previews[0]], ['earlier', 'shop'])
        self.assertEqual(len(applied), 1)
        self.assertTrue(approve.call_args.kwargs['keep_holds'])
        self.assertEqual(self.replay(config)[0], {})

    def test_a_policy_replay_that_would_insert_other_rows_is_refused_once(self):
        config, held = self.published_card_capture([
            dict(providerTransactionId='shop', postedAt='2026-12-05T12:00:00Z', amount='-12.50', description='Sample cafe')])
        result, previews, applied, approve = self.replay(config, inserted=2)
        self.assertEqual(result['card']['status'], 'refused')
        self.assertEqual(applied, [])
        approve.assert_not_called()
        self.assertTrue((self.root / 'runs' / result['card']['run'] / 'rejected.json').is_file())
        self.assertEqual(self.replay(config)[0], {})

    def test_a_policy_replay_leaves_credits_and_repeats_held(self):
        config, held = self.published_card_capture([
            dict(providerTransactionId='a', postedAt='2026-12-05T12:00:00Z', amount='-8.22', description='Sample store'),
            dict(providerTransactionId='b', postedAt='2026-12-05T12:00:00Z', amount='-8.22', description='Sample store'),
            dict(providerTransactionId='credit', postedAt='2026-12-06T12:00:00Z', amount='4.00', description='Sample credit')])
        result, previews, applied, approve = self.replay(config)
        self.assertEqual((result, previews, applied), ({}, [], []))

    def test_owner_can_record_a_held_card_credit_as_a_refund(self):
        result, applied = self.owner_held_card(3190, 'refund')
        self.assertEqual((result['posted'], result['awaiting_evidence']), (1, 0))
        self.assertEqual([(row['sourceId'], row['kind']) for row in applied], [('held-row', 'refund')])

    def test_owner_can_still_record_a_held_debit_as_personal_spending(self):
        result, applied = self.owner_held_card(-3190, 'personal_expense')
        self.assertEqual(result['posted'], 1)
        self.assertEqual([row['kind'] for row in applied], ['purchase'])

    def test_a_decision_that_does_not_fit_the_direction_posts_nothing(self):
        result, applied = self.owner_held_card(3190, 'personal_expense')
        self.assertEqual((result['posted'], result['awaiting_evidence'], applied), (0, 1, []))

    def test_published_holds_name_the_merchant_and_keep_one_identity_across_captures(self):
        collector = self.root / 'collector.json'
        collector.write_bytes(daily.encode(dict(recordsDir=str(self.root / 'records'))))
        config = {'simplefinConfig': str(collector), 'sourceKey': 'card'}
        seen = []
        for run, row in (('day-one', 3), ('day-two', 8)):
            directory = self.root / 'runs' / run
            directory.mkdir()
            (directory / 'pointer.json').write_bytes(daily.encode(dict(runId=run)))
            capture = self.root / 'records/simplefin/live/runs' / run / 'normalized'
            capture.mkdir(parents=True)
            (capture / 'transactions.json').write_bytes(daily.encode([
                dict(providerTransactionId='held-row', description='Sample store')]))
            held = [dict(row=row, reason='unreviewed_transaction', fingerprint=dict(
                sourceId='held-row', postedDate='2026-12-04', amountMinor=3190,
                descriptionSha256=daily.digest(b'Sample store')))]
            described = daily.describe_holds(config, directory, held)
            base = self.root / 'runs/seed' / daily.STORAGE
            view = json.loads(daily.projection(base, base, self.original, 'checking', 0, source_key='card',
                                               reviewed_holds=described))['snapshot']
            self.assertNotIn('description', held[0])
            seen.append(next(hold for hold in view['holds'] if isinstance(hold, dict)))
        self.assertEqual([hold['description'] for hold in seen], ['Sample store', 'Sample store'])
        self.assertEqual([hold['row'] for hold in seen], [3, 8])
        self.assertEqual(seen[0]['observationKey'], seen[1]['observationKey'])

    def cli(self, config, directory, apply_token=None):
        result = {}
        if apply_token:
            self.assertEqual(apply_token, TOKEN)
            db = sqlite3.connect(directory / daily.STORAGE)
            db.execute('INSERT INTO spending_transaction VALUES (?,?,?,?,?)',
                       ('tx', ROW['accountId'], ROW['postedDate'], ROW['currency'], json.dumps(ROW)))
            db.commit()
            db.close()
            if config.get('carryDecisions'):
                data = daily.read(directory / 'decisions.json')
                pointer = daily.read(directory / 'pointer.json')
                body = daily.encode(dict(decisions=data['decisions'], manifestSha256=pointer['manifestSha256'],
                                         run=dict(manifest=dict(runId=directory.name))))
                evidence_hash = daily.digest(body)
                records = (directory / daily.STORAGE).parent.parent / 'records/spending'
                records.mkdir(exist_ok=True)
                (records / (evidence_hash + '.json')).write_bytes(body)
                result['evidenceSha256'] = evidence_hash
        return dict(status='applied' if apply_token else 'preview', reviewToken=TOKEN, held=[], issues=[],
                    inserted=1, matched=0, totals=[dict(netMinor='300')], **result)

    def publish(self, _, expected, candidate):
        return daily.receive(self.remote, expected, candidate, lambda *_: None)

    def test_workbook_intake_pins_identity_and_exact_hold_approval(self):
        issuer = self.root / 'issuer.xlsx'
        bank = self.root / 'bank.xlsx'
        issuer.write_bytes(b'issuer fixture')
        bank.write_bytes(b'bank fixture')
        self.config.update(kind='workbook', pointer=str(self.root / 'workbook-latest.json'))
        config = {'sources': {'korea': self.config}}
        first = daily.enqueue_workbook(self.root, config, 'korea', bank, issuer, '2026-10-01', '2026-11-30')
        self.assertEqual(first, daily.enqueue_workbook(self.root, config, 'korea', bank, issuer,
                                                      '2026-10-01', '2026-11-30'))
        directory = self.root / 'runs' / first['run']
        self.assertEqual((directory / 'banksalad.xlsx').read_bytes(), b'bank fixture')
        reviewed = dict(status='preview', reviewToken=TOKEN, issues=[],
                        held=[{'workbook': 'banksalad', 'row': 5}], inserted=0, matched=0, evidenceLinked=2, keepHoldsAllowed=True)
        (directory / 'preview.json').write_bytes(daily.encode(reviewed))
        with self.assertRaisesRegex(ValueError, 'unresolved_review'):
            daily.approve(self.root, first['run'], TOKEN)
        daily.approve(self.root, first['run'], TOKEN, keep_holds=True)
        self.assertTrue(daily.accepted(directory, reviewed))
        self.assertFalse(daily.accepted(directory, {**reviewed, 'held': []}))
        bank.write_bytes(b'overlapping bank fixture')
        with self.assertRaisesRegex(ValueError, 'workbook_review_pending'):
            daily.enqueue_workbook(self.root, config, 'korea', bank, issuer, '2026-11-01', '2026-12-31')
        (directory / 'published.json').write_bytes(b'{}')
        second = daily.enqueue_workbook(self.root, config, 'korea', bank, issuer, '2026-11-01', '2026-12-31')
        self.assertNotEqual(first, second)
        self.assertEqual((directory / 'banksalad.xlsx').read_bytes(), b'bank fixture')

    def test_workbook_rejection_preserves_unapplied_inputs_and_allows_a_new_upload(self):
        issuer = self.root / 'issuer.xlsx'
        bank = self.root / 'bank.xlsx'
        issuer.write_bytes(b'issuer fixture')
        bank.write_bytes(b'malformed input')
        cfg = {'sources': {'korea': {**self.config, 'kind': 'workbook',
                                    'pointer': str(self.root / 'workbook-latest.json')}}}
        before = daily.enqueue_workbook(self.root, cfg, 'korea', bank, issuer, '2026-10-01', '2026-11-30')
        self.assertEqual(daily.reject_workbook(self.root, cfg, 'korea', before['run'])['status'], 'rejected')
        self.assertEqual(daily.tick(self.root, cfg)['sources']['korea']['status'], 'awaiting_source')
        bank.write_bytes(b'corrected input')
        after = daily.enqueue_workbook(self.root, cfg, 'korea', bank, issuer, '2026-10-01', '2026-11-30')
        self.assertNotEqual(before['run'], after['run'])
        self.assertEqual((self.root / 'runs' / before['run'] / 'banksalad.xlsx').read_bytes(), b'malformed input')

    def test_workbook_tick_publishes_an_accepted_hold_without_repeating_a_purchase(self):
        issuer = self.root / 'issuer.xlsx'
        bank = self.root / 'bank.xlsx'
        issuer.write_bytes(b'issuer fixture')
        bank.write_bytes(b'bank fixture')
        cfg = {'sources': {'korea': {**self.config, 'kind': 'workbook',
                                    'pointer': str(self.root / 'workbook-latest.json')}}}
        queued = daily.enqueue_workbook(self.root, cfg, 'korea', bank, issuer, '2026-10-01', '2026-11-30')
        def cli(config, directory, apply_token=None):
            return dict(status='applied' if apply_token else 'preview', reviewToken=TOKEN, issues=[],
                        held=[{'workbook': 'banksalad', 'row': 5, 'reason': 'ambiguous_match'}],
                        inserted=0, matched=1, evidenceLinked=1, totals=[])
        with patch.object(daily, 'cli', cli), patch.object(daily, 'publish', self.publish):
            self.assertEqual(daily.tick(self.root, cfg)['sources']['korea']['held'], 1)
            self.assertEqual(self.remote.read_bytes(), self.original)
            daily.approve(self.root, queued['run'], TOKEN, keep_holds=True)
            self.assertEqual(daily.tick(self.root, cfg)['sources']['korea']['status'], 'published')
            published = self.remote.read_bytes()
            snap = json.loads(published)['snapshot']
            self.assertEqual(snap['rows'], [])
            self.assertEqual(snap['holds'][1]['source'], 'banksalad')
            self.assertEqual(snap['holds'][1]['row'], 5)
            self.assertEqual(daily.tick(self.root, cfg)['sources']['korea']['status'], 'already_published')
            self.assertEqual(self.remote.read_bytes(), published)
            second = daily.enqueue_workbook(self.root, cfg, 'korea', bank, issuer, '2026-12-01', '2026-12-31')
            def clean(config, directory, apply_token=None):
                return {**cli(config, directory, apply_token), 'held': []}
            with patch.object(daily, 'cli', clean):
                daily.tick(self.root, cfg)
                daily.approve(self.root, second['run'], TOKEN)
                self.assertEqual(daily.tick(self.root, cfg)['sources']['korea']['status'], 'published')
                self.assertEqual(self.remote.read_bytes(), published)

    def test_bank_evidence_runner_keeps_existing_rows_and_only_adds_reviewed_fees(self):
        import os
        import subprocess
        import sys

        python = os.environ.get('STOCK_PYTHON_BIN', sys.executable)
        fixture = """
from openpyxl import Workbook
from datetime import datetime
import sys
b=Workbook()
s=b.active
s.title='가계부 내역'
s.append(['날짜','시간','타입','대분류','소분류','내용','금액','화폐','결제수단','메모'])
for day, text, value in [(1, 'Confirmed shop', -500), (2, '당발송금수수료(Ref No: REF123)', -1000),
                         (3, 'Unverified purchase', -700)]:
    s.append([datetime(2026,11,day), None, '지출', None, None, text, value, 'KRW', 'fixture', None])
b.save(sys.argv[1])
"""
        bank = self.root / 'bank.xlsx'
        issuer = self.root / 'issuer.xls'
        issuer.write_bytes(b'reviewed issuer fixture')
        subprocess.run([python, '-c', fixture, str(bank)], check=True)
        self.binding.write_bytes(daily.encode(dict(accountId='checking', bankSaladPaymentMethod='fixture',
                                                   product='bank', matchExact=True, showUnmatched=True)))
        cfg = dict(sources={'korea': {**self.config, 'kind': 'banksalad-evidence',
                                    'pointer': str(self.root / 'workbook-latest.json')}},
                   checkout=str(Path(__file__).parents[1].resolve()), workbookPython=python)
        event = {**ROW, 'currency':'KRW', 'amountMinor':-500, 'postedDate':'2026-11-01',
                 'activityDate':'2026-11-01', 'description':'Confirmed shop'}
        seed = self.root / 'runs/seed'
        with sqlite3.connect(seed / daily.STORAGE) as db:
            db.execute('DROP TABLE spending_transaction')
            db.execute('CREATE TABLE spending_transaction (id PRIMARY KEY,source,account_id,posted_date,currency,amount_minor,source_id,payload)')
            db.execute('CREATE TABLE spending_batch (id TEXT PRIMARY KEY,source,period_start,period_end,record_sha256,record_path,adapter,row_count,applied_at)')
            db.execute('CREATE TABLE spending_observation (batch_id,row_number,transaction_id)')
            db.execute('INSERT INTO spending_transaction VALUES (?,?,?,?,?,?,?,?)',
                       ('known', 'fixture', 'checking', '2026-11-01', 'KRW', -500, None, json.dumps(event)))
        packet = json.loads(self.original)
        packet['snapshot']['rows'] = [{'id':'known', **event}]
        before = daily.encode(packet)
        (seed / 'snapshot.json').write_bytes(before)
        self.remote.write_bytes(before)
        q = daily.enqueue_workbook(self.root, cfg, 'korea', bank, issuer, '2026-11-01', '2026-11-30')
        run = self.root / 'runs' / q['run']
        pointer = daily.read(run / 'pointer.json')
        (run / 'decisions.json').write_bytes(daily.encode(dict(
            bankSaladSha256=pointer['bankSaladSha256'], issuerSha256=pointer['issuerSha256'],
            issuerFees=[dict(row=3,date='2026-11-02',amountMinor=-1000,reference='REF123')])))
        with patch.object(daily, 'publish', self.publish):
            preview = daily.tick(self.root, cfg)['sources']['korea']
            self.assertEqual((preview['inserted'], preview['matched'], preview['held']), (1, 1, 1))
            self.assertNotIn('resolvedKeys', daily.read(run / 'preview.json'))
            daily.approve(self.root, q['run'], daily.read(run / 'preview.json')['reviewToken'], keep_holds=True)
            self.assertEqual(daily.tick(self.root, cfg)['sources']['korea']['status'], 'published')
            after = self.remote.read_bytes()
            snapshot = json.loads(after)['snapshot']
            self.assertEqual(len(snapshot['rows']), 2)
            self.assertEqual(sum(x['amountMinor'] for x in snapshot['rows']), -1500)
            self.assertEqual(daily.tick(self.root, cfg)['sources']['korea']['status'], 'already_published')
            self.assertEqual(self.remote.read_bytes(), after)

            with sqlite3.connect(run / daily.STORAGE) as db:
                self.assertEqual(db.execute('SELECT count(*) FROM spending_batch').fetchone(), (1,))
                self.assertEqual(db.execute('SELECT count(*) FROM spending_observation').fetchone(), (2,))
            second = daily.enqueue_workbook(self.root, cfg, 'korea', bank, issuer, '2026-11-01', '2026-11-29')
            second_dir = self.root / 'runs' / second['run']
            (second_dir / 'decisions.json').write_bytes((run / 'decisions.json').read_bytes())
            replay = daily.tick(self.root, cfg)['sources']['korea']
            self.assertEqual((replay['inserted'], replay['matched']), (0, 2))

            old_binding = daily.read(self.binding)
            old_binding['accountId'] = 'unknown-account'
            self.binding.write_bytes(daily.encode(old_binding))
            state = daily.read(second_dir / 'pointer.json')
            state['bindingSha256'] = daily.digest(self.binding.read_bytes())
            (second_dir / 'pointer.json').write_bytes(daily.encode(state))
            cmd = [python, str(Path(cfg['checkout']) / 'scripts/banksalad-evidence.py'),
                   str(second_dir / daily.STORAGE), str(second_dir), str(self.binding)]
            refused = subprocess.run(cmd, capture_output=True, text=True)
            self.assertNotEqual(refused.returncode, 0)
            self.assertIn('unknown_account', refused.stderr)

    def banksalad_spending_setup(self, rows, spending):
        import os
        import subprocess
        import sys

        python = os.environ.get('STOCK_PYTHON_BIN', sys.executable)
        fixture = """
from openpyxl import Workbook
from datetime import datetime
import json, sys
b=Workbook()
s=b.active
s.title='가계부 내역'
s.append(['날짜','시간','타입','대분류','소분류','내용','금액','화폐','결제수단','메모'])
for day, kind, category, text, value, unit, label in json.loads(sys.argv[2]):
    s.append([datetime.fromisoformat(day), None, kind, category, '미분류', text, value, unit, label, None])
b.save(sys.argv[1])
"""
        self.python = python
        self.banksalad_fixture = fixture
        self.binding.write_bytes(daily.encode(dict(accountId='checking', bankSaladPaymentMethod='fixture',
                                                   product='bank', matchExact=False, showUnmatched=False)))
        cfg = dict(sources={'korea': {**self.config, 'kind': 'banksalad-evidence', 'banksaladSpending': spending,
                                      'pointer': str(self.root / 'workbook-latest.json')}},
                   checkout=str(Path(__file__).parents[1].resolve()), workbookPython=python)
        # The account's latest ledger row is a one-time import on 2026-10-05.
        event = {**ROW, 'currency': 'KRW', 'amountMinor': -900, 'postedDate': '2026-10-05',
                 'activityDate': '2026-10-05', 'description': 'Imported once', 'sourceId': None}
        seed = self.root / 'runs/seed'
        with sqlite3.connect(seed / daily.STORAGE) as db:
            db.execute('DROP TABLE spending_transaction')
            db.execute('CREATE TABLE spending_transaction (id PRIMARY KEY,source,account_id,posted_date,currency,amount_minor,source_id,payload)')
            db.execute('CREATE TABLE spending_batch (id TEXT PRIMARY KEY,source,period_start,period_end,record_sha256,record_path,adapter,row_count,applied_at)')
            db.execute('CREATE TABLE spending_observation (batch_id,row_number,transaction_id)')
            db.execute('INSERT INTO spending_transaction VALUES (?,?,?,?,?,?,?,?)',
                       ('known', 'reviewed-fixture', 'checking', '2026-10-05', 'KRW', -900, None, json.dumps(event)))
        packet = json.loads(self.original)
        packet['snapshot']['rows'] = [{'id': 'known', **{k: v for k, v in event.items() if k != 'sourceId'}}]
        (seed / 'snapshot.json').write_bytes(daily.encode(packet))
        self.remote.write_bytes(daily.encode(packet))
        self.drop_banksalad_export(rows)
        return cfg

    def drop_banksalad_export(self, rows):
        """Archive a BankSalad export the way the inbox scan does: original and index marker by checksum."""
        import subprocess

        made = self.root / 'made.xlsx'
        subprocess.run([self.python, '-c', self.banksalad_fixture, str(made), json.dumps(rows)], check=True)
        body = made.read_bytes()
        checksum = daily.digest(body)
        stage = self.root / 'intake'
        (stage / 'originals').mkdir(parents=True, exist_ok=True)
        (stage / 'index').mkdir(parents=True, exist_ok=True)
        (stage / 'originals' / (checksum + '.xlsx')).write_bytes(body)
        days = [row[0] for row in rows]
        (stage / 'index' / (checksum + '.json')).write_bytes(daily.encode(dict(
            suffix='.xlsx', status='archived', kind='banksalad', start=min(days), end=max(days))))
        return checksum

    def test_banksalad_spending_inserts_classified_rows_after_the_ledger_end_and_waits_for_review(self):
        rows = [
            ('2026-10-03', '지출', '식비', 'Early lunch', -1200, 'KRW', 'fixture'),       # on or before the ledger end
            ('2026-10-07', '지출', '카페', 'Sample Cafe', -4500, 'KRW', 'fixture'),       # purchase
            ('2026-10-08', '지출', '카페', 'Sample Cafe', 4500, 'KRW', 'fixture'),        # cancellation of it
            ('2026-10-09', '이체', '내계좌이체', 'Own savings', -100000, 'KRW', 'fixture'),  # own transfer
            ('2026-10-10', '이체', '카드대금', 'Card bill', -50000, 'KRW', 'fixture'),     # card payment
            ('2026-10-11', '이체', '이체', 'Someone', -30000, 'KRW', 'fixture'),          # unclear: held
            ('2026-10-12', '수입', '금융수입', 'Interest', 10, 'KRW', 'fixture'),         # not spending
            ('2026-10-13', '지출', '쇼핑', 'Abroad shop', -2000, 'USD', 'fixture'),       # held
            ('2026-10-14', '지출', '카페', 'Other Cafe', 700, 'KRW', 'fixture'),          # cancellation, no purchase: held
            ('2026-10-15', '지출', '식비', 'Another account', -800, 'KRW', 'other-label'),  # not this account
        ]
        cfg = self.banksalad_spending_setup(rows, {'from': '2026-10-01'})
        queued = daily.tick_banksalad_spending(self.root, cfg)['korea']
        self.assertEqual(queued['status'], 'queued')
        run = self.root / 'runs' / queued['run']
        pointer = daily.read(run / 'pointer.json')
        self.assertEqual((pointer['issuerFile'], pointer['spendingFrom']), (None, '2026-10-01'))
        self.assertNotIn('issuerSha256', pointer)
        # The same export is not queued twice.
        self.assertEqual(daily.tick_banksalad_spending(self.root, cfg)['korea']['run'], queued['run'])
        with patch.object(daily, 'publish', self.publish):
            first = daily.tick(self.root, cfg)['sources']['korea']
            # No approval rule: the batch waits for a person.
            self.assertEqual((first['status'], first['inserted'], first['held']), ('awaiting_review', 4, 4))
            preview = daily.read(run / 'preview.json')
            self.assertEqual({(item['row'], item['reason']) for item in preview['held']}, {
                (2, 'on_or_before_ledger_end'), (7, 'unclassified_transfer'), (9, 'unsupported_currency'),
                (10, 'unlinked_cancellation')})
            self.assertEqual([row['kind'] for row in preview['reviewRows']],
                             ['purchase', 'refund', 'own_transfer', 'card_payment'])
            daily.approve(self.root, queued['run'], preview['reviewToken'], keep_holds=True)
            self.assertEqual(daily.tick(self.root, cfg)['sources']['korea']['status'], 'published')
        with sqlite3.connect(run / daily.STORAGE) as db:
            payloads = [json.loads(p) for p, in db.execute(
                "SELECT payload FROM spending_transaction WHERE source='offline-banksalad-spending' ORDER BY posted_date")]
        self.assertEqual(len(payloads), 4)
        purchase, refund = payloads[0], payloads[1]
        self.assertEqual(refund['relatedSourceId'], purchase['sourceId'])
        snapshot = json.loads(self.remote.read_bytes())['snapshot']
        self.assertEqual(len(snapshot['rows']), 5)

        # The next export overlaps the first: rows already in the ledger are linked, not inserted again.
        self.drop_banksalad_export(rows[1:5] + [('2026-10-20', '지출', '식비', 'Later lunch', -3000, 'KRW', 'fixture')])
        again = daily.tick_banksalad_spending(self.root, cfg)['korea']
        self.assertNotEqual(again['run'], queued['run'])
        with patch.object(daily, 'publish', self.publish):
            second = daily.tick(self.root, cfg)['sources']['korea']
        self.assertEqual((second['status'], second['inserted'], second['matched']), ('awaiting_review', 1, 4))

    def publish_export(self, cfg, rows, review=None):
        """Queue `rows` as the only export in the inbox and publish it when it adds or links anything."""
        shutil.rmtree(self.root / 'intake')
        self.drop_banksalad_export(rows)
        queued = daily.tick_banksalad_spending(self.root, cfg)['korea']
        run = self.root / 'runs' / queued['run']
        if review:
            checksum = daily.read(run / 'pointer.json')['bankSaladSha256']
            (run / 'decisions.json').write_bytes(daily.encode(dict(review, bankSaladSha256=checksum)))
        with patch.object(daily, 'publish', self.publish):
            status = daily.tick(self.root, cfg)['sources']['korea']['status']
            preview = daily.read(run / 'preview.json')
            if status == 'awaiting_review' and (preview['inserted'] or preview['matched']):
                daily.approve(self.root, queued['run'], preview['reviewToken'], keep_holds=bool(preview['held']))
                self.assertEqual(daily.tick(self.root, cfg)['sources']['korea']['status'], 'published')
        return queued['run'], preview

    def banksalad_ledger_rows(self, run):
        """The BankSalad spending payloads in a run's ledger, keyed by day, description and amount."""
        with sqlite3.connect(self.root / 'runs' / run / daily.STORAGE) as db:
            payloads = [json.loads(p) for p, in db.execute(
                "SELECT payload FROM spending_transaction WHERE source='offline-banksalad-spending'")]
        return {(row['postedDate'], row['description'], row['amountMinor']): row for row in payloads}

    def test_a_later_export_adds_rows_dated_before_the_last_inserted_row(self):
        first = [('2026-10-07', '지출', '카페', 'Cafe A', -4500, 'KRW', 'fixture'),
                 ('2026-10-10', '지출', '카페', 'Cafe B', -900, 'KRW', 'fixture')]
        cfg = self.banksalad_spending_setup(first, {'from': '2026-10-06'})
        self.publish_export(cfg, first)
        later = first + [('2026-10-10', '지출', '카페', 'Cafe B', -900, 'KRW', 'fixture'),
                         ('2026-10-10', '지출', '카페', 'Cafe C', -700, 'KRW', 'fixture'),
                         ('2026-10-08', '지출', '카페', 'Cafe A', 4500, 'KRW', 'fixture')]
        run, preview = self.publish_export(cfg, later)
        self.assertEqual((preview['inserted'], preview['matched'], preview['held']), (3, 2, []))
        rows = self.banksalad_ledger_rows(run)
        self.assertEqual(rows['2026-10-08', 'Cafe A', 4500]['relatedSourceId'],
                         rows['2026-10-07', 'Cafe A', -4500]['sourceId'])

    def test_rows_up_to_the_one_time_import_stay_held(self):
        rows = [('2026-10-05', '지출', '카페', 'Cafe A', -4500, 'KRW', 'fixture'),
                ('2026-10-06', '지출', '카페', 'Cafe B', -900, 'KRW', 'fixture')]
        cfg = self.banksalad_spending_setup(rows, {'from': '2026-10-01'})
        _, preview = self.publish_export(cfg, rows)
        self.assertEqual([(item['row'], item['reason']) for item in preview['held']],
                         [(2, 'on_or_before_ledger_end')])
        self.assertEqual(preview['inserted'], 1)

    def test_a_renamed_merchant_is_held_not_inserted_twice(self):
        old = ('2026-10-07', '지출', '카페', 'Old Name', -4500, 'KRW', 'fixture')
        new = ('2026-10-07', '지출', '카페', 'New Name', -4500, 'KRW', 'fixture')
        cfg = self.banksalad_spending_setup([old], {'from': '2026-10-06'})
        self.publish_export(cfg, [old])
        run, preview = self.publish_export(cfg, [new])
        self.assertEqual(preview['inserted'], 0)
        self.assertEqual([item['reason'] for item in preview['held']], ['possible_changed_row'])
        daily.reject_workbook(self.root, cfg, 'korea', run)
        # With the old row still in the export, the other one is a second purchase.
        run, preview = self.publish_export(cfg, [old, new])
        self.assertEqual((preview['inserted'], preview['matched'], preview['held']), (1, 1, []))
        self.assertIn(('2026-10-07', 'New Name', -4500), self.banksalad_ledger_rows(run))

    def test_a_cancellation_listed_above_its_purchase_is_linked(self):
        rows = [('2026-10-08', '지출', '카페', 'Cafe A', 4500, 'KRW', 'fixture'),
                ('2026-10-07', '지출', '카페', 'Cafe A', -4500, 'KRW', 'fixture')]
        cfg = self.banksalad_spending_setup(rows, {'from': '2026-10-06'})
        run, preview = self.publish_export(cfg, rows)
        self.assertEqual((preview['inserted'], preview['held']), (2, []))
        ledger = self.banksalad_ledger_rows(run)
        self.assertEqual(ledger['2026-10-08', 'Cafe A', 4500]['relatedSourceId'],
                         ledger['2026-10-07', 'Cafe A', -4500]['sourceId'])

    def test_a_changed_cancellation_is_held_and_leaves_its_purchase_for_another(self):
        purchases = [('2026-10-07', '지출', '카페', 'Cafe A', -4500, 'KRW', 'fixture'),
                     ('2026-10-07', '지출', '카페', 'Cafe B', -4500, 'KRW', 'fixture')]
        first = purchases + [('2026-10-08', '지출', '카페', 'Cafe A', 4500, 'KRW', 'fixture')]
        cfg = self.banksalad_spending_setup(first, {'from': '2026-10-06'})
        self.publish_export(cfg, first)
        later = purchases + [('2026-10-08', '지출', '카페', 'Cafe B', 4500, 'KRW', 'fixture'),
                             ('2026-10-09', '지출', '카페', 'Cafe B', 4500, 'KRW', 'fixture')]
        run, preview = self.publish_export(cfg, later)
        self.assertEqual([(item['row'], item['reason']) for item in preview['held']],
                         [(4, 'possible_changed_row')])
        ledger = self.banksalad_ledger_rows(run)
        self.assertEqual(ledger['2026-10-09', 'Cafe B', 4500]['relatedSourceId'],
                         ledger['2026-10-07', 'Cafe B', -4500]['sourceId'])

    FEE = ('2026-10-07', '지출', '금융', '당발송금수수료(Ref No: AB12)', -500, 'KRW', 'fixture')

    def publish_reviewed_fee(self):
        """Publish FEE through a review. Returns the config and the run."""
        cfg = self.banksalad_spending_setup([self.FEE], {'from': '2026-10-06'})
        review = dict(links=[], issuerFees=[dict(row=2, date='2026-10-07', amountMinor=-500, reference='AB12')])
        run, preview = self.publish_export(cfg, [self.FEE], review)
        self.assertEqual((preview['inserted'], preview['held']), (1, []))
        return cfg, run

    def ledger_total(self, run):
        with sqlite3.connect(self.root / 'runs' / run / daily.STORAGE) as db:
            return db.execute('SELECT count(*), sum(amount_minor) FROM spending_transaction').fetchone()

    def test_a_posted_issuer_fee_is_linked_by_a_later_export_without_its_review(self):
        cfg, first = self.publish_reviewed_fee()
        before = self.ledger_total(first)
        anchor = ('2026-10-08', '수입', '금융수입', 'Interest', 10, 'KRW', 'fixture')
        run, preview = self.publish_export(cfg, [self.FEE, anchor])
        self.assertNotEqual(run, first)
        self.assertEqual((preview['inserted'], preview['matched'], preview['held']), (0, 1, []))
        self.assertEqual(self.ledger_total(run), before)

    def assert_later_fee_row_is_held(self, row, reason):
        cfg, _ = self.publish_reviewed_fee()
        _, preview = self.publish_export(cfg, [self.ANCHOR, row])
        self.assertEqual((preview['inserted'], preview['matched']), (0, 0))
        self.assertEqual([(item['row'], item['reason']) for item in preview['held']], [(3, reason)])

    def test_a_posted_fee_on_another_day_is_held(self):
        self.assert_later_fee_row_is_held(('2026-10-08', *self.FEE[1:]), 'possible_changed_row')

    def test_a_posted_fee_with_another_amount_is_held(self):
        self.assert_later_fee_row_is_held((*self.FEE[:4], -600, *self.FEE[5:]), 'possible_changed_row')

    def test_a_reversed_fee_is_not_taken_for_the_fee(self):
        reversed_fee = (*self.FEE[:4], 500, *self.FEE[5:])
        self.assert_later_fee_row_is_held(reversed_fee, 'unlinked_cancellation')

    def second_export(self, first, second):
        """The preview of `second` after `first` was published."""
        cfg = self.banksalad_spending_setup(first, {'from': '2026-10-06'})
        self.publish_export(cfg, first)
        return self.publish_export(cfg, second)[1]

    def assert_held_as_changed(self, preview):
        self.assertEqual(preview['inserted'], 0)
        self.assertEqual([item['reason'] for item in preview['held']], ['possible_changed_row'])

    # Skipped income rows: they only set the export's first day.
    ANCHOR = ('2026-10-06', '수입', '금융수입', 'Interest', 10, 'KRW', 'fixture')
    CAFE = ('2026-10-07', '지출', '카페', 'Cafe A', -4500, 'KRW', 'fixture')

    def test_a_purchase_whose_date_moved_is_held(self):
        moved = ('2026-10-08', *self.CAFE[1:])
        self.assert_held_as_changed(self.second_export([self.ANCHOR, self.CAFE], [self.ANCHOR, moved]))

    def test_a_purchase_whose_amount_changed_on_the_same_day_is_held(self):
        changed = (*self.CAFE[:4], -4600, *self.CAFE[5:])
        self.assert_held_as_changed(self.second_export([self.ANCHOR, self.CAFE], [self.ANCHOR, changed]))

    def test_the_same_merchant_and_amount_four_days_from_a_missing_row_is_inserted(self):
        later = ('2026-10-11', *self.CAFE[1:])
        preview = self.second_export([self.ANCHOR, self.CAFE], [self.ANCHOR, later])
        self.assertEqual((preview['inserted'], preview['held']), (1, []))

    def test_a_repeat_purchase_is_inserted_when_nothing_is_missing(self):
        repeat = ('2026-10-08', *self.CAFE[1:])
        preview = self.second_export([self.CAFE], [self.CAFE, repeat])
        self.assertEqual((preview['inserted'], preview['matched'], preview['held']), (1, 1, []))

    def test_a_ledger_row_just_before_the_export_window_may_be_the_original(self):
        self.assert_held_as_changed(self.second_export([self.CAFE], [('2026-10-10', *self.CAFE[1:])]))

    def test_a_ledger_row_four_days_before_the_export_window_is_not_missing(self):
        preview = self.second_export([self.CAFE], [('2026-10-11', *self.CAFE[1:])])
        self.assertEqual((preview['inserted'], preview['held']), (1, []))

    def test_other_rows_just_after_a_ledger_row_before_the_window_are_inserted(self):
        # Only the same merchant and amount make a row outside the window a possible original.
        preview = self.second_export([self.CAFE], [('2026-10-08', *self.CAFE[1:4], -4600, *self.CAFE[5:]),
                                                   ('2026-10-08', *self.CAFE[1:3], 'Cafe B', *self.CAFE[4:])])
        self.assertEqual((preview['inserted'], preview['held']), (2, []))

    def test_a_row_moved_across_a_month_boundary_is_not_offered_by_the_next_months_export(self):
        original, moved = ('2026-10-31', *self.CAFE[1:]), ('2026-11-01', *self.CAFE[1:])
        cfg = self.banksalad_spending_setup([original], {'from': '2026-10-06'})
        self.publish_export(cfg, [self.ANCHOR, original])
        run, preview = self.publish_export(cfg, [self.ANCHOR, moved, ('2026-11-08', *self.LATER[1:])])
        self.assertEqual([(item['row'], item['reason']) for item in preview['held']], [(3, 'possible_changed_row')])
        run, preview = self.publish_export(cfg, [moved, ('2026-12-02', *self.LATER[1:])])
        self.assertEqual([(item['row'], item['reason']) for item in preview['held']], [(2, 'possible_changed_row')])
        self.assertEqual(sorted(self.banksalad_ledger_rows(run)), [
            ('2026-10-31', 'Cafe A', -4500), ('2026-11-08', 'Cafe B', -900), ('2026-12-02', 'Cafe B', -900)])

    TRANSFER = ('2026-10-07', '이체', '이체', 'Someone', -30000, 'KRW', 'fixture')

    def published_holds(self):
        holds = json.loads(self.remote.read_bytes())['snapshot']['holds']
        return [hold for hold in holds if isinstance(hold, dict)]

    def test_a_held_row_is_listed_once_across_exports(self):
        first = [self.TRANSFER, self.CAFE]
        cfg = self.banksalad_spending_setup(first, {'from': '2026-10-06'})
        self.publish_export(cfg, first)
        later = [self.CAFE, self.ANCHOR, ('2026-10-08', '지출', '카페', 'Cafe B', -900, 'KRW', 'fixture'),
                 self.TRANSFER]
        _, preview = self.publish_export(cfg, later)
        self.assertEqual([(item['row'], item['reason']) for item in preview['held']],
                         [(5, 'unclassified_transfer')])
        holds = [hold for hold in self.published_holds() if hold['amountMinor'] == -30000]
        self.assertEqual(len(holds), 1)
        self.assertEqual((holds[0]['description'], holds[0]['observationKey']),
                         ('Someone', preview['held'][0]['observationKey']))
        self.assertNotIn(holds[0]['observationKey'], preview['resolvedKeys'])
        # Every other row has been decided, including the skipped income.
        self.assertEqual(len(preview['resolvedKeys']), 3)

    def test_a_hold_leaves_when_its_row_is_accepted(self):
        refund = ('2026-10-09', '지출', '카페', 'Cafe A', 4500, 'KRW', 'fixture')
        other = ('2026-10-09', '지출', '카페', 'Cafe B', -900, 'KRW', 'fixture')
        cfg = self.banksalad_spending_setup([refund, other], {'from': '2026-10-06'})
        _, preview = self.publish_export(cfg, [refund, other])
        self.assertEqual([item['reason'] for item in preview['held']], ['unlinked_cancellation'])
        self.assertEqual([hold['amountMinor'] for hold in self.published_holds() if hold.get('observationKey')], [4500])
        run, preview = self.publish_export(cfg, [self.CAFE, refund, other])
        self.assertEqual(preview['held'], [])
        self.assertIn(('2026-10-09', 'Cafe A', 4500), self.banksalad_ledger_rows(run))
        self.assertEqual([hold for hold in self.published_holds() if hold.get('amountMinor') == 4500], [])

    def test_holds_without_an_identity_are_replaced_by_the_next_export(self):
        rows = [self.ANCHOR, self.CAFE]
        cfg = self.banksalad_spending_setup(rows, {'from': '2026-10-06'})
        old = dict(accountId='checking', source='banksalad', row=9, reason='unclassified_transfer',
                   date='2026-10-07', amountMinor=-100, currency='KRW', ingestSource='korea:workbook-old')
        kept = [dict(old, amountMinor=-200, date='2026-10-05'),
                dict(old, amountMinor=-300, ingestSource='other:x'),
                dict(old, amountMinor=-400, observationKey='f' * 64)]
        packet = json.loads(self.remote.read_bytes())
        packet['snapshot']['holds'] += [old, *kept]
        for path in (self.root / 'runs/seed/snapshot.json', self.remote):
            path.write_bytes(daily.encode(packet))
        self.publish_export(cfg, rows)
        holds = self.published_holds()
        self.assertNotIn(old, holds)
        for hold in kept:
            self.assertIn(hold, holds)

    def enable_owner_review(self, cfg):
        """Turn on the Data Ops decision folder for `cfg` and return it."""
        cfg.update(ownerReview=True, publishCommand=['receiver', str(self.remote), 'url'])
        folder = self.root / 'owner-review'
        folder.mkdir()
        (folder / '.enabled').touch()
        return folder

    def exclude_by_owner_key(self, row, reason):
        """Seed an exclusion of `row` on row 2, stored the way it was before holds had an identity."""
        legacy = dict(accountId='checking', source='banksalad', row=2, date=row[0], currency='KRW',
                      amountMinor=row[4], reason=reason)
        choice = dict(key=daily.owner_hold_key(legacy), hold=legacy, outcome='exclude', note='Not spending')
        with sqlite3.connect(self.root / 'runs/seed' / daily.STORAGE) as db:
            db.execute('CREATE TABLE spending_owner_exclusion (identity TEXT NOT NULL, account_id TEXT NOT NULL, '
                       'decision TEXT NOT NULL, PRIMARY KEY(identity, account_id))')
            db.execute('INSERT INTO spending_owner_exclusion VALUES (?,?,?)',
                       (choice['key'], 'checking', json.dumps(choice)))

    def exclude_hold(self, cfg, hold):
        """Exclude a published hold the way the Data Ops page does."""
        key = daily.owner_hold_key(hold)
        (self.root / 'owner-review' / (key + '.json')).write_bytes(daily.encode(dict(
            key=key, hold=hold, outcome='exclude', note='Not spending', reviewedAt='2026-11-25T00:00:00Z')))
        self.tick_korea(cfg)
        self.assertNotIn(hold, self.published_holds())

    def test_an_exclusion_made_before_holds_had_an_identity_still_applies(self):
        rows = [self.TRANSFER, self.CAFE]
        cfg = self.banksalad_spending_setup(rows, {'from': '2026-10-06'})
        self.enable_owner_review(cfg)
        self.exclude_by_owner_key(self.TRANSFER, 'unclassified_transfer')
        _, preview = self.publish_export(cfg, rows)
        self.assertTrue(preview['held'][0]['observationKey'])
        self.assertEqual([hold for hold in self.published_holds() if hold['amountMinor'] == -30000], [])

    def test_identical_held_rows_keep_separate_owner_keys_across_exports(self):
        first = [self.ANCHOR, self.TRANSFER, self.CAFE]
        cfg = self.banksalad_spending_setup(first, {'from': '2026-10-06'})
        self.publish_export(cfg, first)
        self.publish_export(cfg, [self.TRANSFER, self.TRANSFER, self.CAFE])
        holds = [hold for hold in self.published_holds() if hold['amountMinor'] == -30000]
        self.assertEqual(sorted(hold['row'] for hold in holds), [2, 3])
        self.assertEqual(len({daily.owner_hold_key(hold) for hold in holds}), 2)

    def test_a_row_held_again_shows_its_new_reason_and_row(self):
        first = [self.ANCHOR, self.TRANSFER, self.CAFE]
        cfg = self.banksalad_spending_setup(first, {'from': '2026-10-06'})
        self.publish_export(cfg, first)
        abroad = (*self.TRANSFER[:5], 'USD', self.TRANSFER[6])
        self.publish_export(cfg, [abroad, self.CAFE, ('2026-10-08', *self.CAFE[1:])])
        holds = [hold for hold in self.published_holds() if hold['amountMinor'] == -30000]
        self.assertEqual([(hold['row'], hold['reason']) for hold in holds], [(2, 'unsupported_currency')])

    def test_a_held_row_that_banksalad_renamed_is_replaced(self):
        first = [self.TRANSFER, self.CAFE]
        cfg = self.banksalad_spending_setup(first, {'from': '2026-10-06'})
        # Another source's entry for the same row is not this export's to replace.
        other = dict(accountId='checking', source='banksalad', row=2, reason='unclassified_transfer', date='2026-10-07',
                     amountMinor=-30000, currency='KRW', ingestSource='other:x', observationKey='f' * 64)
        packet = json.loads(self.remote.read_bytes())
        packet['snapshot']['holds'].append(other)
        for path in (self.root / 'runs/seed/snapshot.json', self.remote):
            path.write_bytes(daily.encode(packet))
        self.publish_export(cfg, first)
        renamed = (*self.TRANSFER[:3], 'Someone else', *self.TRANSFER[4:])
        self.publish_export(cfg, [renamed, self.CAFE, ('2026-10-08', *self.CAFE[1:])])
        holds = self.published_holds()
        self.assertEqual([hold.get('description') for hold in holds], [None, 'Someone else'])
        self.assertEqual(holds[0], other)

    def test_a_row_held_as_unmatched_evidence_is_not_resolved(self):
        rows = [('2026-10-05', '지출', '카페', 'Cafe B', -900, 'KRW', 'fixture'), self.CAFE]
        cfg = self.banksalad_spending_setup(rows, {'from': '2026-10-06'})
        self.binding.write_bytes(daily.encode(dict(daily.read(self.binding), showUnmatched=True)))
        run, preview = self.publish_export(cfg, rows)
        self.assertEqual([(item['row'], item['reason']) for item in preview['held']], [(2, 'unconfirmed_match')])
        with sqlite3.connect(self.root / 'runs' / run / daily.STORAGE) as db:
            inserted = [key for key, in db.execute(
                "SELECT id FROM spending_transaction WHERE source='offline-banksalad-spending'")]
        self.assertEqual(preview['resolvedKeys'], inserted)

    LATER = ('2026-10-08', '지출', '카페', 'Cafe B', -900, 'KRW', 'fixture')

    def tick_export(self, cfg, rows):
        """Drop `rows` as the newest export, queue it and tick once. Returns the run and the source's result."""
        self.drop_banksalad_export(rows)
        queued = daily.tick_banksalad_spending(self.root, cfg)['korea']
        self.assertEqual(queued['status'], 'queued')
        return self.root / 'runs' / queued['run'], self.tick_korea(cfg)

    def tick_korea(self, cfg):
        with patch.object(daily, 'publish', self.publish):
            return daily.tick(self.root, cfg)['sources']['korea']

    def published_with_a_held_transfer(self):
        rows = [self.TRANSFER, self.CAFE]
        cfg = self.banksalad_spending_setup(rows, {'from': '2026-10-06'})
        self.publish_export(cfg, rows)
        return cfg

    def test_an_export_with_nothing_new_closes_without_approval(self):
        cfg = self.published_with_a_held_transfer()
        before = self.remote.read_bytes()
        run, status = self.tick_export(cfg, [self.CAFE, self.ANCHOR, self.TRANSFER])
        self.assertEqual(status, dict(status='nothing_new', run=run.name))
        self.assertEqual(daily.read(run / 'rejected.json')['reason'], 'nothing_new')
        self.assertFalse((run / 'approval.json').exists())
        self.assertEqual(self.tick_korea(cfg), dict(status='nothing_new', run=run.name))
        self.assertEqual(self.remote.read_bytes(), before)
        _, status = self.tick_export(cfg, [self.CAFE, self.TRANSFER, self.LATER])
        self.assertEqual((status['status'], status['inserted']), ('awaiting_review', 1))

    def test_an_export_without_the_account_closes(self):
        # The ledger has no row of this account inside the export either.
        cfg = self.published_with_a_held_transfer()
        _, status = self.tick_export(cfg, [(*self.LATER[:6], 'other-label')])
        self.assertEqual(status['status'], 'nothing_new')

    def test_a_new_hold_still_waits(self):
        cfg = self.published_with_a_held_transfer()
        _, status = self.tick_export(cfg, [self.CAFE, self.TRANSFER, ('2026-10-08', *self.TRANSFER[1:])])
        self.assertEqual((status['status'], status['inserted'], status['held']), ('awaiting_review', 0, 2))

    def test_a_hold_the_owner_excluded_does_not_wait_again(self):
        cfg = self.published_with_a_held_transfer()
        self.enable_owner_review(cfg)
        [hold] = self.published_holds()
        self.exclude_hold(cfg, hold)
        self.assertEqual(self.published_holds(), [])
        _, status = self.tick_export(cfg, [self.CAFE, self.ANCHOR, self.TRANSFER])
        self.assertEqual(status['status'], 'nothing_new')

    def test_a_hold_excluded_before_it_had_an_identity_does_not_wait_again(self):
        rows = [self.TRANSFER, self.CAFE]
        cfg = self.banksalad_spending_setup(rows, {'from': '2026-10-06'})
        self.enable_owner_review(cfg)
        self.exclude_by_owner_key(self.TRANSFER, 'unclassified_transfer')
        self.publish_export(cfg, rows)
        self.assertEqual(self.published_holds(), [])
        _, status = self.tick_export(cfg, [self.TRANSFER, self.CAFE, self.ANCHOR])
        self.assertEqual(status['status'], 'nothing_new')

    def test_a_row_excluded_before_holds_had_an_identity_is_held_visibly(self):
        # The earlier code held a late row as on_or_before_ledger_end. It would be inserted now.
        rows = [self.CAFE, self.LATER]
        cfg = self.banksalad_spending_setup(rows, {'from': '2026-10-06'})
        self.enable_owner_review(cfg)
        self.exclude_by_owner_key(self.CAFE, 'on_or_before_ledger_end')
        run, preview = self.publish_export(cfg, rows)
        self.assertEqual([(item['row'], item['reason']) for item in preview['held']], [(2, 'owner_excluded')])
        self.assertEqual(list(self.banksalad_ledger_rows(run)), [('2026-10-08', 'Cafe B', -900)])
        [hold] = self.published_holds()
        self.assertEqual((hold['description'], hold['reason']), ('Cafe A', 'owner_excluded'))
        # Excluding it once more records its identity, and it is never offered or listed again.
        self.exclude_hold(cfg, hold)
        _, status = self.tick_export(cfg, [self.ANCHOR, *rows])
        self.assertEqual(status['status'], 'nothing_new')
        self.assertEqual(self.published_holds(), [])

    def test_an_old_exclusion_holds_every_row_it_can_stand_for(self):
        twin = (*self.CAFE[:3], 'Cafe C', *self.CAFE[4:])
        rows = [self.ANCHOR, self.CAFE, twin, self.CAFE, self.LATER, ('2026-10-08', *twin[1:])]
        cfg = self.banksalad_spending_setup(rows, {'from': '2026-10-06'})
        self.enable_owner_review(cfg)
        self.exclude_by_owner_key(self.CAFE, 'on_or_before_ledger_end')
        run, preview = self.publish_export(cfg, rows)
        self.assertEqual([(item['row'], item['reason']) for item in preview['held']],
                         [(number, 'owner_excluded') for number in (3, 4, 5)])
        self.assertEqual([hold['row'] for hold in self.published_holds()], [3, 4, 5])
        self.assertEqual(set(self.banksalad_ledger_rows(run)),
                         {('2026-10-08', 'Cafe B', -900), ('2026-10-08', 'Cafe C', -4500)})

    def test_an_excluded_cancellation_stays_out_when_its_purchase_appears(self):
        refund = ('2026-10-08', *self.CAFE[1:4], 4500, *self.CAFE[5:])
        cfg = self.banksalad_spending_setup([refund, self.LATER], {'from': '2026-10-06'})
        self.enable_owner_review(cfg)
        self.publish_export(cfg, [refund, self.LATER])
        [hold] = self.published_holds()
        self.assertEqual(hold['reason'], 'unlinked_cancellation')
        self.exclude_hold(cfg, hold)
        # A purchase of the same day and amount is another row: the exclusion names one row now.
        other = ('2026-10-08', *self.CAFE[1:3], 'Cafe D', 4500, *self.CAFE[5:])
        bought = ('2026-10-07', *other[1:4], -4500, *other[5:])
        run, preview = self.publish_export(cfg, [self.CAFE, refund, self.LATER, bought, other])
        self.assertEqual([(item['row'], item['reason']) for item in preview['held']], [(3, 'owner_excluded')])
        self.assertEqual(preview['inserted'], 3)
        self.assertNotIn(('2026-10-08', 'Cafe A', 4500), self.banksalad_ledger_rows(run))
        self.assertEqual(self.published_holds(), [])

    def test_the_later_of_two_exports_ending_the_same_day_is_queued(self):
        import os

        cfg = self.banksalad_spending_setup([self.CAFE], {'from': '2026-10-06'})
        shutil.rmtree(self.root / 'intake')
        exports = [self.drop_banksalad_export(rows) for rows in ([self.CAFE], [self.ANCHOR, self.CAFE])]
        pointer = Path(cfg['sources']['korea']['pointer'])
        for order in (exports, exports[::-1]):
            for second, checksum in enumerate(order):
                os.utime(self.root / 'intake/index' / (checksum + '.json'), (second, second))
            pointer.unlink(missing_ok=True)
            daily.tick_banksalad_spending(self.root, cfg)
            self.assertEqual(daily.read(pointer)['bankSaladSha256'], order[-1])

    def test_an_export_that_lost_the_account_closes_as_missing(self):
        cfg = self.published_with_a_held_transfer()
        before = self.remote.read_bytes()
        renamed = [(*row[:6], 'renamed-label') for row in (self.TRANSFER, self.CAFE, self.LATER)]
        run, status = self.tick_export(cfg, renamed)
        self.assertEqual(status, dict(status='account_missing', run=run.name))
        self.assertEqual(daily.read(run / 'rejected.json')['reason'], 'account_missing')
        self.assertEqual(self.tick_korea(cfg), status)
        self.assertEqual(self.remote.read_bytes(), before)
        _, status = self.tick_export(cfg, [self.TRANSFER, self.CAFE, self.LATER])
        self.assertEqual((status['status'], status['inserted']), ('awaiting_review', 1))

    def test_a_missing_account_stays_missing_until_an_export_has_it_again(self):
        cfg = self.published_with_a_held_transfer()
        other = [(*self.ANCHOR[:6], 'renamed-label'), ('2026-11-20', *self.LATER[1:6], 'renamed-label')]
        self.assertEqual(self.tick_export(cfg, other)[1]['status'], 'account_missing')
        # The next window has slid past the account's last ledger row, and the last tick failed.
        (self.root / 'status.json').write_bytes(daily.encode(dict(status='failed', sources={})))
        for day in ('2026-12-05', '2026-12-12'):
            other = [('2026-11-01', *self.LATER[1:6], 'renamed-label'), (day, *self.LATER[1:6], 'renamed-label')]
            run, status = self.tick_export(cfg, other)
            self.assertEqual(status, dict(status='account_missing', run=run.name))
            self.assertEqual(self.tick_korea(cfg), status)
        # The label is back.
        _, status = self.tick_export(cfg, [('2026-11-10', *self.LATER[1:]), ('2026-12-19', *self.LATER[1:])])
        self.assertEqual((status['status'], status['inserted']), ('awaiting_review', 2))
        self.approve_and_publish(cfg, status['run'])
        # An export without a row after that is an account without activity again.
        _, status = self.tick_export(cfg, [('2026-12-20', *self.LATER[1:6], 'other-label')])
        self.assertEqual(status['status'], 'nothing_new')

    def test_an_export_that_changes_nothing_also_ends_a_missing_account(self):
        cfg = self.published_with_a_held_transfer()
        renamed = [(*row[:6], 'renamed-label') for row in (self.TRANSFER, self.LATER)]
        self.assertEqual(self.tick_export(cfg, renamed)[1]['status'], 'account_missing')
        _, status = self.tick_export(cfg, [self.TRANSFER, self.CAFE, ('2026-10-09', *self.ANCHOR[1:])])
        self.assertEqual(status['status'], 'nothing_new')
        _, status = self.tick_export(cfg, [('2026-10-20', *self.LATER[1:6], 'other-label')])
        self.assertEqual(status['status'], 'nothing_new')

    def cafe_b(self, *days):
        """One purchase a day. Each has its own amount, so none reads as an edited copy of another."""
        return [(day, *self.LATER[1:4], -int(day[5:].replace('-', '')), *self.LATER[5:]) for day in days]

    def test_exports_that_reach_back_to_a_long_pending_batch_are_queued_first(self):
        oct7, oct25, nov5, nov20, dec5 = rows = self.cafe_b(
            '2026-10-07', '2026-10-25', '2026-11-05', '2026-11-20', '2026-12-05')
        cfg = self.banksalad_spending_setup([oct7], {'from': '2026-10-06'})
        first = daily.tick_banksalad_spending(self.root, cfg)['korea']
        # Two-month windows: only the two November exports still list the October 25 purchase.
        self.drop_banksalad_export([oct7, oct25, nov5])
        middle = self.drop_banksalad_export([oct7, oct25, nov5, nov20])
        newest = self.drop_banksalad_export([nov5, nov20, dec5])
        self.assertEqual(self.tick_korea(cfg)['status'], 'awaiting_review')
        self.assertEqual(daily.tick_banksalad_spending(self.root, cfg)['korea'],
                         dict(status='review_pending', end='2026-11-20'))
        self.approve_and_publish(cfg, first['run'])
        pointer = Path(cfg['sources']['korea']['pointer'])
        for checksum, inserted in ((middle, 3), (newest, 1)):
            run = daily.tick_banksalad_spending(self.root, cfg)['korea']['run']
            self.assertEqual(daily.read(pointer)['bankSaladSha256'], checksum)
            # It keeps its place until it is decided.
            self.assertEqual(self.tick_korea(cfg)['inserted'], inserted)
            self.assertEqual(daily.read(pointer)['bankSaladSha256'], checksum)
            self.approve_and_publish(cfg, run)
        self.assertEqual(daily.tick_banksalad_spending(self.root, cfg)['korea']['run'], run)
        self.assertEqual(sorted(self.banksalad_ledger_rows(run)), [(row[0], row[3], row[4]) for row in rows])

    def test_the_newest_export_is_queued_when_none_reaches_back(self):
        oct7, nov5, dec5 = self.cafe_b('2026-10-07', '2026-11-05', '2026-12-05')
        cfg = self.banksalad_spending_setup([oct7], {'from': '2026-10-06'})
        self.publish_export(cfg, [oct7])
        self.drop_banksalad_export([nov5])
        self.drop_banksalad_export([dec5])
        self.assertEqual(daily.tick_banksalad_spending(self.root, cfg)['korea']['end'], '2026-12-05')

    def test_a_closed_export_does_not_block_the_catch_up(self):
        oct7, oct25, nov5, dec5 = self.cafe_b('2026-10-07', '2026-10-25', '2026-11-05', '2026-12-05')
        cfg = self.banksalad_spending_setup([oct7], {'from': '2026-10-06'})
        pointer = Path(cfg['sources']['korea']['pointer'])
        first = daily.tick_banksalad_spending(self.root, cfg)['korea']['run']
        self.tick_korea(cfg)
        self.approve_and_publish(cfg, first)
        before = pointer.read_bytes()
        self.drop_banksalad_export([oct7, oct25])
        run = daily.tick_banksalad_spending(self.root, cfg)['korea']['run']
        daily.reject_workbook(self.root, cfg, 'korea', run)
        # The pointer names the first export again, as after a repeated enqueue by hand.
        pointer.write_bytes(before)
        self.drop_banksalad_export([oct25, nov5])
        self.drop_banksalad_export([('2026-11-01', *self.ANCHOR[1:]), dec5])
        for end in ('2026-11-05', '2026-12-05'):
            queued = daily.tick_banksalad_spending(self.root, cfg)['korea']
            self.assertEqual((queued['status'], queued['end']), ('queued', end))
            self.tick_korea(cfg)
            self.approve_and_publish(cfg, queued['run'])

    def test_a_run_with_recorded_decisions_is_not_closed(self):
        lunch = ('2026-10-05', '지출', '카페', 'Cafe B', -900, 'KRW', 'fixture')
        cfg = self.banksalad_spending_setup([lunch], {'from': '2026-10-06'})
        self.binding.write_bytes(daily.encode(dict(daily.read(self.binding), showUnmatched=True)))
        packet = json.loads(self.remote.read_bytes())
        packet['snapshot']['holds'].append(dict(
            accountId='checking', source='banksalad', row=2, reason='unconfirmed_match', date='2026-10-05',
            amountMinor=-900, currency='KRW', ingestSource='korea:workbook-old'))
        for path in (self.root / 'runs/seed/snapshot.json', self.remote):
            path.write_bytes(daily.encode(packet))
        self.drop_banksalad_export([lunch, self.ANCHOR])
        run = self.root / 'runs' / daily.tick_banksalad_spending(self.root, cfg)['korea']['run']
        (run / 'decisions.json').write_bytes(daily.encode(dict(
            bankSaladSha256=daily.read(run / 'pointer.json')['bankSaladSha256'],
            links=[dict(rows=[2], transactionId='known', basis='issuer_row')])))
        status = self.tick_korea(cfg)
        self.assertEqual((status['status'], status['inserted'], status['matched'], status['held']),
                         ('awaiting_review', 0, 1, 0))
        daily.approve(self.root, run.name, daily.read(run / 'preview.json')['reviewToken'])
        self.assertEqual(self.tick_korea(cfg)['status'], 'published')
        with sqlite3.connect(run / daily.STORAGE) as db:
            self.assertEqual(db.execute('SELECT row_number, transaction_id FROM spending_banksalad_evidence').fetchall(),
                             [(2, 'known')])
        self.assertEqual(self.published_holds(), [])

    def test_a_batch_queued_before_the_source_opted_in_still_waits(self):
        cfg = self.banksalad_spending_setup([self.CAFE], {'from': '2026-10-06'})
        plain = {**cfg, 'sources': {'korea': {k: v for k, v in cfg['sources']['korea'].items() if k != 'banksaladSpending'}}}
        issuer = self.root / 'issuer.pdf'
        issuer.write_bytes(b'synthetic issuer original')
        bank = next((self.root / 'intake/originals').iterdir())
        daily.enqueue_workbook(self.root, plain, 'korea', bank, issuer, '2026-10-07', '2026-10-07')
        self.assertEqual(self.tick_korea(cfg)['status'], 'awaiting_review')

    def test_an_unmatched_row_before_the_start_is_listed_once(self):
        early = ('2026-10-05', '지출', '카페', 'Cafe B', -1200, 'KRW', 'fixture')
        cfg = self.banksalad_spending_setup([early, self.CAFE], {'from': '2026-10-06'})
        self.binding.write_bytes(daily.encode(dict(daily.read(self.binding), showUnmatched=True)))
        self.publish_export(cfg, [early, self.CAFE])
        [hold] = self.published_holds()
        self.assertEqual((hold['reason'], hold['description'], len(hold['observationKey'])),
                         ('unconfirmed_match', 'Cafe B', 64))
        # The same rows in another order: the hold is on another row number.
        _, status = self.tick_export(cfg, [self.CAFE, early])
        self.assertEqual(status['status'], 'nothing_new')
        _, status = self.tick_export(cfg, [self.CAFE, early, self.LATER])
        self.assertEqual(status['status'], 'awaiting_review')
        self.approve_and_publish(cfg, status['run'])
        self.assertEqual([hold['description'] for hold in self.published_holds()], ['Cafe B'])

    def approve_and_publish(self, cfg, run):
        preview = daily.read(self.root / 'runs' / run / 'preview.json')
        daily.approve(self.root, run, preview['reviewToken'], keep_holds=bool(preview['held']))
        self.assertEqual(self.tick_korea(cfg)['status'], 'published')

    def test_exports_archived_by_one_scan_are_ordered_by_their_file_time(self):
        import os
        import runpy
        from openpyxl import Workbook

        inbox = runpy.run_path(str(Path(daily.__file__).with_name('spending-inbox.py')))
        cfg = self.banksalad_spending_setup([self.CAFE], {'from': '2026-10-06'})
        shutil.rmtree(self.root / 'intake')
        drop = self.root / 'drop'
        drop.mkdir()
        # The scan reads files by name, so it archives the newer file first.
        for name, amount, modified in (('a.xlsx', -100, 2000), ('b.xlsx', -200, 1000)):
            book = Workbook()
            book.active.title = '가계부 내역'
            book.active.append(inbox['reader']['BANKSALAD_COLUMNS'])
            book.active.append([datetime(2026, 10, 7), None, '지출', '', '', 'Store', amount, 'KRW', 'fixture', None])
            book.save(drop / name)
            os.utime(drop / name, (modified, modified))
        main = dict(accountId='main', samsungCardNumber='0000-1')
        result = inbox['scan'](drop, self.root / 'intake', main, now=lambda: 5000)
        newest, older = (item['sha256'] for item in result['files'])
        daily.tick_banksalad_spending(self.root, cfg)
        pointer = Path(cfg['sources']['korea']['pointer'])
        self.assertEqual(daily.read(pointer)['bankSaladSha256'], newest)
        # A marker written before the file time was kept falls back to its own time, and stays as it is.
        marker = self.root / 'intake/index' / (older + '.json')
        old = daily.encode({key: value for key, value in daily.read(marker).items() if key != 'modifiedNs'})
        marker.write_bytes(old)
        inbox['scan'](drop, self.root / 'intake', main, now=lambda: 5000)
        self.assertEqual(marker.read_bytes(), old)
        pointer.unlink()
        daily.tick_banksalad_spending(self.root, cfg)
        self.assertEqual(daily.read(pointer)['bankSaladSha256'], older)

    def approve_waiting_batch(self, folder):
        """Approve the one waiting batch the way the Data Ops page does."""
        [batch] = daily.read(folder / 'batch-queue.json')['batches']
        self.assertTrue(batch['canApprove'])
        (folder / ('batch-' + batch['key'] + '.json')).write_bytes(daily.encode(dict(key=batch['key'], choices={})))

    def test_a_batch_of_new_holds_alone_can_be_approved(self):
        cfg = self.banksalad_spending_setup([self.TRANSFER], {'from': '2026-10-06'})
        folder = self.enable_owner_review(cfg)
        _, status = self.tick_export(cfg, [self.TRANSFER])
        self.assertEqual((status['status'], status['inserted'], status['matched'], status['held']),
                         ('awaiting_review', 0, 0, 1))
        self.approve_waiting_batch(folder)
        self.assertEqual(self.tick_korea(cfg)['status'], 'published')
        self.assertEqual([hold['description'] for hold in self.published_holds()], ['Someone'])
        _, status = self.tick_export(cfg, [self.TRANSFER, self.LATER])
        self.assertEqual((status['status'], status['inserted']), ('awaiting_review', 1))

    def test_a_batch_that_only_releases_a_hold_can_be_approved(self):
        cfg = self.published_with_a_held_transfer()
        folder = self.enable_owner_review(cfg)
        # A later start leaves the held row to the evidence rules.
        cfg['sources']['korea']['banksaladSpending'] = {'from': '2026-10-08'}
        _, status = self.tick_export(cfg, [self.TRANSFER, self.CAFE, ('2026-10-08', *self.ANCHOR[1:])])
        self.assertEqual((status['status'], status['inserted'], status['matched'], status['held']),
                         ('awaiting_review', 0, 0, 0))
        self.approve_waiting_batch(folder)
        self.assertEqual(self.tick_korea(cfg)['status'], 'published')
        self.assertEqual(self.published_holds(), [])

    def test_other_sources_still_refuse_a_batch_of_holds_alone(self):
        cfg = self.banksalad_spending_setup([self.TRANSFER], {'from': '2026-10-06'})
        folder = self.enable_owner_review(cfg)
        run = self.root / 'runs/workbook-1'
        run.mkdir()
        result = dict(status='preview', issues=[], inserted=0, matched=0, keepHoldsAllowed=True, reviewToken=TOKEN,
                      held=[dict(workbook='banksalad', row=2, reason='unconfirmed_match')])
        (run / 'preview.json').write_bytes(daily.encode(result))
        scoped = {**cfg, 'kind': 'workbook', 'binding': str(self.binding), 'sourceKey': 'kr'}
        batch = daily.review_queue_batch(self.root, scoped, 'kr', dict(run=run.name, awaitingSince='2026-12-22T00:00:00Z'))
        self.assertFalse(batch['canApprove'])
        (folder / ('batch-' + batch['key'] + '.json')).write_bytes(daily.encode(dict(key=batch['key'], choices={})))
        self.assertEqual(daily.apply_batch_review(self.root, scoped, 'seed', run, result), result)
        with self.assertRaisesRegex(ValueError, 'unresolved_review'):
            daily.approve(self.root, run.name, TOKEN, keep_holds=True)
        self.assertFalse((run / 'approval.json').exists())

    def test_banksalad_row_ids_do_not_change(self):
        spec = importlib.util.spec_from_file_location(
            'banksalad_evidence', Path(__file__).parents[1] / 'scripts/banksalad-evidence.py')
        evidence = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(evidence)
        row = dict(day='2026-10-07', amount=-4500, description='Sample Cafe')
        self.assertEqual(evidence.row_keys({2: row, 3: dict(row)}, 'checking'), {
            2: ('57f8690ca95e7331b518fcd89a59fa5dd95258f41a30798db7d04c867bbbfd29',
                '0173d403628062e63f760d2f99fbe60bd931a4ee9c344a946f535010680ec2eb'),
            3: ('d1322c6076f219c4aee36be75648f3d4f133f8e6834058f9d0dad3c394db5b51',
                '2f0992a582ba0cf425db81f493fa06a9b753aaaf27e59fbb58007e163363880f')})
        self.assertEqual(evidence.issuer_fee_id('checking', self.FEE[3]), (
            'AB12', '726a9efa66a0d5f44683c6a994126d587a995dc0bd37ae41fa450e0f14873ecb',
            'bf1738dfa85a50b3c5707a374a9718b09a14d417c1b1f8d4d158f68a624b7282'))

    def test_banksalad_spending_starts_at_its_from_date_and_needs_an_export_that_reaches_it(self):
        rows = [('2026-10-07', '지출', '카페', 'Sample Cafe', -4500, 'KRW', 'fixture'),
                ('2026-10-21', '지출', '카페', 'Sample Cafe', -4600, 'KRW', 'fixture')]
        cfg = self.banksalad_spending_setup(rows, {'from': '2026-10-20'})
        queued = daily.tick_banksalad_spending(self.root, cfg)['korea']
        with patch.object(daily, 'publish', self.publish):
            first = daily.tick(self.root, cfg)['sources']['korea']
        self.assertEqual((first['inserted'], first['held']), (1, 0))
        later = {**cfg['sources']['korea'], 'banksaladSpending': {'from': '2026-11-01'}}
        self.assertEqual(daily.tick_banksalad_spending(self.root, {**cfg, 'sources': {'korea': later}})['korea'],
                         dict(status='awaiting_export'))
        self.assertTrue(queued['run'])

    def test_banksalad_spending_refuses_a_shared_label_unless_one_source_owns_it(self):
        cfg = self.banksalad_spending_setup([('2026-10-07', '지출', '카페', 'Sample Cafe', -4500, 'KRW', 'fixture')],
                                            {'from': '2026-10-01'})
        twin = self.root / 'twin.json'
        twin.write_bytes(self.binding.read_bytes().replace(b'"checking"', b'"dormant"'))
        other = {'kind': 'banksalad-evidence', 'binding': str(twin), 'pointer': str(self.root / 'twin-latest.json')}
        shared = {**cfg, 'sources': {**cfg['sources'], 'twin': other}}
        with self.assertRaisesRegex(ValueError, 'shared_banksalad_label'):
            daily.banksalad_spending_sources(shared)
        owned = {**shared, 'sources': {**shared['sources'], 'korea': {
            **cfg['sources']['korea'], 'banksaladSpending': {'from': '2026-10-01', 'sharedLabel': True}}}}
        self.assertEqual(list(daily.banksalad_spending_sources(owned)), ['korea'])
        both = {**owned, 'sources': {**owned['sources'], 'twin': {**other, 'banksaladSpending': {'from': '2026-10-01', 'sharedLabel': True}}}}
        with self.assertRaisesRegex(ValueError, 'shared_banksalad_label'):
            daily.banksalad_spending_sources(both)
        ruled = {**cfg, 'sources': {'korea': {**cfg['sources']['korea'], 'autoBankPolicy': {}}}}
        with self.assertRaisesRegex(ValueError, 'invalid_banksalad_spending'):
            daily.banksalad_spending_sources(ruled)
        # A source without BankSalad spending still needs its issuer original.
        plain = {**cfg, 'sources': {'korea': {k: v for k, v in cfg['sources']['korea'].items() if k != 'banksaladSpending'}}}
        bank = next((self.root / 'intake/originals').iterdir())
        with self.assertRaisesRegex(ValueError, 'invalid_workbook_file'):
            daily.enqueue_workbook(self.root, plain, 'korea', bank, None, '2026-10-07', '2026-10-07')

    def test_banksalad_groups_cannot_offset_refunds(self):
        import os
        import subprocess
        import sys

        python = os.environ.get('STOCK_PYTHON_BIN', sys.executable)
        script = """
import runpy,sys
app=runpy.run_path(sys.argv[1])
items={2:{'day':'2026-11-01','kind':'지출','amount':-1200,'description':'Bus'},
       3:{'day':'2026-11-02','kind':'지출','amount':200,'description':'Bus refund'}}
target={'t':{'day':'2026-11-02','amount':-1000,'description':'Bus group'}}
binding={'product':'card','matchExact':False,'showUnmatched':True}
review={'links':[{'rows':[2,3],'transactionId':'t','basis':'issuer_aggregate'}]}
try:
    app['plan'](items,target,binding,review)
except ValueError as issue:
    assert str(issue)=='invalid_banksalad_aggregate'
else:
    raise AssertionError('mixed-sign aggregate accepted')
"""
        subprocess.run([python, '-c', script,
                        str(Path(__file__).parents[1] / 'scripts/banksalad-evidence.py')], check=True)

    def test_saved_us_evidence_holds_new_card_observations_and_links_approved_history(self):
        import sys
        provider = self.root / 'card.json'
        issuer = self.root / 'card.csv'
        issuer.write_bytes(b'Date,Description,Amount\n2026-11-24,Sample charge,-3.00\n')
        self.binding.write_bytes(daily.encode(dict(accountId='checking', provider='simplefin-card',
            providerAccountId='sample', connectionId='approved', suffix='0001', domain='example.com')))
        stamp = int(daily.datetime.fromisoformat('2026-11-24T12:00:00+00:00').timestamp())
        provider.write_bytes(daily.encode(dict(response=dict(errlist=[], connections=[
            dict(conn_id='approved', org_url='https://www.example.com')], accounts=[
            dict(id='sample', conn_id='approved', currency='USD', name='Example (0001)', transactions=[
                dict(id='confirmed', posted=stamp, amount='-3', description='Sample charge'),
                dict(id='unknown', posted=stamp, amount='20', description='Unknown credit')])]))))
        config = dict(sources={'archive': {**self.config, 'kind':'us-evidence', 'keepHeld':True,
                                           'pointer': str(self.root / 'archive-latest.json')}},
                      checkout=str(Path(__file__).parents[1].resolve()), workbookPython=sys.executable,
                      accounts=str(self.root / 'accounts.json'))
        Path(config['accounts']).write_bytes(daily.encode(dict(accounts=[dict(inventory=dict(
            accountId='checking', role='primary', owner=dict(state='confirmed')))])))
        seed = self.root / 'runs/seed'
        credit = {**ROW, 'amountMinor': 2000, 'kind': 'refund', 'description': 'Credit'}
        with sqlite3.connect(seed / daily.STORAGE) as db:
            db.execute('ALTER TABLE spending_transaction ADD COLUMN amount_minor')
            db.execute('CREATE TABLE spending_batch (id TEXT PRIMARY KEY,source,period_start,period_end,record_sha256,record_path,adapter,row_count,applied_at)')
            db.execute('CREATE TABLE spending_observation (batch_id,row_number,transaction_id)')
            db.execute('INSERT INTO spending_transaction VALUES (?,?,?,?,?,?)',
                       ('prior', 'checking', '2026-11-24', 'USD', json.dumps(ROW), -300))
            db.execute('INSERT INTO spending_transaction VALUES (?,?,?,?,?,?)',
                       ('refund', 'checking', '2026-11-24', 'USD', json.dumps(credit), 2000))
        packet = json.loads(self.original)
        packet['snapshot']['rows'] = [{'id':'prior', **ROW}, {'id':'refund', **credit}]
        packet['snapshot']['holds'].append(dict(accountId='checking', source='simplefin', row=2,
            reason='unconfirmed_credit', date='2026-11-24', amountMinor=2000, currency='USD'))
        start = daily.encode(packet)
        (seed / 'snapshot.json').write_bytes(start)
        self.remote.write_bytes(start)
        queued = daily.enqueue_workbook(self.root, config, 'archive', provider, issuer, '2026-11-24', '2026-11-24', True)
        run = self.root / 'runs' / queued['run']
        marker = daily.read(run / 'pointer.json')
        (run / 'decisions.json').write_bytes(daily.encode(dict(providerSha256=marker['providerSha256'],
            issuerSha256=marker['issuerSha256'], rows=[dict(sourceId='confirmed', postedDate='2026-11-24',
                amountMinor=-300, descriptionSha256=daily.digest(b'Sample charge'), transactionId='prior')])))
        with patch.object(daily, 'publish', self.publish):
            preview = daily.tick(self.root, config)['sources']['archive']
            self.assertEqual((preview['inserted'], preview['matched'], preview['held']), (0, 1, 1))
            self.assertEqual(self.remote.read_bytes(), start)
            daily.approve(self.root, queued['run'], daily.read(run / 'preview.json')['reviewToken'], keep_holds=True)
            self.assertEqual(daily.tick(self.root, config)['sources']['archive']['status'], 'published')
            after = self.remote.read_bytes()
            self.assertEqual(json.loads(after)['snapshot']['rows'], packet['snapshot']['rows'])
            old = json.loads(after)['snapshot']['holds']
            self.assertEqual(len(old), 2)
            self.assertEqual(old[1]['amountMinor'], 2000)
            self.assertEqual(old[1]['reason'], 'unconfirmed_credit')
            self.assertIn('observationKey', old[1])
            self.assertEqual(daily.tick(self.root, config)['sources']['archive']['status'], 'already_published')
            self.assertEqual(self.remote.read_bytes(), after)
            from importlib.util import module_from_spec, spec_from_file_location
            spec = spec_from_file_location('us_evidence', Path(config['checkout']) / 'scripts/spending-us-evidence.py')
            us_evidence = module_from_spec(spec)
            spec.loader.exec_module(us_evidence)
            with sqlite3.connect(run / daily.STORAGE) as db:
                scope, = db.execute('SELECT provider_scope FROM spending_us_provider_evidence LIMIT 1').fetchone()
                copied = dict(sourceId='second-id', postedDate='2026-11-24', amountMinor=-300,
                              descriptionSha256=daily.digest(b'Sample charge'), transactionId='prior')
                with self.assertRaisesRegex(ValueError, 'us_evidence_link_mismatch'):
                    us_evidence.review_rows(db, [(1, 'second-id', '2026-11-24', -300, 'Sample charge')],
                                            'checking', {'rows': [copied]}, marker, 'simplefin-card', scope)
            issuer.write_bytes(issuer.read_bytes() + b'2026-11-24,Credit,20.00\n')
            next_batch = daily.enqueue_workbook(self.root, config, 'archive', provider, issuer,
                                                '2026-11-24', '2026-11-24', True)
            new_run = self.root / 'runs' / next_batch['run']
            marker = daily.read(new_run / 'pointer.json')
            (new_run / 'decisions.json').write_bytes(daily.encode(dict(providerSha256=marker['providerSha256'],
                issuerSha256=marker['issuerSha256'], rows=[dict(sourceId='unknown', postedDate='2026-11-24',
                    amountMinor=2000, descriptionSha256=daily.digest(b'Unknown credit'), transactionId='refund')])))
            later = daily.tick(self.root, config)['sources']['archive']
            self.assertEqual((later['inserted'], later['matched'], later['held']), (0, 1, 0))
            daily.approve(self.root, next_batch['run'], daily.read(new_run / 'preview.json')['reviewToken'])
            self.assertEqual(daily.tick(self.root, config)['sources']['archive']['status'], 'published')
            final = daily.read(self.remote)['snapshot']
            self.assertEqual(final['rows'], packet['snapshot']['rows'])
            self.assertEqual(final['holds'], ['keep-existing-hold'])

    def test_simplefin_pending_only_does_not_request_approval_or_publish(self):
        empty = dict(status='preview', reviewToken=TOKEN, issues=[], held=[], inserted=0, matched=0, pendingIgnored=2)
        with patch.object(daily, 'cli', return_value=empty), patch.object(daily, 'publish', wraps=self.publish) as publish:
            status = daily.tick(self.root, self.config)
            self.assertEqual(status['status'], 'no_posted_activity')
            self.assertEqual(status['pendingIgnored'], 2)
            with self.assertRaisesRegex(ValueError, 'no_posted_activity'):
                daily.approve(self.root, 'day-one', TOKEN)
            publish.assert_not_called()
        self.assertEqual(self.remote.read_bytes(), self.original)

    def test_matched_only_simplefin_batch_closes_without_a_manual_decision(self):
        result = dict(status='preview', reviewToken=TOKEN, issues=[], held=[],
                      inserted=0, matched=1, pendingIgnored=0)

        def cli(config, directory, token=None):
            return {**result, 'status': 'applied' if token else 'preview'}

        with patch.object(daily, 'cli', cli), patch.object(daily, 'publish', self.publish):
            self.assertEqual(daily.tick(self.root, self.config)['status'], 'published')
            after = self.remote.read_bytes()
            self.assertEqual(daily.read(self.remote)['snapshot'], json.loads(self.original)['snapshot'])
            self.assertEqual(daily.tick(self.root, self.config)['status'], 'already_published')
            self.assertEqual(self.remote.read_bytes(), after)

    def test_web_batch_approval_is_bound_to_the_preview(self):
        folder = self.remote.parent / 'owner-review'
        folder.mkdir()
        (folder / '.enabled').touch()
        self.source.write_bytes(daily.encode(dict(runId='day-one', connectionKey='checking')))
        config = {**self.config, 'ownerReview': True, 'publishCommand': ['receiver', str(self.remote), 'url'],
                  'sources': {'checking': self.config}}
        with patch.object(daily, 'cli', self.cli), patch.object(daily, 'publish', self.publish):
            initial = daily.tick(self.root, config)['sources']['checking']
            self.assertEqual(initial['status'], 'awaiting_review')
            self.assertEqual(self.remote.read_bytes(), self.original)
            stale = folder / ('batch-' + daily.batch_review_key('checking', 'day-one', 'b' * 64) + '.json')
            stale.write_bytes(daily.encode(dict(key=stale.stem[6:], choices={})))
            self.assertEqual(daily.tick(self.root, config)['sources']['checking']['status'], 'awaiting_review')
            queue = daily.read(folder / 'batch-queue.json')
            key = queue['batches'][0]['key']
            run = self.root / 'runs/day-one'
            prior = daily.encode(dict(reviewToken='b' * 64))
            (run / 'approval.json').write_bytes(prior)
            (folder / ('batch-' + key + '.json')).write_bytes(daily.encode(dict(key=key, choices={})))
            self.assertEqual(daily.tick(self.root, config)['sources']['checking']['status'], 'published')
            self.assertEqual((run / ('previous-approval-' + daily.digest(prior) + '.json')).read_bytes(), prior)
            self.assertEqual(daily.read(folder / 'batch-queue.json')['batches'], [])
            after = self.remote.read_bytes()
            self.assertEqual(daily.tick(self.root, config)['sources']['checking']['status'], 'already_published')
            self.assertEqual(self.remote.read_bytes(), after)

    def test_an_unreadable_review_queue_source_never_stops_the_tick(self):
        folder = self.remote.parent / 'owner-review'
        folder.mkdir()
        (folder / '.enabled').touch()
        self.source.write_bytes(daily.encode(dict(runId='day-one', connectionKey='checking')))
        config = {**self.config, 'ownerReview': True, 'publishCommand': ['receiver', str(self.remote), 'url'],
                  'sources': {'checking': self.config}}
        def unreadable(*_):
            raise ValueError('provider_description_changed')
        with patch.object(daily, 'cli', self.cli), patch.object(daily, 'publish', self.publish), \
                patch.object(daily, 'batch_review_rows', unreadable):
            report = daily.tick(self.root, config)
        self.assertEqual(report['sources']['checking']['status'], 'awaiting_review')
        self.assertEqual(report['status'], 'attention_required')
        self.assertEqual(report['reviewQueue'], dict(batches=0, unreadable=1))
        queue = daily.read(folder / 'batch-queue.json')
        self.assertEqual(queue['batches'], [])
        self.assertEqual(queue['unreadable'], [dict(source='checking', reason='provider_description_changed')])
        self.assertEqual(self.remote.read_bytes(), self.original)

    def test_the_tick_publishes_an_automation_summary_next_to_the_queue(self):
        folder = self.remote.parent / 'owner-review'
        folder.mkdir()
        (folder / '.enabled').touch()
        self.source.write_bytes(daily.encode(dict(runId='day-one', connectionKey='checking')))
        config = {**self.config, 'ownerReview': True, 'publishCommand': ['receiver', str(self.remote), 'url'],
                  'sources': {'checking': self.config}}
        with patch.object(daily, 'cli', self.cli), patch.object(daily, 'publish', self.publish):
            report = daily.tick(self.root, config)
        self.assertEqual(report['automationSummary'], dict(sources=1, ledger=False))
        summary = daily.read(folder / 'automation-summary.json')
        self.assertEqual(summary['schemaVersion'], 1)
        self.assertEqual(summary['status'], report['status'])
        # The seed ledger predates the source column: the summary says so instead of failing the tick.
        self.assertIsNone(summary['ledger'])
        self.assertIsNone(summary['inbox'])
        [source] = summary['sources']
        self.assertEqual({k: source[k] for k in ('key', 'kind', 'accounts', 'collection', 'policies', 'status')},
                         dict(key='checking', kind='unknown', accounts=['checking'], collection='unknown',
                              policies={}, status='awaiting_review'))
        self.assertTrue(source['awaitingSince'])
        self.assertTrue(source['receivedAt'])

    def test_the_automation_summary_names_policies_kinds_ledger_sources_and_the_inbox(self):
        folder = self.remote.parent / 'owner-review'
        folder.mkdir()
        (folder / '.enabled').touch()
        ledger = self.root / 'runs/summary' / daily.STORAGE
        ledger.parent.mkdir(parents=True)
        db = sqlite3.connect(ledger)
        db.execute('CREATE TABLE spending_transaction (id TEXT PRIMARY KEY,source,account_id,posted_date,currency,amount_minor,source_id,payload)')
        db.executemany('INSERT INTO spending_transaction VALUES (?,?,?,?,?,?,?,?)', [
            ('a', 'offline-simplefin-card', 'card', '2026-11-20', 'USD', -100, None, '{}'),
            ('b', 'offline-simplefin-card', 'card', '2026-11-24', 'USD', -200, None, '{}'),
            ('c', 'reviewed-sample-statement', 'old-card', '2026-08-01', 'USD', -300, None, '{}'),
            ('d', 'owner-reviewed-sample-transfers', 'wallet', '2026-07-01', 'KRW', -4000, None, '{}')])
        db.commit()
        db.close()
        (self.root / 'current.json').write_bytes(daily.encode(dict(run='summary')))
        card = self.root / 'card-binding.json'
        card.write_bytes(daily.encode(dict(accountId='card')))
        family = self.root / 'family-binding.json'
        index = self.root / 'intake/index'
        index.mkdir(parents=True)
        (index / ('1' * 64 + '.json')).write_bytes(daily.encode(dict(status='archived', kind='banksalad', start='2026-10-01', end='2026-11-19')))
        (index / ('2' * 64 + '.json')).write_bytes(daily.encode(dict(status='archived', kind='banksalad', start='2026-11-01', end='2026-11-28')))
        (index / ('3' * 64 + '.json')).write_bytes(daily.encode(dict(status='rejected', kind='samsung', start='2026-11-01', end='2026-11-30')))
        config = {'ownerReview': True, 'publishCommand': ['receiver', str(self.remote), 'url'],
                  'workbookInbox': {'binding': str(self.binding), 'folder': 'drop',
                                    'additionalCards': [{'accountId': 'family-card', 'binding': str(family), 'accountLabels': 'x'}],
                                    'chaseDocuments': {'0001': 'card'}},
                  'sources': {
                      'card': {'pointer': str(self.source), 'binding': str(card), 'simplefinConfig': 'private',
                               'autoCardPolicy': {'from': '2026-11-01', 'merchants': ['Sample Market', 'Sample Cafe']}},
                      'bank': {'pointer': str(self.root / 'missing.json'), 'binding': str(self.binding), 'simplefinConfig': 'private',
                               'autoBankPolicy': {'from': '2026-11-02', 'descriptions': {'SAMPLE TRANSFER': 'own_transfer'}}},
                      'fallback': {'pointer': str(self.source), 'binding': str(card), 'kind': 'snaptrade-fallback',
                                   'fallbackCapture': {}, 'autoFallbackPolicy': {'primary': 'card'}},
                      'statement': {'pointer': str(self.source), 'binding': str(self.root / 'absent.json'), 'kind': 'banksalad-evidence'},
                      'spending': {'pointer': str(self.source), 'binding': str(self.root / 'absent.json'), 'kind': 'banksalad-evidence',
                                   'banksaladSpending': {'from': '2026-10-06', 'sharedLabel': True}}}}
        results = {'card': dict(status='already_published'), 'bank': dict(status='failed', reason='invalid_auto_bank_policy'),
                   'fallback': dict(status='covered_by_primary', run='x')}
        report = dict(status='attention_required', inbox=dict(files=[], documents=[], pairs=[
            dict(status='awaiting_review'), dict(status='already_published')]))
        self.assertEqual(daily.publish_automation_summary(self.root, config, results, report), dict(sources=5, ledger=True))
        summary = daily.read(folder / 'automation-summary.json')
        sources = {item['key']: item for item in summary['sources']}
        self.assertEqual(sources['card']['policies'], dict(card=dict(mode='merchants', merchants=2, since='2026-11-01')))
        self.assertEqual((sources['card']['kind'], sources['card']['collection']), ('simplefin', 'automatic'))
        self.assertEqual(sources['bank']['policies'], dict(bank=dict(moneyIn=True, descriptions=1, since='2026-11-02')))
        self.assertEqual((sources['bank']['status'], sources['bank']['reason']), ('failed', 'invalid_auto_bank_policy'))
        self.assertIsNone(sources['bank']['receivedAt'])
        self.assertEqual((sources['fallback']['collection'], sources['fallback']['policies']),
                         ('automatic', dict(fallback=dict(primary='card'))))
        self.assertEqual((sources['statement']['collection'], sources['statement']['accounts'], sources['statement']['status']),
                         ('manual', [], 'unknown'))
        # A BankSalad spending source is fed by the export in the inbox, not by hand.
        self.assertEqual((sources['spending']['collection'], sources['spending']['spending']), ('inbox', dict(since='2026-10-06')))
        self.assertNotIn('spending', sources['statement'])
        # Only names and counts: the merchant and description lists never leave the config.
        self.assertNotIn('Sample Market', json.dumps(summary))
        self.assertNotIn('SAMPLE TRANSFER', json.dumps(summary))
        self.assertEqual(summary['ledger'], [
            dict(account='card', source='offline-simplefin-card', count=2, last='2026-11-24', oneTime=False),
            dict(account='old-card', source='reviewed-sample-statement', count=1, last='2026-08-01', oneTime=True),
            dict(account='wallet', source='owner-reviewed-sample-transfers', count=1, last='2026-07-01', oneTime=True)])
        self.assertEqual(summary['inbox'], dict(accounts=['checking', 'family-card'], documentAccounts=['card'],
                                                status='checked', reason=None, waiting=1, through=dict(banksalad='2026-11-28'),
                                                samsungPeriods=[]))
        for name, start, end in (('5', '2026-12-01', '2026-12-04'), ('6', '2026-10-01', '2026-10-31')):
            (index / (name * 64 + '.json')).write_bytes(daily.encode(dict(status='archived', kind='samsung', start=start, end=end)))
        inbox = daily.inbox_summary(self.root, config, report)
        self.assertEqual(inbox['through']['samsung'], '2026-12-04')
        self.assertEqual(inbox['samsungPeriods'], [dict(start='2026-10-01', end='2026-10-31'), dict(start='2026-12-01', end='2026-12-04')])

    def collector_files(self, attempt, balances):
        """A SimpleFIN pointer beside its status file, and the capture's balances."""
        live = self.root / 'bank/live'
        (live / 'latest-good').mkdir(parents=True)
        (live / 'status').mkdir()
        pointer = live / 'latest-good/card.json'
        pointer.write_bytes(daily.encode(dict(runId='capture-1')))
        (live / 'status/card.json').write_bytes(daily.encode(attempt))
        capture = self.root / 'records/simplefin/live/runs/capture-1'
        (capture / 'normalized').mkdir(parents=True)
        (capture / 'normalized/balances.json').write_bytes(daily.encode(balances))
        (capture / 'manifest.json').write_bytes(daily.encode(dict(fetchedAt='2026-12-23T21:05:08Z')))
        collector = self.root / 'collector.json'
        collector.write_bytes(daily.encode(dict(recordsDir=str(self.root / 'records'))))
        return dict(pointer=str(pointer), simplefinConfig=str(collector))

    def test_a_simplefin_source_reports_the_banks_as_of_day_and_its_last_attempt(self):
        source = self.collector_files(
            dict(status='failed', runId='later', errorCode='simplefin_request_failed', attemptedAt='2026-12-24T18:05:06Z'),
            [dict(asOf='2026-12-23T18:03:03Z'), dict(asOf='2026-12-23T02:10:00Z'), dict(balance='1')])
        # The oldest balance as-of, on the Los Angeles day: 02:10 UTC is the evening before.
        self.assertEqual(daily.collector_received(source), dict(
            dataThrough='2026-12-22',
            lastAttempt=dict(status='failed', at='2026-12-24T18:05:06Z', code='simplefin_request_failed')))
        self.assertEqual(daily.collection_failures({'sources': {'card': source, 'other': dict(kind='workbook')}}), ['card'])

    def test_without_balance_dates_the_fetch_time_stands_in_and_a_missing_status_is_left_out(self):
        source = self.collector_files(dict(status='success', runId='capture-1', attemptedAt='2026-12-23T21:05:08Z'), [])
        (self.root / 'bank/live/status/card.json').unlink()
        self.assertEqual(daily.collector_received(source), dict(dataThrough='2026-12-23'))
        self.assertEqual(daily.collection_failures({'sources': {'card': source}}), [])

    def test_a_banksalad_spending_source_reports_the_period_of_its_queued_export(self):
        index = self.root / 'intake/index'
        index.mkdir(parents=True)
        (index / ('4' * 64 + '.json')).write_bytes(daily.encode(dict(status='archived', kind='banksalad', start='2026-10-01', end='2026-12-19')))
        pointer = self.root / 'spending-pointer.json'
        pointer.write_bytes(daily.encode(dict(bankSaladSha256='4' * 64, runId='x')))
        self.assertEqual(daily.export_received(self.root, dict(pointer=str(pointer))), dict(dataFrom='2026-10-01', dataThrough='2026-12-19'))
        self.assertEqual(daily.export_received(self.root, dict(pointer=str(self.root / 'none.json'))), {})

    def test_an_inbox_that_did_not_run_this_tick_is_unknown_not_checked(self):
        config = {'workbookInbox': {'binding': str(self.binding)}}
        self.assertEqual(daily.inbox_summary(self.root, config, dict(status='checked'))['status'], 'unknown')
        self.assertEqual(daily.inbox_summary(self.root, config, dict(inbox=dict(pairs=[])))['status'], 'checked')
        self.assertEqual(daily.inbox_summary(self.root, config, dict(inbox=dict(status='failed')))['status'], 'failed')

    def test_a_refused_batch_choice_leaves_the_earlier_approval_in_place(self):
        folder = self.remote.parent / 'owner-review'
        folder.mkdir()
        (folder / '.enabled').touch()
        self.source.write_bytes(daily.encode(dict(runId='day-one', connectionKey='checking')))
        config = {**self.config, 'ownerReview': True, 'publishCommand': ['receiver', str(self.remote), 'url'],
                  'sources': {'checking': self.config}}
        with patch.object(daily, 'cli', self.cli), patch.object(daily, 'publish', self.publish):
            daily.tick(self.root, config)
            key = daily.read(folder / 'batch-queue.json')['batches'][0]['key']
            run = self.root / 'runs/day-one'
            prior = daily.encode(dict(reviewToken='b' * 64))
            (run / 'approval.json').write_bytes(prior)
            (folder / ('batch-' + key + '.json')).write_bytes(daily.encode(dict(key=key, choices={'999': 'purchase'})))
            report = daily.tick(self.root, config)
        self.assertEqual(report['sources']['checking'], dict(status='failed', reason='invalid_batch_approval'))
        self.assertEqual((run / 'approval.json').read_bytes(), prior)
        self.assertEqual(list(run.glob('previous-approval-*.json')), [])
        self.assertEqual(self.remote.read_bytes(), self.original)

    def mail_tick(self, intake, run, source_tick=None):
        """One tick with an inbox and a summary folder; `run` stands in for the mail step's process."""
        folder = self.remote.parent / 'owner-review'
        folder.mkdir(exist_ok=True)
        (folder / '.enabled').touch()
        self.source.write_bytes(daily.encode(dict(runId='day-one', connectionKey='checking')))
        config = {**self.config, 'ownerReview': True, 'publishCommand': ['receiver', str(self.remote), 'url'],
                  'sources': {'checking': self.config}, 'workbookPython': 'sample-python', 'checkout': str(self.root),
                  'workbookInbox': {'folder': str(self.root / 'drop'), 'binding': str(self.binding)}}
        if intake is not None:
            config['mailIntake'] = intake
        calls = []
        def process(command, **options):
            calls.append(('mail', command, options))
            return run()
        def inbox(*_):
            calls.append(('inbox',))
            return dict(files=[], pairs=[], documents=[])
        with patch.object(daily, 'cli', self.cli), patch.object(daily, 'publish', self.publish), \
                patch.object(daily.subprocess, 'run', process), patch.object(daily, 'tick_workbook_inbox', inbox), \
                patch.object(daily, 'tick_source', source_tick or daily.tick_source):
            report = daily.tick(self.root, config)
        return report, calls, daily.read(folder / 'automation-summary.json')

    @staticmethod
    def mail_process(stdout, returncode=0):
        return lambda: SimpleNamespace(returncode=returncode, stdout=stdout, stderr=b'private stderr text')

    def test_the_tick_fetches_no_mail_unless_the_step_is_turned_on(self):
        for intake in (None, {}, {'enabled': False}, {'enabled': 'true'}, {'enabled': 1}, 'on', True):
            report, calls, summary = self.mail_tick(intake, self.mail_process(b''))
            self.assertEqual(calls, [('inbox',)], intake)
            self.assertNotIn('mail', report)
            self.assertNotIn('mail', summary)

    def test_the_tick_fetches_mail_before_the_inbox_scan(self):
        stdout = b'{"error": null, "outcomes": {"received": 1, "ignored": 2}}\n'
        report, calls, summary = self.mail_tick({'enabled': True}, self.mail_process(stdout))
        self.assertEqual([call[0] for call in calls], ['mail', 'inbox'])
        _, command, options = calls[0]
        self.assertEqual(command, ['sample-python', str(self.root / 'scripts/banksalad-mail.py'), 'run',
                                   str(self.root / 'config.json')])
        self.assertEqual(options, dict(capture_output=True, timeout=60))
        self.assertEqual(report['mail'], dict(status='checked', outcomes=dict(received=1, ignored=2)))
        self.assertEqual(summary['mail'], report['mail'])
        self.assertEqual((report['status'], summary['status']), ('checked', 'checked'))

    def test_a_failed_mail_step_is_reported_and_stops_nothing(self):
        def timeout():
            raise daily.subprocess.TimeoutExpired('private command', 60)
        def missing():
            raise FileNotFoundError('private path')
        def failed(reason, outcomes=None):
            return dict(status='failed', reason=reason, outcomes=outcomes or {})
        unreadable = failed('mail_step_failed')
        cases = [
            (self.mail_process(b'{"error": "mail_unavailable", "outcomes": {"duplicate": 1}}', 1),
             failed('mail_unavailable', dict(duplicate=1))),
            (self.mail_process(b'{"error": "invalid_credentials_file", "outcomes": {}}', 1),
             failed('invalid_credentials_file')),
            (self.mail_process(b'{"error": null, "outcomes": {"received": 1}}', 1),
             failed('mail_step_failed', dict(received=1))),
            (self.mail_process(b'', 1), unreadable),
            (self.mail_process(b'private text'), unreadable),
            (self.mail_process(b'[]'), unreadable),
            (self.mail_process(b'{"outcomes": {}}'), unreadable),
            (self.mail_process(b'{"error": "private text", "outcomes": {}}', 1), unreadable),
            (self.mail_process(b'{"error": null, "outcomes": {"private text": 1}}'), unreadable),
            (self.mail_process(b'{"error": null, "outcomes": {"received": -1}}'), unreadable),
            (self.mail_process(b'{"error": null, "outcomes": {"received": true}}'), unreadable),
            (self.mail_process(b'{"error": null, "outcomes": {"received": "private"}}'), unreadable),
            (self.mail_process(b'{"error": null, "outcomes": []}'), unreadable),
            (timeout, failed('mail_step_timeout')),
            (missing, unreadable),
        ]
        for run, expected in cases:
            report, calls, summary = self.mail_tick({'enabled': True}, run)
            self.assertEqual(report['mail'], expected)
            self.assertEqual(summary['mail'], expected)
            self.assertEqual(report['status'], 'checked')
            self.assertEqual([call[0] for call in calls], ['mail', 'inbox'])
            self.assertEqual(report['inbox']['pairs'], [])
            self.assertNotIn('private', json.dumps([report, summary]))

    def test_mail_is_fetched_while_an_unfinished_publication_holds_the_inbox(self):
        def interrupted(*_):
            (self.root / 'runs/stuck').mkdir()
            (self.root / 'runs/stuck/prepared.json').touch()
            raise ValueError('publication_failed')
        report, calls, summary = self.mail_tick(
            {'enabled': True}, self.mail_process(b'{"error": null, "outcomes": {}}'), interrupted)
        self.assertEqual([call[0] for call in calls], ['mail'])
        self.assertNotIn('inbox', report)
        self.assertEqual(summary['mail'], dict(status='checked', outcomes={}))

    def test_review_gate_then_exact_replay(self):
        with patch.object(daily, 'cli', self.cli), patch.object(daily, 'publish', self.publish):
            self.assertEqual(daily.tick(self.root, self.config)['status'], 'awaiting_review')
            self.assertEqual(self.remote.read_bytes(), self.original)
            with self.assertRaisesRegex(ValueError, 'stale_review_token'):
                daily.approve(self.root, 'day-one', 'b' * 64)
            daily.approve(self.root, 'day-one', TOKEN)
            self.assertEqual(daily.tick(self.root, self.config)['status'], 'published')
            after = self.remote.read_bytes()
            view = json.loads(after)['snapshot']
            self.assertEqual(view['rows'], [{'id':'tx', **ROW}])
            self.assertEqual(view['holds'], ['keep-existing-hold'])
            self.assertEqual(daily.tick(self.root, self.config)['status'], 'already_published')
            self.assertEqual(self.remote.read_bytes(), after)
            active = self.root / 'runs/day-one' / daily.STORAGE
            self.assertEqual((active.parent.parent / 'records/receipt.json').read_bytes(), b'original evidence')
            self.assertEqual((active.parent.parent / 'account-labels.json').read_bytes(), b'{}')

    def test_restart_adopts_the_prepared_batch_after_publish_transport_failure(self):
        with patch.object(daily, 'cli', self.cli), patch.object(daily, 'publish', self.publish):
            daily.tick(self.root, self.config)
            daily.approve(self.root, 'day-one', TOKEN)

            def lost_response(config, expected, candidate):
                self.publish(config, expected, candidate)
                raise OSError('lost response')

            with patch.object(daily, 'publish', lost_response), self.assertRaises(OSError):
                daily.tick(self.root, self.config)
            self.assertEqual(daily.read(self.root / 'current.json')['run'], 'seed')
            self.assertTrue(daily.tick(self.root, self.config)['unchanged'])
            self.assertEqual(daily.read(self.root / 'current.json')['run'], 'day-one')

    def test_receiver_preserves_snapshot_on_conflicts_and_failed_live_checks(self):
        candidate = daily.encode(dict(version=1, snapshot=dict(rows=[ROW])))
        with self.assertRaisesRegex(ValueError, 'operating_snapshot_changed'):
            daily.receive(self.remote, '0' * 64, candidate, lambda *_: None)

        def unavailable(*_):
            raise OSError('site unavailable')

        with self.assertRaises(OSError):
            daily.receive(self.remote, daily.digest(self.original), candidate, unavailable)
        self.assertEqual(self.remote.read_bytes(), self.original)

    def test_the_receive_command_exits_zero_only_when_the_live_page_shows_the_snapshot(self):
        import subprocess
        import sys
        import threading
        from http.server import BaseHTTPRequestHandler, HTTPServer

        class Page(BaseHTTPRequestHandler):
            body = b'id="spending-lead" Selected transaction'

            def do_GET(self):
                self.send_response(200)
                self.send_header('Cache-Control', 'no-store')
                self.end_headers()
                self.wfile.write(self.body)

            def log_message(self, *_):
                pass

        server = HTTPServer(('127.0.0.1', 0), Page)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        threading.Thread(target=server.serve_forever, daemon=True).start()

        def receive(candidate):
            return subprocess.run([sys.executable, daily.__file__, 'receive', str(self.remote),
                                   f'http://127.0.0.1:{server.server_port}/spending', daily.digest(self.remote.read_bytes())],
                                  input=candidate, capture_output=True)

        candidate = daily.encode(dict(version=1, snapshot=dict(rows=[dict(ROW, id='one')])))
        done = receive(candidate)
        self.assertEqual((done.returncode, done.stderr), (0, b''))
        self.assertEqual(json.loads(done.stdout), dict(snapshotSha256=daily.digest(candidate), unchanged=False))
        self.assertEqual(self.remote.read_bytes(), candidate)
        Page.body = b'something else'
        refused = receive(daily.encode(dict(version=1, snapshot=dict(rows=[dict(ROW, id='two')]))))
        self.assertEqual((refused.returncode, refused.stdout, refused.stderr), (1, b'', b'live_spending_data_missing\n'))
        self.assertEqual(self.remote.read_bytes(), candidate)

    def test_receiver_restores_prior_state_if_process_dies_before_check(self):
        candidate = daily.encode(dict(version=1, snapshot=dict(rows=[ROW])))
        previous = daily.digest(self.original)

        def interrupted(*_):
            raise KeyboardInterrupt()

        with self.assertRaises(KeyboardInterrupt):
            daily.receive(self.remote, previous, candidate, interrupted)
        self.assertEqual(self.remote.read_bytes(), candidate)

        def unavailable(*_):
            raise OSError('site unavailable')

        with self.assertRaises(OSError):
            daily.receive(self.remote, previous, candidate, unavailable)
        self.assertEqual(self.remote.read_bytes(), self.original)
        self.assertFalse(daily.receive(self.remote, previous, candidate, lambda *_: None)['unchanged'])

    def test_multiple_sources_keep_approvals_and_carried_decisions_account_scoped(self):
        self.source.write_bytes(daily.encode(dict(runId='day-one', connectionKey='checking')))
        card = self.root / 'card-latest.json'
        card.write_bytes(daily.encode(dict(runId='card-one', connectionKey='card', manifestSha256=TOKEN)))
        config = dict(sources={'card': {**self.config, 'pointer': str(card), 'carryDecisions': True},
                               'checking': self.config})
        with patch.object(daily, 'cli', self.cli), patch.object(daily, 'publish', self.publish):
            first = daily.tick(self.root, config)
            self.assertEqual(first['status'], 'checked')
            self.assertEqual(first['sources']['card']['status'], 'awaiting_review')
            self.assertEqual(first['sources']['checking']['status'], 'awaiting_review')
            evidence = self.root / 'runs/card-one/decisions.json'
            evidence.write_bytes(daily.encode(dict(schemaVersion=1, decisions=[])))
            daily.approve(self.root, 'card-one', TOKEN)
            card.unlink()
            status = daily.tick(self.root, config)['sources']
            self.assertEqual(status['card']['status'], 'awaiting_source')
            self.assertEqual(status['checking']['status'], 'awaiting_review')
            self.assertEqual(self.remote.read_bytes(), self.original)
            card.write_bytes(daily.encode(dict(runId='card-two', connectionKey='card', manifestSha256=TOKEN)))
            status = daily.tick(self.root, config)['sources']
            self.assertEqual(status['card']['status'], 'published')
            carried = self.root / 'runs/card-two/carried-decisions.json'
            self.assertFalse(carried.exists())
            approved = evidence.read_bytes()
            evidence.write_bytes(daily.encode(dict(schemaVersion=1, decisions=['tampered'])))
            status = daily.tick(self.root, config)['sources']
            self.assertEqual(status['checking']['status'], 'awaiting_review')
            self.assertEqual(carried.read_bytes(), approved)
            self.assertFalse((self.root / 'runs/day-one/decisions.json').exists())

    def test_held_batch_cannot_be_approved(self):
        def held(config, directory, apply_token=None):
            return {**self.cli(config, directory, apply_token), 'held':[dict(row=1)]}

        with patch.object(daily, 'cli', held):
            self.assertEqual(daily.tick(self.root, self.config)['held'], 1)
            with self.assertRaisesRegex(ValueError, 'unresolved_review'):
                daily.approve(self.root, 'day-one', TOKEN)
        self.assertEqual(self.remote.read_bytes(), self.original)


if __name__ == '__main__':
    unittest.main()
