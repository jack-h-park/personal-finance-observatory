import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildCoverageCalendar, coverageDetailAnchor, type CoverageCalendar, type CoverageGroup } from '../lib/application/coverage-calendar'
import { CoverageCalendarGrid, CoverageWindowChips } from '../components/CoverageCalendar'
;(globalThis as { React?: typeof React }).React = React

const calendar = buildCoverageCalendar({
  rows: [
    {
      id: 'investments:Example Securities', group: 'investments', label: 'Example Securities', receiptState: 'declared', disputedSources: [],
      periods: [
        { start: '2025-09-01', end: '2025-11-30', basis: 'declared', source: 'securities-****-2025.pdf', sha256Prefix: 'abcdef12' },
        { start: '2026-02-01', end: '2026-02-28', basis: 'declared', source: 'securities-****-2025.pdf', sha256Prefix: 'abcdef12' },
      ],
    },
    {
      id: 'bankCma:Example Bank|Checking', group: 'bankCma', label: 'Example Bank Checking', receiptState: 'declared', disputedSources: [],
      historyFrom: '2025-07-01',
      periods: [
        { start: '2025-07-01', end: '2026-01-31', basis: 'declared', source: 'checking-****.csv' },
        { start: null, end: '2026-03-31', basis: 'confirmed', source: 'confirm.csv' },
      ],
    },
    {
      id: 'bankCma:Example Bank|Conflict', group: 'bankCma', label: 'Example Bank Conflict', receiptState: 'conflicting', disputedSources: ['dup-****.pdf'],
      periods: [{ start: '2026-01-01', end: '2026-01-31', basis: 'declared', source: 'conflict-****.pdf' }],
    },
    { id: 'crypto:Bithumb|Bithumb main', group: 'crypto', label: 'Bithumb main', receiptState: 'unavailable', disputedSources: [], periods: [] },
  ],
}, { today: '2026-06-15', months: 12 })

const languages = ['en', 'ko'] as const
type Language = (typeof languages)[number]
const text = (html: string) => html.replace(/<[^>]*>/g, ' ')

const dataOps = (language: Language, cal: CoverageCalendar = calendar) => renderToStaticMarkup(React.createElement(CoverageCalendarGrid, {
  calendar: cal, language, groups: ['investments', 'bankCma', 'crypto'] as CoverageGroup[],
  actionHref: { investments: '#account-coverage', bankCma: '#supplementary-coverage', crypto: '#account-coverage' },
}))
const accounts = (language: Language, cal: CoverageCalendar = calendar) => renderToStaticMarkup(React.createElement(CoverageCalendarGrid, {
  calendar: cal, language, groups: ['bankCma'] as CoverageGroup[],
  actionHref: { bankCma: '/data-ops#supplementary-coverage' }, fullCalendarHref: '/data-ops#coverage-calendar',
}))

const statusLabels = {
  en: ['Covered', 'Partly covered', 'Missing', 'Conflicting receipts', 'No expectation', 'No period metadata'],
  ko: ['확인됨', '일부 확인', '누락', '기간 충돌', '기대 범위 밖', '기간 정보 없음'],
}

/** The decoded aria-label of every element in the markup. */
const ariaLabels = (html: string) => [...html.matchAll(/aria-label="([^"]*)"/g)].map(match => match[1].replace(/&#x27;/g, '\''))
/** The opening tag of every anchor pointing at `href`. */
const anchorsTo = (html: string, href: string) => [...html.matchAll(/<a [^>]*>/g)].map(match => match[0]).filter(tag => tag.startsWith(`<a href="${href}"`))

