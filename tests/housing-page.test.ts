import assert from 'node:assert/strict'
import test from 'node:test'
import { yearExpenseNotes } from '../app/housing/year-expenses'
import { getPageCopy } from '../lib/ui-copy'

const LANGUAGES = ['en', 'ko'] as const

/** Every key path, with functions marked, so the two languages can be compared as shapes. */
function shape(value: unknown, prefix = ''): string[] {
  if (typeof value === 'function') return [`${prefix}()`]
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, inner]) => shape(inner, prefix ? `${prefix}.${key}` : key))
  return [prefix]
}

test('the housing copy has the same keys in both languages, none empty', () => {
  const [en, ko] = LANGUAGES.map((language) => getPageCopy('housing', language))
  assert.deepEqual(shape(ko), shape(en))
  for (const copy of [en, ko]) {
    for (const path of shape(copy).filter((p) => !p.endsWith('()'))) {
      const text = path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], copy)
      assert.ok(typeof text === 'string' && text.trim() !== '', `${path} is empty`)
    }
  }
})

test('the heading matches the menu item', () => {
  assert.equal(getPageCopy('housing', 'en').page.title, 'Housing')
  assert.equal(getPageCopy('housing', 'ko').page.title, '주거')
})

test('the partial 2023 notice names how many months have salary', () => {
  for (const language of LANGUAGES) {
    const text = getPageCopy('housing', language).affordable.income.partial(9)
    assert.match(text, /9/)
    assert.match(text, /12/)
  }
})

test('the take-home note says rent rules are quoted against gross pay', () => {
  assert.match(getPageCopy('housing', 'en').affordable.takeHomeNote, /take-home/)
  assert.match(getPageCopy('housing', 'en').affordable.takeHomeNote, /gross/)
  assert.match(getPageCopy('housing', 'ko').affordable.takeHomeNote, /세전/)
})

test('the no-rule notice points at Settings › Housing', () => {
  assert.match(getPageCopy('housing', 'en').affordable.income.noRule, /Settings › Housing/)
  assert.match(getPageCopy('housing', 'ko').affordable.income.noRule, /설정 › 주거/)
})

test('every compare cost line has a name in both languages', () => {
  const keys = ['loanInterest', 'loanTax', 'cashForgone', 'soldForgone', 'saleTax', 'insurance', 'lossAllowance', 'rent']
  for (const language of LANGUAGES) assert.deepEqual(Object.keys(getPageCopy('housing', language).compare.lines).sort(), [...keys].sort())
})

test('the break-even sentence follows the direction', () => {
  const en = getPageCopy('housing', 'en').compare.breakEven
  assert.equal(en.rent_cheaper_above('5.2'), 'Above 5.2% after tax, monthly rent costs less.')
  assert.equal(en.rent_cheaper_below('5.2'), 'Below 5.2% after tax, monthly rent costs less.')
  assert.equal(en.no_flip, 'The answer does not depend on the return: both options sell the same amount.')
  for (const text of [getPageCopy('housing', 'ko').compare.breakEven.rent_cheaper_above('5.2')]) assert.match(text, /5\.2%/)
})

test('the partial notices name what is missing', () => {
  for (const language of LANGUAGES) {
    const partial = getPageCopy('housing', language).compare.partial
    assert.match(partial.unfunded('₩30,000,000'), /₩30,000,000/)
    assert.ok(partial.taxNotComputed && partial.baseMissing)
  }
})

test('the break-even card can say its figures are partial, and the ceiling names a partial 2023', () => {
  for (const language of LANGUAGES) {
    const b = getPageCopy('housing', language).compare.breakEven
    assert.ok(b.partial.trim())
    assert.match(b.ceilingPartial(8), /8/)
  }
})

test('the expense notes name where the expenses come from', () => {
  for (const language of LANGUAGES) {
    const lead = getPageCopy('housing', language).affordable.lead
    assert.match(lead.expensesCashFlow(9), /9/)
    assert.ok(lead.expensesEntered.trim() && lead.expensesNone.trim())
  }
  assert.match(getPageCopy('housing', 'en').affordable.lead.expensesCashFlow(9), /Cash Flow/)
  assert.match(getPageCopy('housing', 'ko').affordable.lead.expensesCashFlow(9), /현금 흐름/)
})

