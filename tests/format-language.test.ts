import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { LANGUAGE_COOKIE, normalizeLanguage, resolveLanguage } from '../lib/i18n'
import { readCookie } from '../lib/studio-ui/preferences'
import { EMPTY_VALUE, fmtDate, fmtDateShort, fmtDateTime, fmtDuration, fmtDurationDays, fmtMonth } from '../lib/format'

// A date-only value must not move a day west of UTC, and CI runs in UTC, so pin
// the zone before anything is formatted. Node re-reads TZ when it changes.
process.env.TZ = 'America/Los_Angeles'

test('fmtDateShort keeps a date-only value on its day west of UTC', () => {
  assert.equal(fmtDateShort('2026-08-11', 'en'), 'Aug 11, 2026')
})

test('fmtMonth names the month in the reader language', () => {
  assert.equal(fmtMonth('2026-03', 'en', { year: true }), 'Mar 2026')
  assert.equal(fmtMonth('2026-03', 'en'), 'Mar')
  assert.equal(fmtMonth('2026-03', 'ko', { year: true }), '2026년 3월')
  assert.equal(fmtMonth('2026-03', 'ko'), '3월')
})

test('fmtDuration uses Korean units in Korean', () => {
  assert.equal(fmtDuration(5 * 60_000, 'ko'), '5분')
  assert.equal(fmtDuration(5 * 60_000, 'en'), '5m')
  assert.equal(fmtDuration(3 * 60 * 60_000, 'ko'), '3시간')
  assert.equal(fmtDuration(3 * 24 * 60 * 60_000, 'ko'), '3일')
})

test('fmtDurationDays uses Korean units in Korean', () => {
  assert.equal(fmtDurationDays(10, 'ko'), '10일')
})

test('date helpers return EMPTY_VALUE for a missing value', () => {
  assert.equal(fmtDateTime(null, 'en'), EMPTY_VALUE)
  assert.equal(fmtDate(undefined, 'ko'), EMPTY_VALUE)
  assert.equal(fmtDuration(null, 'en'), EMPTY_VALUE)
})

test('fmtDate keeps the ISO calendar date in Korean', () => {
  assert.equal(fmtDate('2026-08-11', 'ko'), '2026-08-11')
})

test('new sessions default to English while documented language cookies still work', () => {
  assert.equal(normalizeLanguage(undefined), 'en')
  assert.equal(normalizeLanguage('invalid'), 'en')
  assert.equal(normalizeLanguage('ko'), 'ko')
  assert.equal(normalizeLanguage('en'), 'en')
})

const fromHeader = (header: string) => resolveLanguage(name => readCookie(header, name))

test('a request with no language cookie resolves to English', () => {
  assert.equal(fromHeader(''), 'en')
  assert.equal(fromHeader('jhp_theme=dark'), 'en')
  assert.equal(fromHeader('jhp_lang=fr'), 'en')
})

test('jhp_lang=ko still yields Korean, and jhp_lang wins over the older cookie', () => {
  assert.equal(fromHeader('jhp_lang=ko'), 'ko')
  assert.equal(fromHeader('jhp_lang=en'), 'en')
  assert.equal(fromHeader(`${LANGUAGE_COOKIE}=ko; jhp_lang=en`), 'en')
  assert.equal(fromHeader(`${LANGUAGE_COOKIE}=en; jhp_lang=ko`), 'ko')
  // A browser that chose Korean before jhp_lang existed keeps it until it picks again.
  assert.equal(fromHeader(`${LANGUAGE_COOKIE}=ko`), 'ko')
})

test('the root layout renders <html lang> from the resolved language', () => {
  const layout = readFileSync(new URL('../app/layout.tsx', import.meta.url), 'utf8')
  assert.match(layout, /const language = await getLanguage\(\)/)
  assert.match(layout, /<html\s+lang=\{language\}/)
})

test('the language switch lists English first', () => {
  const nav = readFileSync(new URL('../components/StudioAppNavigation.tsx', import.meta.url), 'utf8')
  assert.match(nav, /languages=\{\['en', 'ko'\]\}/)
})
