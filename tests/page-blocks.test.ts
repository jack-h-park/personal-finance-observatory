import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { getPageCopy } from '@/lib/ui-copy'

/**
 * Each block renders on the page that owns it. The overview and the review
 * page used to repeat blocks that other pages own (the total-assets history on
 * /net-worth, dividends on /cash-flow/dividends-interest, freshness on /health, positions on
 * /holdings); these source assertions keep them from drifting back.
 */
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

const BLOCKS: { path: string; absent: string[]; present: string[] }[] = [
  {
    path: 'app/net-worth/page.tsx',
    // Pension is its own tab: its accounts, limits and wrapper review stay there.
    absent: ['getForeignAccountMaxima', 'fbarYear', 'getPensionAccounts', 'getWrapperReview', 'contributionsAgainstLimits', '<WrapperReviewCard'],
    // The page leads with the trend card, whose changes use the Overview's field.
    present: ['id="net-worth-trend"', '<TotalAssetsChangeField', '<PageTabs page="/net-worth" current="/net-worth"'],
  },
  {
    path: 'app/fbar/page.tsx',
    absent: [],
    present: ['getForeignAccountMaxima'],
  },
  {
    path: 'app/positions/[market]/[ticker]/page.tsx',
    absent: [],
    // The security's own quote, time and provider sit under the lead figures they qualify.
    present: ['<ValuationBasisStrip items={valuationBasis} language={language} security />'],
  },
  {
    path: 'app/page.tsx',
    // The hero may carry a control-less total-assets summary (checked below); the workbench stays on /net-worth.
    // Phase 3: allocation is one card of summaries; the per-market grids and top-10 list are gone.
    absent: ['AssetEventList', 'getAssetEvents', 'getChildAssets', 'childrenBand', 'topHoldingsByCost', 'freshnessTitle', 'title={copy.marketBreakdown}', 'title={copy.concentration}', 'getTopHoldings(10)'],
    present: ['copy.concentrationBasis', 'copy.openTotalAssets', '<ShareSummary'],
  },
  {
    path: 'app/review/page.tsx',
    absent: ['marketSummary', 'operationalReadiness', 'largestPositions'],
    present: ['copy.concentrationBasis'],
  },
  {
    // Annual filing flags and base assumptions are edited and shown on
    // /tax-settings; the planner leads with its own plan. Its sub-screens are
    // tabs now, so the header no longer links to them.
    path: 'app/tax-planning/page.tsx',
    absent: ['annualFilingProfile', 'baseAssumptions', 'href="/tax-planning/reserve"', 'href="/tax-planning/annual"', 'href="/tax-planning/cash-raise"'],
    present: ['copy.sections.monthlyPlan', 'copy.sections.lotEstimate', '<PageTabs page="/tax-planning"'],
  },
  // S4: the tax pages are three tabbed pages. The tab row replaces the link
  // rows that duplicated it, and each tab keeps the blocks of the page it was.
  {
    path: 'app/taxes/view.tsx',
    absent: ['href="/taxes/history">'],
    present: ['<PageTabs page="/taxes"'],
  },
  {
    path: 'app/tax-planning/cash-raise/page.tsx',
    absent: ['copy.back'],
    present: ['<PageTabs page="/tax-planning"', '<PlanForm'],
  },
  {
    path: 'app/tax-planning/reserve/page.tsx',
    absent: ['copy.back'],
    present: ['<PageTabs page="/tax-planning"', '<InvestmentTaxReserve'],
  },
  {
    path: 'app/tax-planning/reserve/korea/page.tsx',
    absent: ['copy.back'],
    present: ['<PageTabs page="/tax-planning"', '<KrOverseasStockTax'],
  },
  {
    path: 'app/tax-planning/reserve/cross-border/page.tsx',
    absent: ['copy.back'],
    present: ['<PageTabs page="/tax-planning"', '<CrossBorderSaleTax'],
  },
  {
    path: 'app/tax-planning/annual/page.tsx',
    absent: ['copy.back'],
    present: ['<PageTabs page="/tax-planning"', '<HypotheticalTaxPlanning'],
  },
  {
    path: 'components/HypotheticalTaxPlanning.tsx',
    absent: ['copy.back'],
    present: [],
  },
  {
    path: 'app/realized/page.tsx',
    absent: [],
    present: ['<PageTabs page="/lots" current="/realized"'],
  },
  {
    path: 'app/lots/page.tsx',
    absent: ['getRealizedLots'],
    present: ['<PageTabs page="/lots" current="/lots"'],
  },
  // S4: Cash Flow is one tabbed page. Each tab keeps the blocks of the page it
  // was, and none is copied into the Summary tab.
  {
    path: 'app/cash-flow/inflow/page.tsx',
    absent: [],
    present: ['id="cash-inflow-lead"', '<PageTabs page="/cash-flow"'],
  },
  {
    path: 'app/spending/view.tsx',
    absent: ['<LinkSegmentedControl'],
    present: ['id="spending-lead"', '<PageTabs page="/spending"'],
  },
  {
    path: 'app/cash-flow/dividends-interest/page.tsx',
    absent: [],
    present: ['getIncomeReview'],
  },
  {
    path: 'app/cash-flow/page.tsx',
    absent: ['getIncomeReview', 'id="cash-inflow-lead"'],
    present: [],
  },
  // S4: Pension is the second tab of Total Assets, with the blocks it had.
  {
    path: 'app/net-worth/pension/page.tsx',
    absent: ['getTotalAssetsSeries', 'id="net-worth-trend"'],
    present: ['getPensionAccounts', 'contributionsAgainstLimits', '<WrapperReviewCard', '<PageTabs page="/net-worth"'],
  },
  // S4: Action Center absorbs Reconciliation, and Accounts & Sources absorbs
  // Data Connections and Source & Retention. Each tab keeps its own blocks.
  {
    path: 'app/data-ops/page.tsx',
    absent: ['getReconciliationReview'],
    present: ['<PageTabs page="/data-ops" current="/data-ops"'],
  },
  {
    path: 'app/data-ops/coverage/page.tsx',
    absent: ['getReconciliationReview', 'actionQueue'],
    present: ['<AccountCoverageSummary', '<CoverageCalendarGrid', '<SupplementaryCoverageTable', '<PageTabs page="/data-ops" current="/data-ops/coverage"'],
  },
  {
    path: 'app/data-ops/mappings/page.tsx',
    absent: ['getReconciliationReview', 'getAccountCoverage'],
    present: ['getDataOpsReview', 'id="data-ops-manual-mappings"', 'id="data-ops-valuation"', '<PageTabs page="/data-ops" current="/data-ops/mappings"'],
  },
  {
    path: 'app/data-ops/reconciliation/page.tsx',
    absent: ['getDataOpsReview'],
    present: ['getReconciliationReview', 'breaks.status', 'id="reconciliation-breaks"', '<PageTabs page="/data-ops" current="/data-ops/reconciliation"'],
  },
  {
    path: 'app/accounts/page.tsx',
    absent: ['readAccountConnectionScope', 'getSourceInventory'],
    present: ['<PageTabs page="/accounts" current="/accounts"'],
  },
  {
    path: 'app/accounts/connections/page.tsx',
    absent: ['<Tabs '],
    present: ['readAccountConnectionScope', '<LinkSegmentedControl', '<PageTabs page="/accounts" current="/accounts/connections"'],
  },
  {
    path: 'app/accounts/sources/page.tsx',
    absent: ['getAccountDataRanges'],
    present: ['getSourceInventory', '<PageTabs page="/accounts" current="/accounts/sources"'],
  },
]

