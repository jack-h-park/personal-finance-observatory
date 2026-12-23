import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DepositFallback, DepositSection, type Ceiling } from '../app/housing/compare/deposits'
import { ListingFallback, ListingSection } from '../app/housing/compare/listing'
import { readPlanInput, type PlanInput } from '../app/housing/compare/plan-input'
import type { CashRaiseInput } from '../lib/adapters/cash-raise-input'
import { ExclusionListError } from '../lib/cash-raise/classify'
import { GLANCE_DEPOSITS_KRW, glanceLoanKrw, type Funding } from '../lib/housing/compare'
import type { FundingArgs } from '../lib/housing/funding'
import { glanceParams, parseCompareParams } from '../lib/housing/params'
import { getHousingSettingsState } from '../lib/housing/settings'
import type { TaxPolicy } from '../lib/tax-policy'
import { getPageCopy } from '../lib/ui-copy'

// tsx compiles JSX with the classic runtime, which reads a global React; Next supplies it in the app.
;(globalThis as { React?: typeof React }).React = React

// Invented figures throughout; the repository is public.

const TODAY = '2026-12-06'
const settings = getHousingSettingsState('/nonexistent/housing-settings.json').settings
const housing = getPageCopy('housing', 'en')
const copy = housing.compare
const exclusionsCopy = getPageCopy('cashRaise', 'en').exclusionsError
const policy = {} as TaxPolicy
const ceiling = {
  krw: null, range: null, incentives: null, partialMonths: null, yearNotes: [],
  capacity: { availableKrw: null, bonusShareKrw: null, ordinaryKrw: null, countedMonths: 0 },
} as unknown as Ceiling
const ready: PlanInput = { input: {} as CashRaiseInput, exclusionsError: null }
const unreadable: PlanInput = { input: null, exclusionsError: 'invented parse error' }
const params = (raw: Record<string, string> = {}) => parseCompareParams(raw, settings, TODAY)
const html = (element: React.ReactElement | null) => renderToStaticMarkup(element)

/** Records what each section asks for and answers with all of it sold. */
function recorder() {
  const asked: FundingArgs[] = []
  const fund = async (args: FundingArgs): Promise<Funding> => {
    asked.push(args)
    return { targetKrw: args.targetKrw, cashKrw: 0, soldKrw: args.targetKrw, saleTaxKrw: 0, unfundedKrw: 0, incomplete: false }
  }
  return { asked, fund }
}
const deposits = (plan: PlanInput, fund: ReturnType<typeof recorder>['fund'], raw = {}) =>
  DepositSection({ copy, affordable: housing.affordable, plan: Promise.resolve(plan), policy, settings, today: TODAY, raw, ceiling, language: 'en', fund })
const listing = (plan: PlanInput, fund: ReturnType<typeof recorder>['fund'], raw = {}) =>
  ListingSection({ copy, exclusionsCopy, plan: Promise.resolve(plan), policy, params: params(raw), ceiling, today: TODAY, language: 'en', fund })

test('the deposit section asks for each deposit less its loan, on settings alone', async () => {
  const { asked, fund } = recorder()
  const out = html(await deposits(ready, fund, { D: '123456789', keep: '5', g: '3' }))
  const g = glanceParams(settings, TODAY)
  assert.deepEqual(asked.map((a) => a.targetKrw), GLANCE_DEPOSITS_KRW.map((d) => d - glanceLoanKrw(g, d)))
  assert.ok(asked.every((a) => a.keepBackKrw === g.keepBackKrw && a.neededBy === g.neededBy))
  assert.ok(out.includes(copy.glance.title))
  assert.match(out, /aria-current="true"[^>]*>3%/)
  assert.ok(!out.includes(copy.glance.calculating))
})