test('both pages render both languages with a legend, group headings and masked labels', () => {
  for (const language of languages) {
    const first = dataOps(language)
    const second = accounts(language)
    for (const html of [first, second]) {
      assert.ok(html.includes(language === 'en' ? 'aria-label="Legend"' : 'aria-label="범례"'))
      for (const label of statusLabels[language]) assert.ok(html.includes(label), `${language}: ${label}`)
      assert.ok(html.includes('Example Bank Checking'))
      assert.doesNotMatch(html, /<form|<input|<button/)
    }
    assert.match(first, /Investments|투자계좌/)
    assert.doesNotMatch(second, /Investments|투자계좌/)
    assert.ok(second.includes('href="/data-ops#coverage-calendar"'))
    assert.ok(second.includes(language === 'en' ? 'Full calendar' : '전체 캘린더'))
    assert.ok(!first.includes('href="/data-ops#coverage-calendar"'))
    assert.ok(!first.includes('Full calendar') && !first.includes('전체 캘린더'))
  }
})

test('cells carry accessible labels and missing or conflicting cells link to the section anchor', () => {
  for (const language of languages) {
    const html = dataOps(language)
    assert.ok((html.match(/aria-label="/g) ?? []).length >= 4 * 12 + 1)
    // Squares are not tab stops; the only tabindex left is each table's scroll container.
    assert.doesNotMatch(html, /<span role="img"[^>]*tabindex=/i, 'only the linked cells take focus')
    assert.equal((html.match(/tabindex=/gi) ?? []).length, (html.match(/<table[\s>]/g) ?? []).length)
    const supplementary = anchorsTo(html, '#supplementary-coverage')
    assert.ok(supplementary.some(tag => (language === 'en' ? /Missing/ : /누락/).test(tag)))
    assert.ok(supplementary.some(tag => (language === 'en' ? /Conflicting receipts/ : /기간 충돌/).test(tag)))
    const labels = ariaLabels(html)
    const october = labels.find(label => label.startsWith(language === 'en' ? 'Covered, Oct 2025' : '확인됨, 2025년 10월') && label.includes('securities-'))
    assert.ok(october, 'investments October cell')
    assert.ok(october.includes('securities-****-2025.pdf abcdef12'))
    assert.ok(october.includes(language === 'en' ? 'declared period' : '명세서 기간'))
    const february = labels.find(label => label.startsWith(language === 'en' ? 'Covered, Feb 2026' : '확인됨, 2026년 2월') && label.includes('confirm.csv'))
    assert.ok(february, 'Checking February cell')
    assert.ok(february.includes(language === 'en' ? 'confirmed end date only' : '확인된 종료일만'))
    // The running month carries no expectation, so it never offers the action.
    if (language === 'en') assert.equal((html.match(/Open this row/g) ?? []).length, 13)
  }
})

test('no digit run of five or more outside dates, hash prefixes exempt', () => {
  for (const language of languages) {
    for (const html of [dataOps(language), accounts(language)]) {
      const stripped = text(html).replace(/\d{4}-\d{2}(?:-\d{2})?/g, ' ').replace(/\b[0-9a-f]{8}\b/g, ' ')
      assert.doesNotMatch(stripped, /\d{5,}/)
    }
    assert.match(dataOps(language), /abcdef12/)
  }
})

test('the runs column, conflict badge and notes render', () => {
  for (const language of languages) {
    const html = dataOps(language)
    const plain = text(html)
    if (language === 'en') {
      assert.ok(plain.includes('Sep 2025 – Nov 2025, Feb 2026'))
      assert.ok(plain.includes('Jul 2025 – Mar 2026'))
      assert.ok(plain.includes('Disputed: dup-****.pdf'))
      assert.ok(plain.includes('No history start recorded'))
    } else {
      assert.ok(plain.includes('2025년 9월 ~ 2025년 11월, 2026년 2월'))
      assert.ok(plain.includes('2025년 7월 ~ 2026년 3월'))
      assert.ok(plain.includes('충돌 자료: dup-****.pdf'))
      assert.ok(plain.includes('기록 시작일이 없어'))
    }
    assert.doesNotMatch(plain, /\d{4}-\d{2}/)
    const unavailable = language === 'en' ? 'No period metadata' : '기간 정보 없음'
    assert.ok(html.split(unavailable).length - 1 >= 2)
    const conflictRow = html.match(/<tr[^>]*>(?:(?!<\/tr>).)*Example Bank Conflict(?:(?!<\/tr>).)*<\/tr>/s)
    assert.ok(conflictRow, 'conflict row')
    assert.doesNotMatch(conflictRow[0], /bg-success/)
  }
})

test('window chips mark the current window and link to the given hrefs', () => {
  for (const language of languages) {
    const html = renderToStaticMarkup(React.createElement(CoverageWindowChips, {
      months: 24, language, hrefFor: m => `/data-ops?months=${m}#coverage-calendar`,
    }))
    assert.equal((html.match(/aria-current="true"/g) ?? []).length, 1)
    const current = [...html.matchAll(/<a [^>]*>/g)].map(match => match[0]).find(tag => tag.includes('aria-current="true"'))
    assert.ok(current?.includes('href="/data-ops?months=24#coverage-calendar"'))
    assert.ok(html.includes(language === 'en' ? '12 months' : '12개월'))
    assert.ok(html.includes(language === 'en' ? '36 months' : '36개월'))
    assert.ok(html.includes(language === 'en' ? 'role="group" aria-label="Window"' : 'role="group" aria-label="기간"'))
  }
})

test('below md each row reads as account plus covered runs, with no minimum table width', () => {
  // The month strip is hidden below md, so the table must not keep the shared 48rem minimum
  // that would push the runs column past the right edge of a phone's card.
  for (const language of languages) {
    for (const html of [dataOps(language), accounts(language)]) {
      const tables = [...html.matchAll(/<table[^>]*>/g)].map(match => match[0])
      assert.ok(tables.length > 0)
      for (const table of tables) assert.match(table, /style="min-width:0"/)
      const headers = [...html.matchAll(/<th [^>]*>/g)].map(match => match[0])
      assert.equal(headers.length, tables.length * 3)
      for (let i = 0; i < headers.length; i += 3) {
        assert.doesNotMatch(headers[i], /hidden/, 'account column always shown')
        assert.match(headers[i + 1], /hidden md:table-cell/, 'month strip hidden below md')
        assert.doesNotMatch(headers[i + 2], /hidden/, 'covered-runs column always shown')
      }
    }
  }
})

test('a cell names its source count with English plural agreement', () => {
  const period = (source: string) => ({ start: '2026-01-01', end: '2026-01-31', basis: 'declared', source }) as const
  const cal = buildCoverageCalendar({
    rows: [
      { id: 'bankCma:Example Bank|One', group: 'bankCma', label: 'Example Bank One', receiptState: 'declared', disputedSources: [], periods: [period('one-****.pdf')] },
      { id: 'bankCma:Example Bank|Two', group: 'bankCma', label: 'Example Bank Two', receiptState: 'declared', disputedSources: [], periods: [period('two-a-****.pdf'), period('two-b-****.pdf')] },
    ],
  }, { today: '2026-06-15', months: 12 })
  const january = (language: Language, source: string) => ariaLabels(accounts(language, cal)).find(label => label.includes(source) && label.includes(language === 'en' ? 'Jan 2026' : '2026년 1월'))
  assert.match(january('en', 'one-****.pdf') ?? '', / · 1 source · /)
  assert.doesNotMatch(january('en', 'one-****.pdf') ?? '', /1 sources/)
  assert.match(january('en', 'two-a-****.pdf') ?? '', / · 2 sources · /)
  assert.match(january('ko', 'one-****.pdf') ?? '', / · 자료 1건 · /)
  assert.match(january('ko', 'two-a-****.pdf') ?? '', / · 자료 2건 · /)
})

test('empty calendar renders the empty state and no table', () => {
  for (const language of languages) {
    const html = dataOps(language, { months: [...calendar.months], rows: [] })
    assert.ok(html.includes(language === 'en' ? 'No account with period metadata.' : '기간 정보가 있는 계좌가 없습니다.'))
    assert.doesNotMatch(html, /<table/)
  }
})

test('the coverage tab mounts the calendar between the summary and the account tables and reads ?months=', () => {
  const source = readFileSync(join(process.cwd(), 'app/data-ops/coverage/page.tsx'), 'utf8')
  assert.ok(source.includes('id="coverage-calendar"'))
  assert.ok(source.includes('resolveCoverageWindow(params.months)'))
  assert.ok(source.includes('getCoveragePeriods()'))
  assert.ok(source.indexOf('<AccountCoverageSummary') < source.indexOf('id="coverage-calendar"') && source.indexOf('id="coverage-calendar"') < source.indexOf('id="account-coverage"'))
  assert.match(source, /\/data-ops\/coverage\?months=\$\{m\}#coverage-calendar/)
})

test('the accounts page mounts the bank grid below the banks table with a link to the full calendar', () => {
  const source = readFileSync(join(process.cwd(), 'app/accounts/page.tsx'), 'utf8')
  assert.ok(source.includes('id="bank-coverage-calendar"'))
  assert.ok(source.includes("groups={['bankCma']}"))
  assert.ok(source.includes('fullCalendarHref="/data-ops/coverage#coverage-calendar"'))
  assert.ok(source.includes('DEFAULT_COVERAGE_WINDOW'))
  assert.ok(source.includes("row.group === 'bankCma'"))
  assert.ok(!source.includes('bankLabels'))
  assert.ok(source.indexOf('banksTitle') < source.indexOf('id="bank-coverage-calendar"') && source.indexOf('id="bank-coverage-calendar"') < source.indexOf('id="accounts-holdings"'))
})

test('Data Ops links each row to the detail section that lists it', () => {
  // The account coverage table leaves IRP, pension savings and gold accounts to the
  // supplementary table, so their calendar rows must link there, not to their group's default.
  const period = { start: '2026-01-01', end: '2026-03-31', basis: 'declared', source: 'example-****.pdf' } as const
  const row = (id: string, group: CoverageGroup, label: string) => ({ id, group, label, receiptState: 'declared' as const, disputedSources: [], periods: [period] })
  const cal = buildCoverageCalendar({
    rows: [
      row('investments:Example(종합)', 'investments', 'Example(종합)'),
      row('investments:Example(IRP)', 'investments', 'Example(IRP)'),
      row('investments:Example(연금저축)', 'investments', 'Example(연금저축)'),
      row('investments:Example(금현물)', 'investments', 'Example(금현물)'),
      row('bankCma:Example Bank|Checking', 'bankCma', 'Example Bank Checking'),
      row('crypto:Example|Main', 'crypto', 'Example Main'),
    ],
  }, { today: '2026-06-15', months: 12 })
  const expected: Record<string, string> = {
    'Example(종합)': '#account-coverage',
    'Example(IRP)': '#supplementary-coverage',
    'Example(연금저축)': '#supplementary-coverage',
    'Example(금현물)': '#supplementary-coverage',
    'Example Bank Checking': '#supplementary-coverage',
    'Example Main': '#account-coverage',
  }
  for (const calendarRow of cal.rows) assert.equal(coverageDetailAnchor(calendarRow), expected[calendarRow.label], calendarRow.label)

  const html = renderToStaticMarkup(React.createElement(CoverageCalendarGrid, {
    calendar: cal, language: 'en', groups: ['investments', 'bankCma', 'crypto'] as CoverageGroup[], actionHref: coverageDetailAnchor,
  }))
  for (const [label, href] of Object.entries(expected)) {
    const tr = html.match(new RegExp(`<tr[^>]*>(?:(?!</tr>).)*${label.replace(/[()]/g, '\\$&')}(?:(?!</tr>).)*</tr>`, 's'))
    assert.ok(tr, label)
    const hrefs = [...new Set([...tr[0].matchAll(/<a href="([^"]*)"/g)].map(match => match[1]))]
    assert.deepEqual(hrefs, [href], label)
  }
})