for (const { path, absent, present } of BLOCKS) {
  test(`${path} renders only the blocks it owns`, () => {
    const text = source(path)
    for (const token of absent) assert.ok(!text.includes(token), `${path} still references ${token}`)
    for (const token of present) assert.ok(text.includes(token), `${path} is missing ${token}`)
  })
}

// The Overview's total-assets chart is a summary: no event markers, no
// children band, and a link to /net-worth, which owns the workbench.
test('app/page.tsx draws the total-assets chart as a control-less summary', () => {
  const text = source('app/page.tsx')
  const calls = text.split('<StackedAssetChart').length - 1
  assert.equal(calls, 1, 'one StackedAssetChart on the overview')
  const at = text.indexOf('<StackedAssetChart')
  const props = text.slice(at, text.indexOf('/>', text.indexOf('emptyMessage=', at)))
  for (const forbidden of ['markers=', 'childrenBand=']) assert.ok(!props.includes(forbidden), `summary chart passes ${forbidden}`)
  const link = text.indexOf('href="/net-worth"', at)
  assert.ok(link > at && link < text.indexOf('</MetricHeroCard>', at), 'the summary links to /net-worth inside the hero')
})

// A template literal whose last character is a bare `$` appends a literal
// dollar sign to the URL (`...&view=single$` parses as an unknown view), and
// nothing else in the build or the type system catches it.
for (const path of ['app/page.tsx', 'app/review/page.tsx']) {
  test(`${path} has no template literal that ends in a stray $`, () => {
    const lines = source(path).split('\n')
    const stray = lines.flatMap((line, i) => (/[^\\]\$`/.test(line) ? [`${path}:${i + 1}: ${line.trim()}`] : []))
    assert.deepEqual(stray, [])
  })
}

// The review page's intro names only the blocks it still shows; freshness and
// operational readiness live on /health.
test('review copy describes only the blocks the page shows', () => {
  for (const [language, gone] of [['en', /freshness|operational/i], ['ko', /최신성|운영/]] as const) {
    const copy = getPageCopy('review', language)
    for (const value of [copy.subtitle, copy.readOrder]) assert.doesNotMatch(value, gone, `${language}: ${value}`)
  }
})

test('operator detail sits behind OperatorDetails', () => {
  const health = source('app/health/page.tsx')
  const tail = health.indexOf('stderrTail')
  assert.ok(tail >= 0)
  for (let at = health.indexOf('stderrTail'); at >= 0; at = health.indexOf('stderrTail', at + 1)) {
    // The guard that decides whether to render at all is not output.
    if (health.slice(health.lastIndexOf('\n', at), at).includes('.some(')) continue
    const open = health.lastIndexOf('<OperatorDetails', at)
    const close = health.lastIndexOf('</OperatorDetails>', at)
    assert.ok(open >= 0 && open > close, 'stderrTail is outside an OperatorDetails element')
  }
  const hint = health.indexOf('refreshRunsHint')
  assert.ok(health.lastIndexOf('<OperatorDetails', hint) > health.lastIndexOf('</OperatorDetails>', hint))
  const dataMap = source('app/accounts/sources/page.tsx')
  assert.ok(!/copy\.subtitle\([^)]*dataDir/.test(dataMap))
  assert.ok(dataMap.includes('copy.dataDir(inventory.dataDir)'))
  assert.ok(dataMap.indexOf('copy.dataDir(') > dataMap.indexOf('<OperatorDetails'))
  const position = source('app/positions/[market]/[ticker]/page.tsx')
  const wrapper = position.indexOf('<OperatorDetails')
  assert.ok(wrapper >= 0)
  // One merged sources card: its table (the sha column) and the evidence-count line.
  for (const marker of ['copy.evidenceSummary', 'copy.evidenceDetail', 'shortHash(']) {
    const at = position.indexOf(marker)
    assert.ok(at > wrapper && at < position.indexOf('</OperatorDetails>'), `${marker} is inside OperatorDetails`)
  }
})

// A position reads lead figure, wash-sale warning, reconciliation, accounts,
// lots, then activity; the checks and mixes that repeated those cards are gone.
test('app/positions/[market]/[ticker]/page.tsx renders the Decision 10 cards in order', () => {
  const text = source('app/positions/[market]/[ticker]/page.tsx')
  for (const gone of ['copy.firstChecks', 'copy.holdingMix', 'copy.transactionMix', 'copy.accountLotProfile', 'copy.freshness}']) {
    assert.ok(!text.includes(gone), `still references ${gone}`)
  }
  assert.ok(text.includes('washSaleForTicker('))
  assert.ok(text.includes('id="position-lead"'))
  // A trade-blocking alert goes above the lead; `title={copy.dividends}` is the card (the hero has a `label={copy.dividends}` field).
  const order = ['<WashSaleBanner', '<MetricHeroCard', 'copy.reconciliation}', 'copy.accountHoldings', 'copy.openTaxLots', 'copy.taxPreview', 'copy.activityTimeline', 'title={copy.dividends}']
  const at = order.map((marker) => text.indexOf(marker))
  for (const [i, marker] of order.entries()) assert.ok(at[i] >= 0, `missing ${marker}`)
  for (let i = 1; i < at.length; i++) assert.ok(at[i - 1] < at[i], `${order[i - 1]} before ${order[i]}`)
  const sources = text.indexOf('rows={detail.sources}')
  assert.ok(sources > text.indexOf('<OperatorDetails') && sources < text.indexOf('</OperatorDetails>'), 'sources table inside OperatorDetails')
})

// The tax planner leads with the monthly plan's overview, above the toolbar
// that changes it and the scenario comparison that follows.
test('app/tax-planning/page.tsx puts the plan overview first', () => {
  const text = source('app/tax-planning/page.tsx')
  const overview = text.indexOf('<MasterPlanOverview')
  assert.ok(overview >= 0)
  assert.equal((text.match(/<form\b/g) ?? []).length, 1, 'one toolbar form')
  assert.ok(overview < text.indexOf('<form'), 'overview before the toolbar')
  assert.ok(overview < text.indexOf('<MasterScenarioComparison'), 'overview before the scenario comparison')
})

test('getRebalanceReview reads its thresholds from named constants', () => {
  const full = source('lib/adapters/portfolio-db.ts')
  const start = full.indexOf('export function getRebalanceReview')
  assert.ok(start >= 0)
  const next = full.indexOf('\nexport function', start + 1)
  const body = full.slice(start, next < 0 ? undefined : next)
  assert.ok(body.includes('MARKET_GAP_HOLD_PCT'))
  assert.ok(body.includes('SHORT_TERM_WATCH_PCT'))
  assert.ok(!body.includes('< 2 ?'))
  assert.ok(!body.includes('>= 50 &&'))
})

test('every rebalance row reason code has copy in both languages', () => {
  const codes = ['missing_market_value', 'short_term_heavy'] as const
  for (const language of ['en', 'ko'] as const) {
    const copy = getPageCopy('rebalance', language)
    for (const code of codes) {
      assert.ok(copy.reasons[code].length > 0, `${language} ${code}`)
    }
    assert.ok(copy.guardrails('2%', '10%', '50%').length > 0)
  }
})

// The allocation policy is the one model on /rebalance: no second target
// editor, no hand-typed thresholds, and the lead figure comes first.
test('app/rebalance/page.tsx reads one policy model and leads with the hero', () => {
  const text = source('app/rebalance/page.tsx')
  for (const token of ['saveRebalanceTargets', 'targetEditor', "'2%'", "'50%+'", '>2%<', '>50%+<', 'addContext.map']) {
    assert.ok(!text.includes(token), `app/rebalance/page.tsx still references ${token}`)
  }
  // A reason column must render copy, never the raw code.
  for (const line of text.split('\n').filter((l) => l.includes("key: 'reason'"))) {
    assert.ok(line.includes('render:') && line.includes('copy.reasons['), `reason column without copy: ${line.trim()}`)
  }
  for (const token of ['MARKET_GAP_HOLD_PCT', 'copy.reasons[', 'id="rebalance-lead"', 'marketSource.invalid', 'marketSource.fallbackSaved', 'marketSource.fallbackDefault']) {
    assert.ok(text.includes(token), `app/rebalance/page.tsx is missing ${token}`)
  }
  assert.ok(!text.includes('marketSource.fallback}'), 'the single fallback note is split into saved and default')
  const hero = text.indexOf('<MetricHeroCard')
  assert.ok(hero > -1, 'no MetricHeroCard')
  for (const later of ['title={ac.title}', 'id="rebalance-hold-watch"', 'title={copy.marketTargetGaps}']) {
    assert.ok(text.indexOf(later) > hero, `${later} renders before the hero`)
  }
  assert.ok(text.indexOf('id="rebalance-hold-watch"') < text.indexOf('title={copy.marketTargetGaps}'), 'hold/watch must follow the hero row')
})

test('app/rebalance/actions.ts no longer saves a market split', () => {
  assert.ok(!/export async function saveRebalanceTargets/.test(source('app/rebalance/actions.ts')))
  assert.ok(!source('lib/rebalance-policy.ts').includes('saveRebalancePolicy'))
})

// A phone tap needs a 24px target; the kit's disclosure summary holds it.
test('app/tax-planning/page.tsx gives the lot-candidates summary a 24px target', () => {
  // The target lives in the kit's Disclosure (reached through components/Disclosure.tsx);
  // this guards that the summary goes through it rather than a hand-styled <summary>.
  const text = source('app/tax-planning/page.tsx')
  const at = text.indexOf('summary={copy.page.allOpenLotCandidates}')
  assert.ok(at >= 0)
  const open = text.lastIndexOf('<Disclosure', at)
  assert.ok(open >= 0 && !text.slice(open, at).includes('>'), 'the summary is a prop of the enclosing <Disclosure')
  assert.doesNotMatch(text, /<summary/)
})

test('app/cash-flow/inflow/page.tsx puts the view switch in the filter bar and folds the JSON rule', () => {
  const text = source('app/cash-flow/inflow/page.tsx')
  const actions = text.indexOf('actions=')
  assert.ok(actions < 0 || !text.slice(actions, actions + 600).includes('copy.monthly'))
  assert.match(text, /key: 'view'/)
  assert.match(text, /id="cash-inflow-lead"/)
  const pre = text.indexOf('<pre')
  const summary = text.lastIndexOf('<summary', text.indexOf('copy.triage.group('))
  const nested = text.lastIndexOf('<Disclosure', pre)
  assert.ok(pre > 0 && nested > summary, 'the <pre is inside a <Disclosure opened after the group summary')
  // The rule's 24px summary comes from Disclosure, not a hand-styled <summary>.
  assert.ok(text.slice(nested, pre).includes('summary={copy.triage.rule}'))
  assert.doesNotMatch(text.slice(nested, pre), /<summary/)
})

test('/cash-flow/inflow leads with one card: the total, its change, the filters, then the chart', () => {
  const text = source('app/cash-flow/inflow/page.tsx')
  const lead = text.indexOf('id="cash-inflow-lead"')
  const filters = text.indexOf('<FilterBar')
  const chart = text.indexOf('<StackedBarChart')
  const table = text.indexOf('copy.tableCard')
  assert.ok(lead > 0 && lead < filters && filters < chart && chart < table, 'lead card, then its filters, then its chart, then the table')
  assert.doesNotMatch(text, /MetricHeroCard/)
  // The range comes first among the filters, as on /net-worth.
  assert.ok(text.indexOf("key: 'range'") < text.indexOf("key: 'view'"))
})

test('/cash-flow/inflow shows the split by category between the lead card and the table, in place of the old KPI fields', () => {
  const text = source('app/cash-flow/inflow/page.tsx')
  const lead = text.indexOf('id="cash-inflow-lead"')
  const composition = text.indexOf('id="cash-inflow-composition"')
  const table = text.indexOf('copy.tableCard')
  assert.ok(lead > 0 && lead < composition && composition < table, 'lead card, then composition, then the table')
  assert.match(text, /<ShareSummary/)
  assert.doesNotMatch(text, /copy\.kpi\.(salary|investment|investmentShare)/)
})

test('/cash-flow/inflow period table: extra columns only when a row has some, and a footer from the range', () => {
  const text = source('app/cash-flow/inflow/page.tsx')
  // Reimbursement and unclassified are no longer always added under All.
  assert.doesNotMatch(text, /\[\.\.\.categories, 'reimbursement', 'unclassified'\]/)
  assert.match(text, /data\.periods\.some\(\(p\) => p\[c\] !== 0\)/)
  assert.match(text, /footerRows=\{tableFooter\}/)
  // On a phone the period column stays in view while the amounts scroll.
  assert.match(text, /footerRows=\{tableFooter\}\s+pinFirstColumn/)
})

test('app/review/page.tsx draws its summary with StatStrip and names the concentration rows from copy', () => {
  const text = source('app/review/page.tsx')
  assert.match(text, /StatStrip/)
  assert.match(text, /topShare/)
  assert.doesNotMatch(text, /'Top 1'|>Top 1</)
  assert.doesNotMatch(text, /grid-cols/)
  for (const language of ['en', 'ko'] as const) {
    assert.ok(getPageCopy('review', language).topShare(5).includes('5'))
  }
})

test('/net-worth renders the trend card before every other card', () => {
  const text = source('app/net-worth/page.tsx')
  const trend = text.indexOf('id="net-worth-trend"')
  for (const other of ['id="net-worth-composition"', 'id="net-worth-history"', 'title={copy.balances}'])
    assert.ok(trend > 0 && trend < text.indexOf(other), `the trend card comes before ${other}`)
})

// Under the kit, a boxed disclosure pads its own body and the default variant
// draws its own rule above: a call site adds neither a second time.
test('kit disclosures carry no second padding or rule from their call sites', () => {
  for (const file of ['app/tax-planning/page.tsx', 'app/tax-planning/cash-raise/page.tsx', 'app/daily-briefing/page.tsx']) {
    assert.doesNotMatch(source(file), /border-t border-line-subtle p-4/, file)
  }
  // The events toggle's rule is the kit's, not its wrapper's.
  const netWorth = source('app/net-worth/page.tsx')
  const toggle = netWorth.indexOf('summary={copy.eventsToggle(')
  const wrapper = netWorth.lastIndexOf('<div', toggle)
  assert.ok(toggle > 0 && !netWorth.slice(wrapper, toggle).includes('border-t'))
  // Each triage group is one kit boxed disclosure, not a row inside a Panel edge.
  const inflow = source('app/cash-flow/inflow/page.tsx')
  const group = inflow.slice(inflow.indexOf('unclassifiedGroups.map('), inflow.indexOf('copy.triage.group('))
  assert.match(group, /variant="boxed"/)
  assert.doesNotMatch(group, /<Panel|variant="row"/)
  // The held rows on the spending review tab: the kit rule is the one line between rows.
  const spending = source('app/spending/view.tsx')
  const held = spending.indexOf('defaultOpen={items.length <= 5}')
  const list = spending.lastIndexOf('[...byAccount].map(', held)
  const listWrapper = spending.lastIndexOf('<div', list)
  assert.ok(held > 0 && list > 0 && listWrapper > 0)
  assert.doesNotMatch(spending.slice(listWrapper, held), /divide-y|border-t|border-b/)
})

// The kit summary draws primary ink and does not inherit its parent's, so an
// inline summary in a muted or toned parent names that ink as a tone.
test('inline summaries in a muted or toned parent keep its ink through tone', () => {
  const cases = [
    ['components/TaxPlanTimeline.tsx', 'summary={copy.actualsAndNote}', 'tone="ink-3"'],
    ['app/net-worth/page.tsx', 'summary={<>{allocationCopy.marketDefaults(', 'tone="ink-3"'],
  ] as const
  for (const [file, summary, tone] of cases) {
    const text = source(file)
    const at = text.indexOf(summary)
    const open = text.lastIndexOf('<Disclosure', at)
    assert.ok(at > 0 && open >= 0, `${file}: ${summary}`)
    assert.ok(text.slice(open, at).includes(tone), `${file}: ${tone}`)
  }
})

// The cash-flow load-failure notice is a kit StatusLine in primary ink, so its
// technical-reason summary keeps the default ink rather than naming a tone.
test('the cash-flow load-failure summary keeps the default summary ink', () => {
  const text = source('app/cash-flow/page.tsx')
  const at = text.indexOf('summary={copy.technicalReason}')
  const open = text.lastIndexOf('<Disclosure', at)
  assert.ok(at > 0 && open >= 0)
  assert.doesNotMatch(text.slice(open, at), /\btone=/)
})