test('the share-of-income line is a reference, with the share and the amount', () => {
  for (const language of LANGUAGES) {
    const text = getPageCopy('housing', language).affordable.lead.shareCeiling(25, '₩3,000,000')
    assert.match(text, /25%/)
    assert.match(text, /₩3,000,000/)
  }
})

test('the lead uses Cash Flow’s names for income and expenses', () => {
  const en = getPageCopy('housing', 'en').affordable
  const ko = getPageCopy('housing', 'ko').affordable
  assert.deepEqual([en.lead.income, en.parts.earned, en.parts.financial, en.parts.other], ['Income', 'Earned income', 'Financial income', 'Other'])
  assert.deepEqual([ko.lead.income, ko.parts.earned, ko.parts.financial, ko.parts.other], ['수입', '근로소득', '금융소득', '기타'])
})

test('the incentive note names the rule’s month', () => {
  for (const language of LANGUAGES) {
    const text = getPageCopy('housing', language).affordable.income.shifted('₩1', '₩2', 'MONTHNAME')
    assert.equal(text.split('MONTHNAME').length - 1, 3)
  }
})

test('the compare tab says why it has no rent figure', () => {
  for (const language of LANGUAGES) assert.ok(getPageCopy('housing', language).compare.breakEven.ceilingNone.trim())
})

test('the 2023 expense notes say the expenses are 2023’s own', () => {
  for (const language of ['en', 'ko'] as const) {
    const a = getPageCopy('housing', language).affordable
    assert.match(a.lead.expensesYear, /2023/)
    assert.match(a.months.koreaNoteYear, /2023/)
    assert.match(a.parts.yearOnly, /2023/)
  }
})

test('the glance copy exists in both languages', () => {
  for (const language of ['en', 'ko'] as const) {
    const c = getPageCopy('housing', language).compare
    for (const text of [c.glance.title, c.glance.intro, c.glance.returnLabel, c.glance.returnHint, c.glance.asRent, c.glance.raised, c.glance.loan, c.glance.cash, c.glance.sold, c.glance.unfunded, c.glance.costTitle, c.glance.ceilingNone, c.glance.basisSpendSaved, c.glance.basisLink, c.glance.partial, c.glance.shortNote, c.glance.baseMissing, c.glance.how, c.glance.rounded, c.form.listing, c.form.details]) {
      assert.ok(text.length > 0)
    }
    assert.match(c.glance.verdictAll('₩1'), /₩1/)
    const none = c.glance.verdictNone('₩2', '₩1')
    assert.ok(none.includes('₩2') && none.includes('₩1'))
    const upTo = c.glance.verdictUpTo('₩5', '₩7', '₩1')
    assert.ok(upTo.includes('₩5') && upTo.includes('₩7') && upTo.includes('₩1'))
    // Each card says what it was compared with and by how much, not only that it is over.
    for (const text of [c.glance.overCeiling('₩1', '₩9'), c.glance.underCeiling('₩1', '₩9')]) assert.match(text, /₩1.*₩9|₩9.*₩1/)
    assert.notEqual(c.glance.overCeiling('₩1', '₩9'), c.glance.underCeiling('₩1', '₩9'))
    assert.match(c.glance.cardTitle('₩3'), /₩3/)
    assert.match(c.glance.reading('₩4'), /₩4/)
    assert.match(c.glance.basisSummary('₩6'), /₩6/)
    assert.match(c.glance.basisIntro(12), /12/)
    assert.match(c.glance.assumptions(2), /2/)
    assert.match(c.glance.ceilingPartial(7), /7/)
    assert.ok(c.glance.bonusAll.length > 0)
    assert.match(c.glance.bonusPart('₩8'), /₩8/)
    assert.ok(c.saleTaxLowers.length > 0)
  }
})

test('the 2023 expense notes follow what the record corrected', () => {
  for (const language of LANGUAGES) {
    const lead = getPageCopy('housing', language).affordable.lead
    assert.deepEqual(yearExpenseNotes(lead, { cardDetail: false, oneOffKrw: 0, oneOffs: [] }), [lead.expensesYear])
    const notes = yearExpenseNotes(lead, { cardDetail: true, oneOffKrw: 1_500_000, oneOffs: [{ month: '2023-09', amountKrw: 1_500_000, label: 'Example event' }] })
    assert.equal(notes[0], lead.expensesYearCards)
    assert.match(notes[1], /₩1,500,000.*Example event/)
  }
})
