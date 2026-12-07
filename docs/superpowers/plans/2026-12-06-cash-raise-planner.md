# Cash Raise Planner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A page at `/tax-planning/cash-raise` that shows how to raise a target amount from cash and securities held at non-US institutions with the least estimated tax, over this tax year, next, or both.

**Architecture:** A read-only adapter builds the in-scope cash and positions on top of `getRebalanceInput` and `getFinanceOverview`; pure modules classify instruments, select sales for one year and compare the three plans; a server-rendered page takes every input from query parameters. Tax measurement stays in `lib/tax-planning.ts` (`repriceForSaleDate`, `estimateSaleSet`).

**Tech Stack:** Next.js app router, TypeScript, better-sqlite3, `node:test` through `tsx`.

**Spec:** `docs/superpowers/specs/2026-12-06-cash-raise-planner-design.md`

## Global Constraints

- Public repository: examples, tests and screenshots use synthetic data only (invented brokers, tickers, amounts).
- Read-only over the portfolio database; no schema change.
- Never show a tax figure for something not computed, and never count that tax as zero without labeling the total incomplete.
- Never recommend a lot the account's `lotMethod` cannot reach, or a loss the 30-day wash-sale window would disallow.
- ISA off by default; IRP, pension savings and child accounts never.
- Tax is shown beside the target, never added to it.
- Repository text is English; page copy is English and Korean through `lib/ui-copy`.
- Single test file: `pnpm exec tsx --test tests/<file>.test.ts`. Before each commit: `pnpm typecheck`. Before the last: `pnpm test`, `pnpm lint`, `pnpm ui:guardrails` (in a `.claude/worktrees` checkout `pnpm lint` can fail for environmental reasons; report it, do not edit config for it).
- Commit messages end with the `Co-Authored-By` line of the executing model.

## Review Focus

1. Empty, zero or non-numeric target, or cash already covering it: no sales, no error (Tasks 4, 5).
2. No stored USD/KRW rate: a visible caveat, never a silent fallback rate (Task 2).
3. One ticker in two accounts, one excluded: only the other is sold (Task 3).
4. Needed-by date in the past: a form message, no plan (Task 5).
5. Hundreds of lots in one `fifo` queue (monthly buying): plans build in under 3 seconds (Task 4).

---

### Task 1: Instrument classification

**Files:**
- Create: `lib/cash-raise/classify.ts`, `data/cash-raise-exclusions.example.json`
- Modify: `config.ts` (path), `.gitignore` (`data/cash-raise-exclusions.json`)
- Test: `tests/cash-raise-classify.test.ts`

**Interfaces:**
- Produces:
  - `type NotComputedReason = 'fund_or_unknown' | 'listed_fund_list' | 'gold' | 'crypto'`
  - `classifyInstrument(row: { market: string; currency: string; ticker: string; asset_class: string }, refs: { krTypes: Map<string, string>; listedFunds: Set<string> }): 'computed' | NotComputedReason`
  - `readKrInstrumentTypes(filePath?: string): Map<string, string>` (ticker to `instrumentType`, from `config.stockKrPricesPath`)
  - `readListedFundTickers(filePath?: string): Set<string>` (from `config.stockCashRaiseExclusionsPath`)

- [ ] **Step 1: Check the source before building on it**

Fetch Yahoo's chart endpoint (the URL in `scripts/fetch-kr-prices.mjs`) for the public codes `069500.KS` (a KOSPI 200 ETF), `005930.KS` (a common stock) and `088980.KS` (a listed infrastructure fund) and read `meta.instrumentType`.
Expected: `ETF`, `EQUITY`, and either value for the fund. **If the ETF comes back `EQUITY`, stop and tell the maintainer; do not guess from names.** If the infrastructure fund is `EQUITY`, that confirms the exclusion list is needed.

- [ ] **Step 2: Write the failing test**

