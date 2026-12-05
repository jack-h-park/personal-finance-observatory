import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('issuer', Path(__file__).parents[1] / 'scripts/spending-issuer-document.py')
issuer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(issuer)


class IssuerDocumentTest(unittest.TestCase):
    def test_chase_csv_keeps_payments_and_rejects_unbound_names(self):
        body = b'Transaction Date,Post Date,Description,Category,Type,Amount,Memo\n11/26/2026,11/27/2026,Store,Shopping,Sale,-12.30,\n11/27/2026,11/27/2026,Payment,,Payment,42.00,\n'
        self.assertIsNone(issuer.chase_csv('other.csv', body, {'5512': 'card'}))
        parsed = issuer.chase_csv('Chase5512_Activity_20261205.csv', body, {'5512': 'card'})
        self.assertEqual(parsed[0], 'card')
        self.assertEqual([r['amountMinor'] for r in parsed[1]], [-1230, 4200])

    def test_summary_requires_balanced_statement(self):
        text = '''Account Number: XXXX XXXX XXXX 5512
Previous Balance $100.00
Payment, Credits -$120.00
Purchases +$30.00
Cash Advances $0.00
Balance Transfers $0.00
Fees Charged $0.00
Interest Charged $0.00
New Balance $10.00
Opening/Closing Date 10/20/26 - 11/19/26'''
        result = issuer.chase_summary(text, {'5512':'card'})
        self.assertEqual(result['purchasesMinor'], 3000)
        with self.assertRaises(ValueError):
            issuer.chase_summary(text.replace('New Balance $10.00','New Balance $11.00'), {'5512':'card'})