test('the listing section prices both options on what was entered', async () => {
  const { asked, fund } = recorder()
  const raw = { D: '400000000', d: '50000000', R: '1000000', L: '100000000', keep: '7' }
  const out = html(await listing(ready, fund, raw))
  assert.deepEqual(asked.map((a) => [a.targetKrw, a.keepBackKrw]), [[300_000_000, 7], [50_000_000, 7]])
  assert.ok(out.includes(copy.breakEven.title))
})

test('with no listing the hint shows, in the fallback too, and nothing is computed', async () => {
  const { asked, fund } = recorder()
  const out = html(await listing(ready, fund))
  assert.ok(out.includes(copy.noDeposit))
  assert.equal(html(ListingFallback({ copy, params: params() })), out)
  assert.equal(asked.length, 0)
})

test('an unreadable exclusions list is said once, in the listing section, entered or not', async () => {
  const { asked, fund } = recorder()
  assert.equal(await deposits(unreadable, fund), null)
  for (const raw of [{}, { D: '400000000', R: '1000000' }]) {
    const out = html(await listing(unreadable, fund, raw))
    assert.ok(out.includes(exclusionsCopy.title))
    assert.ok(out.includes('invented parse error'))
  }
  assert.equal(asked.length, 0)
})

test('each fallback has one status that says what is being worked out', () => {
  const entered = params({ D: '400000000', R: '1000000' })
  for (const [out, label] of [
    [html(DepositFallback({ copy })), copy.glance.calculating],
    [html(ListingFallback({ copy, params: entered })), copy.calculating],
  ]) {
    const exposed = out.replace(/<div aria-hidden="true"><div[^>]*>.*?<\/div><\/div>/gs, '')
    assert.equal((exposed.match(/role="status"/g) ?? []).length, 1)
    assert.ok(exposed.includes(`aria-label="${label}"`))
    assert.ok(exposed.includes(`>${label}</p>`))
  }
})

test('the planner input is read once, after a pause, and only an exclusions failure is an answer', async () => {
  let reads = 0
  const value = {} as CashRaiseInput
  const reading = readPlanInput(TODAY, (opts) => { reads += 1; assert.deepEqual(opts, { today: TODAY, includeIsa: false }); return value })
  assert.equal(reads, 0)
  assert.equal((await reading).input, value)
  assert.equal((await reading).input, value)
  assert.equal(reads, 1)
  assert.deepEqual(await readPlanInput(TODAY, () => { throw new ExclusionListError('bad list') }), { input: null, exclusionsError: 'bad list' })

  // Awaited late, as a section can be: the failure still arrives, and it was never unhandled.
  const unhandled: unknown[] = []
  const note = (reason: unknown) => unhandled.push(reason)
  process.on('unhandledRejection', note)
  const failing = readPlanInput(TODAY, () => { throw new Error('no database') })
  await new Promise((resolve) => setTimeout(resolve, 30))
  await assert.rejects(failing, /no database/)
  process.off('unhandledRejection', note)
  assert.deepEqual(unhandled, [])
})

test('the deposits are judged by the range, and every deposit is named once in the verdict', async () => {
  const { fund } = recorder()
  const range = { cases: [], lowKrw: 1_500_000, highKrw: 3_500_000 }
  const covered = { ...ceiling, krw: 3_500_000, range, capacity: { ...ceiling.capacity, availableKrw: 3_500_000 } }
  const out = html(await DepositSection({ copy, affordable: housing.affordable, plan: Promise.resolve(ready), policy, settings, today: TODAY, raw: {}, ceiling: covered, language: 'en', fund }))
  assert.ok(out.includes(copy.glance.rangeIs('₩1.5M', '₩3.5M')))
  assert.ok(out.includes(copy.glance.rangeWhyPlain))
  assert.ok(out.includes(copy.glance.verdictBelow('₩300M')))
  assert.ok(out.includes(copy.glance.verdictWithin('₩500M · ₩700M')))
  assert.ok(out.includes(copy.glance.verdictAbove('₩1,000M')))
})