```ts
const refs = { krTypes: new Map([['111111', 'EQUITY'], ['222222', 'ETF'], ['333333', 'EQUITY']]), listedFunds: new Set(['333333']) }
const kr = (ticker: string, extra = {}) => ({ market: 'KR', currency: 'KRW', ticker, asset_class: 'security', ...extra })

test('only a Korea-listed EQUITY outside the list, or a USD security, is computed', () => {
  assert.equal(classifyInstrument(kr('111111'), refs), 'computed')
  assert.equal(classifyInstrument(kr('222222'), refs), 'fund_or_unknown')
  assert.equal(classifyInstrument(kr('999999'), refs), 'fund_or_unknown')
  assert.equal(classifyInstrument(kr('333333'), refs), 'listed_fund_list')
  assert.equal(classifyInstrument({ market: 'US', currency: 'USD', ticker: 'DEMO', asset_class: 'security' }, refs), 'computed')
  assert.equal(classifyInstrument(kr('GOLD', { asset_class: 'gold' }), refs), 'gold')
  assert.equal(classifyInstrument({ market: 'US', currency: 'USD', ticker: 'IAU', asset_class: 'security' }, refs), 'gold')
  assert.equal(classifyInstrument({ market: 'CRYPTO', currency: 'KRW', ticker: 'BTC', asset_class: 'security' }, refs), 'crypto')
})

test('missing reference files read as empty', () => {
  assert.equal(readKrInstrumentTypes('/nonexistent.json').size, 0)
  assert.equal(readListedFundTickers('/nonexistent.json').size, 0)
})
```

- [ ] **Step 3: Run it** — `pnpm exec tsx --test tests/cash-raise-classify.test.ts`, expected FAIL (module not found).
- [ ] **Step 4: Implement.** Gold funds are `GOLD_ETF_TICKERS` from `lib/gold-trend.ts`. Exclusion file shape: `{ "krTickers": ["000000"] }`. Config: `stockCashRaiseExclusionsPath: env('STOCK_CASH_RAISE_EXCLUSIONS_PATH', repoPath('data/cash-raise-exclusions.json'))`. A malformed file throws with its path; only ENOENT is empty.
- [ ] **Step 5: Run it** — expected PASS.
- [ ] **Step 6: Commit** — `Add instrument classification for the cash raise planner`

---

### Task 2: In-scope cash and positions

**Files:**
- Create: `lib/adapters/cash-raise-input.ts`
- Test: `tests/cash-raise-input.test.ts`

**Interfaces:**
- Consumes: `classifyInstrument`, `readKrInstrumentTypes`, `readListedFundTickers`; `getRebalanceInput(today, dbPath, wrappers)`; `getFinanceOverview(dbPath).included` and `.fxAsOf`; `getAllocationPolicy().policy?.accounts`, `defaultAccountRule`, `accountKey`; `isUsBrokerage`, `isUsCashInstitution`; `wrapperTreatment`; `displayAccount`; `staleAccount` rules (`policy.bounds.staleDataDays`).
- Produces:

```ts
export type CashRaisePosition = {
  id: string            // sha256(`${accountKey}|${ticker}`) hex, first 16 chars
  brokerage: string | null; account: string; accountLabel: string
  ticker: string; name: string; market: 'KR' | 'US' | 'CRYPTO'; currency: string
  quantity: number; valueKrw: number | null; rule: AccountRule
}
export type SellablePosition = CashRaisePosition & { lots: TaxPlanningLot[] } // oldest first
export type HeldBack = CashRaisePosition & { reason: NotComputedReason | 'lot_mismatch' | 'unpriced' | 'managed' }
export type CashAccount = { id: string; label: string; currency: string; krw: number; asOf: string | null; excludedByPolicy: boolean }
export type CashRaiseInput = {
  asOf: string; usdKrwRate: number; fxAsOf: string | null
  priceAsOf: string | null // oldest holding date among the positions
  positions: SellablePosition[]; heldBack: HeldBack[]; cash: CashAccount[]
  recentBuys: { ticker: string; date: string }[]; ytd: YtdRealized
  staleAccounts: string[]; caveats: ('isa_not_measurable' | 'no_fx_rate')[]
}
export function getCashRaiseInput(opts: { today: string; includeIsa: boolean; dbPath?: string }): CashRaiseInput
```

Rules that are not obvious from the types:

- Positions are grouped by `accountKey` and ticker, **ignoring market**: Toss sheet lots say `KR` for US securities. A USD security is `market: 'US'` on the position and on its lot copies.
- Reason precedence: `managed`, then classification, then `unpriced` (any lot without `native_market_value`), then `lot_mismatch` (lot quantities differ from holdings by more than `0.0001`).
- ISA joins only when `includeIsa` and `wrapperTreatment(policy, 'US', 'isa') === 'taxable'`; otherwise, if `includeIsa`, add `isa_not_measurable`.
- Cash: overview rows with `assetClass === 'cash'`, `valueKrw > 0`, wrapper in scope, and neither `isUsCashInstitution(institution)` nor `isUsBrokerage(institution, account)`. This reuses the overview's de-duplication of brokerage cash.
- `fxAsOf === null`: add `no_fx_rate`, and move every USD position to `heldBack` as `unpriced` (the rebalance input's fallback rate must not be used).

- [ ] **Step 1: Write the failing test.** Build a temporary database with the schema block from `tests/rebalance-input.test.ts` (same columns), point `STOCK_KR_PRICES_PATH` and `STOCK_TAX_POLICY_PATH` at temp copies before importing, and seed under invented names: a Korea stock in `T-1`; a USD lot stored with `market 'KR'` whose holding says `US`; a Robinhood holding and a Chase bank balance; IRP, child and ISA rows; a holding of 10 with lots summing to 8; a Korea ETF; a bank balance of `500_000` KRW; `700_000` KRW of uninvested cash for `T-1` in `brokerage_cash`. Assert:

```ts
const base = getCashRaiseInput({ today: '2026-12-06', includeIsa: false, dbPath })
assert.deepEqual(base.positions.map((p) => p.ticker).sort(), ['111111', 'USDX'])
assert.equal(base.positions.find((p) => p.ticker === 'USDX')!.lots[0].market, 'US')
assert.deepEqual(base.heldBack.map((p) => [p.ticker, p.reason]).sort(), [['222222', 'fund_or_unknown'], ['444444', 'lot_mismatch']])
assert.equal(base.cash.reduce((n, c) => n + c.krw, 0), 500_000 + 700_000) // bank + Korea brokerage cash once
assert.ok(getCashRaiseInput({ today: '2026-12-06', includeIsa: true, dbPath }).positions.some((p) => p.ticker === '555555'))
```

Add a second test: with `fx_rates` emptied, `caveats` includes `'no_fx_rate'` and `USDX` is in `heldBack` as `'unpriced'`. Add a third: with an allocation policy file marking `T-1` `managedBy` and the bank account `excludedCash`, `111111` is `'managed'` and that cash row has `excludedByPolicy: true`.

- [ ] **Step 2: Run it** — expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run it** — expected PASS.
- [ ] **Step 5: Commit** — `Read in-scope cash and positions for the cash raise planner`

---

### Task 3: Select sales for one tax year

**Files:**
- Create: `lib/cash-raise/select.ts`
- Modify: `lib/rebalance/sell-selection.ts` (export `scaleLot`)
- Test: `tests/cash-raise-select.test.ts`

**Interfaces:**
- Consumes: `SellablePosition` (Task 2), `repriceForSaleDate`, `longTermEligibleOn`, `usGainUsd`, `scaleLot`.
- Produces:

```ts
export type SalePick = { positionId: string; lotId: number; quantity: number; candidate: TaxPlanCandidate }
export type Blocked = { positionId: string; reason: 'wash_sale' | 'near_long_term'; date: string }
export type YearSelection = { picks: SalePick[]; proceedsKrw: number; unmetKrw: number; blocked: Blocked[] }
export function selectForYear(args: {
  positions: SellablePosition[]; remaining: Map<number, number> // lot id → quantity left; not mutated
  needKrw: number; saleDate: string; usdKrwRate: number
  recentBuys: { ticker: string; date: string }[]
  sellFirst: Set<string>; excluded: Set<string>
  taxKrw: (candidates: TaxPlanCandidate[]) => number
}): YearSelection
```

The algorithm:

```
while needKrw - raised > 1:
  options = chunks of every allowed position
     fifo      prefixes 1..n of the queue, stopping before the first blocked lot
     specific  each unblocked lot
     average   all remaining lots pro rata (none if any is blocked)
  if any sellFirst position has an option, keep only those
  a chunk larger than what is still needed is cut to the smallest tradable quantity that covers it
     (round UP: whole shares unless rule.fractional, then 6 decimals), oldest lot first
  score = ( (taxKrw(picked + chunk) - taxKrw(picked)) / proceeds,
            sum(max(won gain, USD gain × rate)) / proceeds )
  take the lowest (compare in that order, tolerance 1e-9; then ticker, then positionId)
```

A loss lot (won or USD gain below zero) is blocked when `recentBuys` has its ticker dated within `[saleDate - 30, saleDate]`. A short-term lot whose `longTermEligibleOn` falls in `(saleDate, saleDate + 30]` is blocked unless its position is in `sellFirst`.

- [ ] **Step 1: Write the failing tests** with this fixture and stub:

```ts
const lot = (id: number, ticker: string, qty: number, cost: number, price = 100, acquired = '2024-01-02'): TaxPlanningLot => ({
  id, market: 'KR', currency: 'KRW', brokerage: 'Invented Broker', account: 'T-1', ticker, name: ticker,
  acquired_date: acquired, open_quantity: qty, native_cost_basis: qty * cost, native_market_value: qty * price,
  native_unrealized_gl: qty * (price - cost), cost_basis_krw: qty * cost, holding_days: null, tax_term: null,
})
const position = (ticker: string, lots: TaxPlanningLot[], id = ticker): SellablePosition => ({
  id, brokerage: 'Invented Broker', account: 'T-1', accountLabel: 'Sample', ticker, name: ticker, market: 'KR', currency: 'KRW',
  quantity: lots.reduce((n, l) => n + l.open_quantity, 0), valueKrw: null, lots,
  rule: { lotMethod: 'fifo', fractional: false, managedBy: null, excludedCash: false },
})
const taxKrw = (rows: TaxPlanCandidate[]) => Math.max(rows.reduce((n, r) => n + Number(r.gainKrw), 0), 0) * 0.2
const run = (positions: SellablePosition[], needKrw: number, extra = {}) => selectForYear({
  positions, needKrw, saleDate: '2026-12-06', usdKrwRate: 1400, recentBuys: [], sellFirst: new Set(), excluded: new Set(),
  remaining: new Map(positions.flatMap((p) => p.lots.map((l) => [l.id, l.open_quantity] as [number, number]))), taxKrw, ...extra,
})
const gain = () => position('GAIN', [lot(1, 'GAIN', 10, 50)])
const loss = () => position('LOSS', [lot(2, 'LOSS', 10, 150)])
```

Tests and assertions:

- `nets a gain against a loss`: `run([gain(), loss()], 2000)` picks lot ids `[2, 1]`, and `taxKrw` of the picks is `0`.
- `never sells past the need to harvest`: `run([gain(), loss()], 1000)` picks `[2]` only.
- `judges a fifo gain lot together with the loss lot behind it`: positions `A = [lot(1,'A',10,90), lot(2,'A',10,200)]`, `B = [lot(3,'B',10,99)]`, need `2000` picks `[1, 2]`.
- `does not realize a washed loss`: `recentBuys: [{ ticker: 'LOSS', date: '2026-11-26' }]`, need `1000` picks `[1]`; `blocked[0].reason === 'wash_sale'`.
- `rounds up to a whole share`: need `250` picks quantity `3`.
- `holds a lot about to turn long-term unless sold first`: a lot acquired `2025-12-20` is blocked as `near_long_term`, and picked when its position is in `sellFirst`.
- `sell first wins over tax`: `sellFirst: new Set(['GAIN'])`, need `1000` picks `[1]`.
- `excluding one account leaves the other`: two positions of ticker `LOSS` with ids `acct-a`, `acct-b`; `excluded: new Set(['acct-a'])` picks only `acct-b`'s lot.
- `reports what it cannot raise`: `run([gain()], 5000).unmetKrw === 4000`.

- [ ] **Step 2: Run** — expected FAIL.
- [ ] **Step 3: Implement `selectForYear`.**
- [ ] **Step 4: Run** — expected PASS; `pnpm exec tsx --test tests/rebalance-engine-sells.test.ts` still PASS.
- [ ] **Step 5: Commit** — `Select the sales that raise an amount for the least tax`

---

### Task 4: Compare this year, next year and split

**Files:**
- Create: `lib/cash-raise/plan.ts`
- Test: `tests/cash-raise-plan.test.ts`

**Interfaces:**
- Consumes: `CashRaiseInput`, `selectForYear`, `estimateSaleSet`, `usGainUsd`, `netUsCapitalGains`, `CapitalGainNetting`, `withDerivedYtd`, `annualProfileForYear`, `scenarioFromTaxYearProfile`, `assumptionNumber`.
- Produces:

```ts
export type PlanKind = 'this_year' | 'next_year' | 'split'
export type Carry = { shortUsd: number; longUsd: number }
export type YearPlan = { year: number; saleDate: string; picks: SalePick[]; forced: HeldBack[]; proceedsKrw: number; taxKrw: number; netGainKrw: number; netGainUsd: number; carry: Carry }
export type CashRaisePlan = { kind: PlanKind; years: YearPlan[]; taxKrw: number; netGainKrw: number; lossCarried: Carry; unmetKrw: number; incomplete: boolean; blocked: Blocked[] }
export type CashRaiseResult = { countedCashKrw: number; needKrw: number; plans: CashRaisePlan[]; best: PlanKind }
export function carryoverByCharacter(netting: CapitalGainNetting): Carry
export function buildCashRaisePlans(args: {
  input: CashRaiseInput; policy: TaxPolicy; targetKrw: number; keepBackKrw: number; neededBy: string
  excluded: Set<string>; sellFirst: Set<string>; excludedCash: Set<string>
}): CashRaiseResult
```

Rules:

- `countedCashKrw` sums cash not `excludedByPolicy` and not in `excludedCash`; `needKrw = max(targetKrw - max(countedCashKrw - keepBackKrw, 0), 0)`.
- Year 1 sale date is `input.asOf`; year 2 is the earlier of `<next year>-01-15` and `neededBy`. If `neededBy` is in the `asOf` year, only `this_year` is returned.
- Year 1 policy: `withDerivedYtd(policy, input.ytd)`; zero the carryover assumptions when the original policy's `taxInputYear` is another year. Year 2 policy: `withDerivedYtd` with a zeroed `YtdRealized` for that year, then set `shortTermCapitalLossCarryoverUsd`, `longTermCapitalLossCarryoverUsd` from year 1 and `foreignTaxCreditCarryoverUsd: 0`.
- A year's tax in won is `(estimateSaleSet(picks).totalUsd - estimateSaleSet([]).totalUsd) × rate`; it may be zero or negative.
- Carry: `D = ordinaryLossDeductionUsd`, `L = netCapitalLossUsd`, `shortLoss = netShort < 0 ? min(-netShort, L) : 0`, `shortUsd = max(shortLoss - D, 0)`, `longUsd = projectedLossCarryforwardUsd - shortUsd`.
- Held-back positions in `sellFirst` with a classification reason (not `managed`, `unpriced`, `lot_mismatch`) reduce the need by `valueKrw` first, sit in `forced` of year 1 (year 2 for `next_year`), and set `incomplete`.
- `split` tries this-year shares of the need from 5% to 95% in 5% steps (lots used in year 1 are gone in year 2), plus both single-year plans. Rank by `(unmetKrw, taxKrw, netGainKrw)` with a 1 won tolerance. `best` is a single year when it ties split; `this_year` first.

- [ ] **Step 1: Write the failing tests.** Load `data/tax-policy.example.json` as the policy; build `CashRaiseInput` from the Task 3 style fixtures (USD lots for taxed cases, `usdKrwRate: 1400`, `asOf: '2026-12-06'`).

```ts
assert.deepEqual(carryoverByCharacter(netUsCapitalGains({ shortGainUsd: -5000, longGainUsd: 1000 })), { shortUsd: 1000, longUsd: 0 })
assert.deepEqual(carryoverByCharacter(netUsCapitalGains({ shortGainUsd: -1000, longGainUsd: -5000 })), { shortUsd: 0, longUsd: 3000 })
```

Tests and assertions:

- cash covers the target: `needKrw === 0`, every plan has no picks and `taxKrw === 0`; same for `targetKrw: 0`.
- needed-by `2026-12-30`: `plans.map(p => p.kind)` equals `['this_year']`.
- two large USD gain positions: `split.taxKrw <= min(this_year.taxKrw, next_year.taxKrw) + 1` and `unmetKrw === 0`.
- a USD loss realized in year 1 beyond the need's gains: year 1 `carry` is positive and is what year 2's policy receives (assert year 2 tax is lower than the same plan without the loss position).
- a forced ETF in `heldBack`: `incomplete === true`, it appears in `forced`, and the picks raise only the remainder.
- 500 one-share lots in one `fifo` position: `buildCashRaisePlans` returns in under 3000 ms. If it does not, merge consecutive same-term lots into one chunk before scoring.

- [ ] **Step 2: Run** — expected FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — expected PASS.
- [ ] **Step 5: Commit** — `Compare cash raise plans across two tax years`

---

### Task 5: The page

**Files:**
- Create: `app/tax-planning/cash-raise/page.tsx`, `lib/cash-raise/params.ts`, `lib/ui-copy/pages/cashRaise.ts`, `docs/product/cash-raise-planner.md`
- Modify: `lib/ui-copy/pages/index.ts`, `app/tax-planning/page.tsx:126-131` (header link)
- Test: `tests/cash-raise-page.test.ts`

**Interfaces:**
- Consumes: `getCashRaiseInput`, `buildCashRaisePlans`, `getTaxPolicyState`.
- Produces:

```ts
export type CashRaiseParams = {
  targetKrw: number; neededBy: string; keepBackKrw: number; includeIsa: boolean
  excluded: Set<string>; sellFirst: Set<string>; excludedCash: Set<string>; plan: PlanKind | null
  error: 'needed_by_past' | 'needed_by_invalid' | null
}
export function parseCashRaiseParams(raw: Record<string, string | string[] | undefined>, today: string): CashRaiseParams
export function cashRaiseHref(params: CashRaiseParams, patch: Partial<CashRaiseParams>): string
```

Query names: `target`, `by`, `keep`, `isa=1`, `x` (repeated), `first` (repeated), `xc` (repeated), `plan`. Amounts parse like `amount()` in `lib/tax-planning-params.ts`. An id in both `x` and `first` counts as excluded. Missing `by` defaults to six months after today.

Page content, in order, following the sketch in the spec and the Studio UI guidelines (`~/workspace/common/workspace-governance/docs/ux/guidelines.md`), using existing `PageHeader`, `Card`, `DataTable`, `Input`, `Button`, `TextLink`:

1. GET form: target, needed by, keep back, include ISA.
2. Counted cash and amount to raise by selling.
3. Plan comparison: estimated tax, realized net, loss carried, unmet; the best marked; an incomplete plan labeled. Each column links to `plan=`.
4. Recommended sales of the selected (default best) plan, grouped by year: account, instrument, quantity, proceeds, gain or loss, with Exclude and Sell first links.
5. Cash counted, per account with data date and Exclude link.
6. Not computed (with Sell first link) and left out (`lot_mismatch`, `unpriced`, `managed`, blocked, stale accounts, caveats).
7. Always shown: not tax advice; policy source, price date and FX date; transaction taxes and fees not modeled; the ordinary-income loss deduction not counted; this year's trades must be placed before year end, and Korea dates an overseas-stock sale by settlement, so the last usable trade date is earlier; do not rebuy a stock sold at a loss for 30 days; ISA withdrawal limits are not checked (when ISA is on).

- [ ] **Step 1: Write the failing tests**

```ts
const p = parseCashRaiseParams({ target: '1,000,000', x: 'a', first: ['a', 'b'] }, '2026-12-06')
assert.equal(p.targetKrw, 1_000_000)
assert.equal(p.neededBy, '2027-06-06')
assert.deepEqual([...p.excluded], ['a'])
assert.deepEqual([...p.sellFirst], ['b'])
assert.equal(parseCashRaiseParams({ target: 'abc' }, '2026-12-06').targetKrw, 0)
assert.equal(parseCashRaiseParams({ by: '2026-01-01' }, '2026-12-06').error, 'needed_by_past')
assert.equal(parseCashRaiseParams({ by: 'soon' }, '2026-12-06').error, 'needed_by_invalid')
const round = new URL(cashRaiseHref(p, { plan: 'split' }), 'http://x')
assert.equal(round.pathname, '/tax-planning/cash-raise')
assert.equal(round.searchParams.get('plan'), 'split')
assert.deepEqual(round.searchParams.getAll('first'), ['b'])
```

- [ ] **Step 2: Run** — expected FAIL.
- [ ] **Step 3: Implement the params module, copy and page.** With no target, or an `error`, render the form (and message) without plans. If the database or policy cannot be read, follow what `/tax-planning` does.
- [ ] **Step 4: Run** — expected PASS.
- [ ] **Step 5: Write `docs/product/cash-raise-planner.md`**: how to open it, scope, what is not computed, the exclusion list file.
- [ ] **Step 6: Verify in the browser.** Run `make python-env` if needed, then start the dev server with `preview_start` using synthetic data that includes an FX rate (a fresh worktree has none). Check `/tax-planning/cash-raise?target=10000000` in both languages, an Exclude and a Sell first click, mobile width, and no console errors.
- [ ] **Step 7: Full gates** — `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm ui:guardrails`.
- [ ] **Step 8: Commit** — `Add the cash raise planner page`
